// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The row every node has, and its body's row shares by primary key: its kind
// of body, space + slug (the route), visibility, owner, timestamps.
// Free of SvelteKit-only imports: the MCP server imports it too.
import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { db, inTransaction, type TxSql } from '#lib/platform/db.server.ts';
import { isEnabledLocale, siteDefaultLocale } from '#lib/platform/i18n/siteLocales.ts';
import type { Visibility } from './access';
import { isUuid } from './ids';
import type { BodyKind } from './types';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { CodedError } from '#lib/platform/codedError.ts';

export function slugify(base: string): string {
  const cleaned = base.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${cleaned || 'untitled'}-${randomUUID().slice(0, 6)}`;
}

export function cleanSlug(input: string): string {
  return input.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// A static top-level route wins over the root [slug] catch-all, so a slug equal
// to one would be unreachable (docs/architecture/routing.md, "Reserved-word policy"). Kept by
// hand; reservedSlugs.test.ts checks every static top-level route is here. 'p'
// and 'd' have no route but stay reserved for links to the retired /p and /d.
const RESERVED_SLUGS = new Set([
  '-',
  'api',
  'd',
  'dev',
  'graph',
  'login',
  'logout',
  'p',
  'search',
  'settings',
  'share',
]);

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}

// Identity is (space_id, slug), not the slug alone.
export async function getNodeBySlug(spaceId: string, slug: string): Promise<{ id: string; body: BodyKind | null } | null> {
  const [row] = await db<{ id: string; body: BodyKind | null }[]>`
    select id, body from nodes where space_id = ${spaceId} and slug = ${slug}`;
  return row ?? null;
}

// For /share/[id], which has only the node id: its kind of body, null for a
// node without one, undefined for no node.
export async function getNodeBody(id: string): Promise<BodyKind | null | undefined> {
  const [row] = await db<{ body: BodyKind | null }[]>`select body from nodes where id = ${id}`;
  return row ? row.body : undefined;
}

/** A node as its own page reads it, whatever its body: what it is called, and what decides who may read it. */
export interface NodeRow {
  id: string;
  body: BodyKind | null;
  slug: string;
  space_id: string;
  title: string;
  locale: string;
  visibility: Visibility | null;
  space_access_level: Visibility;
  created_by: string | null;
  /** Its space's slug, null in the default space: with `slug`, its address (nodePath). */
  space_slug: string | null;
  created_at: Date;
  updated_at: Date;
}

export async function getNode(id: string): Promise<NodeRow | null> {
  const [row] = await db<NodeRow[]>`
    select n.id, n.body, n.slug, n.space_id, n.title, n.locale, n.visibility, ns.access_level as space_access_level, n.created_by,
      ${db.unsafe(spaceSlugColumn())}, n.created_at, n.updated_at
    from nodes n ${db.unsafe(spaceJoin('n'))} where n.id = ${id}`;
  return row ?? null;
}

// `sql` may be the write's own transaction. In the default space a slug must
// not equal a space's slug either: both are the first path segment there.
// Create skips this; slugify()'s random suffix makes a clash practically impossible.
export async function assertSlugAvailable(
  sql: TxSql | typeof db,
  slug: string,
  excludeId: string | undefined,
  spaceId: string
): Promise<void> {
  if (isReservedSlug(slug)) {
    throw new CodedError('slug_reserved', 'That URL is reserved');
  }
  const [ns] = await sql<{ is_default: boolean }[]>`select is_default from spaces where id = ${spaceId}`;
  if (ns?.is_default) {
    const [nsConflict] = await sql`select 1 from spaces where slug = ${slug}`;
    // Taken, as by a node: a space the asker may not reach answers as one of
    // its nodes would (docs/features/002-visibility-and-spaces.md, criterion 21).
    if (nsConflict) {
      throw new CodedError('slug_taken', 'That URL is already taken');
    }
  }
  const [conflict] = excludeId
    ? await sql`select 1 from nodes where space_id = ${spaceId} and slug = ${slug} and id <> ${excludeId}`
    : await sql`select 1 from nodes where space_id = ${spaceId} and slug = ${slug}`;
  if (conflict) {
    throw new CodedError('slug_taken', 'That URL is already taken');
  }
}

// Here, not in spaces.server.ts, which imports from this module.
export async function isSpaceMember(sql: TxSql | typeof db, spaceId: string, userId: string): Promise<boolean> {
  const [r] = await sql`select 1 from space_members where space_id = ${spaceId} and user_id = ${userId}`;
  return !!r;
}

// Creating or moving a node into a restricted space takes an admin or a
// member: anyone else couldn't read the node back.
export async function assertCanPlaceInSpace(
  sql: TxSql | typeof db,
  user: SessionUser | null,
  spaceId: string,
  accessLevel: Visibility
): Promise<void> {
  if (accessLevel !== 'restricted') return;
  if (user?.role === 'admin') return;
  if (user && (await isSpaceMember(sql, spaceId, user.id))) return;
  throw new CodedError('space_membership_required', 'You are not a member of this restricted space');
}

// A new node has its kind of body, or none, and no class
// (docs/architecture/overview.md, "The node model"): the caller writes the
// body's own row. The locale defaults to the site's
// (docs/architecture/languages.md); the caller mirrors the returned one into
// its table's search_locale.
export async function insertNode(
  sql: TxSql,
  opts: { body: BodyKind | null; slug: string; spaceId: string; createdBy: string | null; visibility: Visibility | null; title: string; locale?: string | null }
): Promise<{ id: string; body: BodyKind | null; locale: string }> {
  const locale = assertContentLocale(opts.locale ?? siteDefaultLocale());
  const [row] = await sql<{ id: string }[]>`
    insert into nodes (body, slug, space_id, created_by, visibility, title, locale)
    values (${opts.body}, ${opts.slug}, ${opts.spaceId}, ${opts.createdBy}, ${opts.visibility}, ${opts.title}, ${locale})
    returning id`;
  return { id: row.id, body: opts.body, locale };
}

// A node keeps a language disabled later; it just can't be given one.
function assertContentLocale(locale: string): string {
  if (!isEnabledLocale(locale)) {
    throw new CodedError('locale_not_enabled', `"${locale}" is not an enabled language.`);
  }
  return locale;
}

// The search_locale mirrors change in the same transaction, so the generated
// search_tsv recomputes in the new language for this row only.
export async function setNodeLocale(id: string, locale: string, within?: TxSql): Promise<void> {
  assertContentLocale(locale);
  await inTransaction(within, async (sql) => {
    const rows = await sql`update nodes set locale = ${locale}, updated_at = now() where id = ${id} returning id`;
    if (rows.length === 0) throw new CodedError('not_found', 'Not found');
    await sql`update pages set search_locale = ${locale} where id = ${id}`;
    // A document's detected-language suggestion is answered by any choice.
    await sql`update documents set search_locale = ${locale}, detected_locale = null where id = ${id}`;
    await sql`update collections set search_locale = ${locale} where id = ${id}`;
  });
}

// A space's access_level is an upper bound: an override, or a node moved
// into a stricter space, may only be equal or stricter, never wider.
// Widening past the space is a share link's job, not visibility's.
const VISIBILITY_RANK: Record<Visibility, number> = { public: 0, internal: 1, restricted: 2 };

export function assertNotWiderThanSpace(visibility: Visibility, spaceAccessLevel: Visibility): void {
  if (VISIBILITY_RANK[visibility] < VISIBILITY_RANK[spaceAccessLevel]) {
    throw new CodedError('widening_not_allowed', `A node cannot be made more accessible than its space (${spaceAccessLevel}) — ` +
        "an admin raises the space's access level first, under Settings → Spaces.");
  }
}

// null inherits the space's level, live. 'public' is stored as inherit: it
// can only equal a public space's level, and as an override it would outlive
// that space being narrowed. Returns what was stored. `touch` bumps
// updated_at, for a node no content save bumps (a document, a collection).
export async function setNodeVisibility(id: string, visibility: Visibility | null, opts: { touch?: boolean; within?: TxSql } = {}): Promise<Visibility | null> {
  return inTransaction(opts.within, async (sql) => {
    const [row] = await sql<{ access_level: Visibility }[]>`
      select ns.access_level from nodes n join spaces ns on ns.id = n.space_id
      where n.id = ${id} for update of n`;
    if (!row) throw new CodedError('not_found', 'Not found');
    if (visibility !== null) assertNotWiderThanSpace(visibility, row.access_level);
    const stored = visibility === 'public' ? null : visibility;
    await sql`update nodes set visibility = ${stored} where id = ${id}`;
    if (opts.touch) await touchNode(sql, id);
    return stored;
  });
}

// Narrowing a space narrows its wider overrides to the new level, as
// setNodeSpace does on a move. Inheriting nodes follow the space live.
export async function narrowOverridesToSpace(sql: TxSql, spaceId: string, accessLevel: Visibility): Promise<void> {
  const wider = (Object.keys(VISIBILITY_RANK) as Visibility[]).filter((v) => VISIBILITY_RANK[v] < VISIBILITY_RANK[accessLevel]);
  if (wider.length === 0) return;
  await sql`update nodes set visibility = ${accessLevel} where space_id = ${spaceId} and visibility = any(${wider}::text[])`;
}

// Changes the node's route: the old URL 404s, no slug history (docs/architecture/routing.md).
// A restricted target needs `user` to be a member or admin. An override wider
// than the target is narrowed to its level rather than refusing the move.
export async function setNodeSpace(id: string, spaceId: string, user: SessionUser | null, within?: TxSql): Promise<void> {
  await inTransaction(within, async (sql) => {
    const [node] = await sql<{ slug: string; visibility: Visibility | null }[]>`
      select slug, visibility from nodes where id = ${id} for update`;
    if (!node) throw new CodedError('not_found', 'Not found');
    const [target] = isUuid(spaceId) ? await sql<{ access_level: Visibility }[]>`select access_level from spaces where id = ${spaceId}` : [];
    if (!target) throw new CodedError('not_found', 'Unknown space');
    // Who may place a node there before what is there: a slug taken in a space
    // the mover may not reach is not theirs to learn.
    await assertCanPlaceInSpace(sql, user, spaceId, target.access_level);
    await assertSlugAvailable(sql, node.slug, id, spaceId);
    const visibility =
      node.visibility !== null && VISIBILITY_RANK[node.visibility] < VISIBILITY_RANK[target.access_level]
        ? target.access_level
        : node.visibility;
    await sql`update nodes set space_id = ${spaceId}, visibility = ${visibility}, updated_at = now() where id = ${id}`;
  });
}

/**
 * A node's title and slug, whatever its body: the title mirrored for search in
 * its body's table, as each kind of body's rename does. A slug is cleaned and
 * must be free in the node's space.
 */
export async function renameNode(id: string, changes: { title?: string; slug?: string }, within?: TxSql): Promise<void> {
  const title = changes.title !== undefined ? changes.title.trim() : undefined;
  if (title !== undefined && title === '') throw new CodedError('title_required', 'Title cannot be empty');
  const slug = changes.slug !== undefined ? cleanSlug(changes.slug) : undefined;
  if (slug !== undefined && slug === '') throw new CodedError('slug_required', 'URL slug cannot be empty');
  if (title === undefined && slug === undefined) return;
  await inTransaction(within, async (sql) => {
    const [node] = await sql<{ space_id: string }[]>`select space_id from nodes where id = ${id} for update`;
    if (!node) throw new CodedError('not_found', 'Not found');
    if (slug !== undefined) {
      await assertSlugAvailable(sql, slug, id, node.space_id);
      await sql`update nodes set slug = ${slug} where id = ${id}`;
    }
    if (title !== undefined) {
      // search_title mirrors nodes.title: a generated search_tsv can't read another table.
      await sql`update nodes set title = ${title} where id = ${id}`;
      await sql`update pages set search_title = ${title} where id = ${id}`;
      await sql`update documents set search_title = ${title} where id = ${id}`;
      await sql`update collections set search_title = ${title} where id = ${id}`;
    }
    await touchNode(sql, id);
  });
}

// Cascades to the node's own table, its shares, tags, properties and locks, and
// both directions of `edges`.
export async function deleteNodeTx(sql: TxSql, id: string): Promise<boolean> {
  const rows = await sql`delete from nodes where id = ${id} returning id`;
  return rows.length > 0;
}

export async function deleteNode(id: string): Promise<void> {
  await deleteNodeTx(db, id);
}

// Documents have no write chokepoint that bumps updated_at, as pages'
// persistDocTx does: call this wherever a document's node-level facts change.
export async function touchNode(sql: TxSql, id: string): Promise<void> {
  await sql`update nodes set updated_at = now() where id = ${id}`;
}

// Aliases are caller-written identifiers, never user input; checked anyway
// because they reach db.unsafe.
const IDENT_RE = /^[a-z_][a-z0-9_]*$/i;

// For queries that build a node's URL: the default space's slug is null,
// nodePath()'s "no prefix". The left join is only defensive (space_id is NOT NULL).
export function spaceJoin(nodeAlias: string, nsAlias = 'ns'): string {
  if (!IDENT_RE.test(nodeAlias) || !IDENT_RE.test(nsAlias)) throw new Error('spaceJoin: invalid alias');
  return `left join spaces ${nsAlias} on ${nsAlias}.id = ${nodeAlias}.space_id`;
}

export function spaceSlugColumn(nsAlias = 'ns'): string {
  if (!IDENT_RE.test(nsAlias)) throw new Error('spaceSlugColumn: invalid alias');
  return `${nsAlias}.slug as space_slug`;
}

// The viewer-scoped read predicate over `nodes` under `alias` (docs/architecture/authorization.md).
// A null visibility inherits the space's access_level, live. Admin: all.
// Signed out: public. Signed in: public, internal, their own nodes, and restricted
// ones through space membership (inherited) or a share (override).
export function readableNodes(user: { id: string; role: string } | null, alias: string): postgres.Fragment {
  if (!IDENT_RE.test(alias)) throw new Error(`readableNodes: invalid alias "${alias}"`);
  const col = (name: string) => db.unsafe(`${alias}.${name}`);
  const effective = db.unsafe(`coalesce(${alias}.visibility, (select access_level from spaces where id = ${alias}.space_id))`);
  if (!user) return db`(${effective} = 'public')`;
  if (user.role === 'admin') return db`(true)`;
  return db`(
    ${effective} in ('public', 'internal')
    or ${col('created_by')} = ${user.id}
    or (${col('visibility')} is not null and
      ${col('id')} in (select node_id from node_shares where user_id = ${user.id})
    )
    or (${col('visibility')} is null and exists (
      select 1 from space_members nm where nm.space_id = ${col('space_id')} and nm.user_id = ${user.id}
    ))
  )`;
}

// A statement is readable only if every node it rests on is
// (docs/adr/0024-a-statement-records-its-origin.md): the caller checks the
// nodes it is about; this is the node whose body stated it, under `alias`'s
// origin_node_id. A direct statement rests on no other node.
export function readableOrigin(user: { id: string; role: string } | null, alias: string): postgres.Fragment {
  if (!IDENT_RE.test(alias)) throw new Error(`readableOrigin: invalid alias "${alias}"`);
  if (user?.role === 'admin') return db`(true)`;
  const origin = db.unsafe(`${alias}.origin_node_id`);
  return db`(${origin} is null or exists (select 1 from nodes origin_node where origin_node.id = ${origin} and ${readableNodes(user, 'origin_node')}))`;
}

/** A node a picker offers: its kind of body, where it sits — its space, by name — and its address's parts. */
export interface NodeSearchHit {
  id: string;
  body: BodyKind;
  title: string;
  slug: string;
  space_slug: string | null;
  space_name: string | null;
}

/** A page of a node search: the hits, whether more follow, and the kinds with a node titled exactly as searched. */
export interface NodeSearchHits {
  hits: NodeSearchHit[];
  more: boolean;
  /** The kinds searched that have a readable node whose title is the term itself, case aside. */
  exact: BodyKind[];
}

/**
 * The readable nodes with a body of `bodies` whose title contains `q` literally (`%` and `_`
 * are not wildcards), across spaces: an exact title first, then the most
 * recently changed, ties broken by id so pages never overlap.
 */
export async function searchNodesForUser(
  user: SessionUser | null,
  q: string,
  opts: { bodies: readonly BodyKind[]; limit?: number; offset?: number; exclude?: readonly string[] }
): Promise<NodeSearchHits> {
  const term = q.trim();
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 50);
  const offset = Math.max(opts.offset ?? 0, 0);
  if (opts.bodies.length === 0) return { hits: [], more: false, exact: [] };
  const bodies = opts.bodies as BodyKind[];
  const literal = term.replace(/[\\%_]/g, '\\$&');
  const match = term ? db`n.title ilike ${`%${literal}%`}` : db`true`;
  const kept = opts.exclude?.length ? db`n.id not in ${db(opts.exclude as string[])}` : db`true`;
  const exactFirst = term ? db`(lower(n.title) = lower(${term})) desc,` : db``;
  const rows = await db<NodeSearchHit[]>`
    select n.id, n.body, n.title, n.slug, ${db.unsafe(spaceSlugColumn())}, ns.name as space_name
    from nodes n ${db.unsafe(spaceJoin('n'))}
    where n.body in ${db(bodies)} and ${match} and ${kept} and ${readableNodes(user, 'n')}
    order by ${exactFirst} n.updated_at desc, n.id
    limit ${limit + 1} offset ${offset}`;
  const exact = term
    ? (
        await db<{ body: BodyKind }[]>`
          select distinct n.body from nodes n
          where n.body in ${db(bodies)} and lower(n.title) = lower(${term}) and ${readableNodes(user, 'n')}`
      ).map((r) => r.body)
    : [];
  return { hits: rows.slice(0, limit), more: rows.length > limit, exact };
}
