// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The class hierarchy (docs/architecture/semantic-layer.md): admin-defined
// classes, each with one parent or none, to any depth. A class is a term of a
// vocabulary: its slug is its full name, `prefix:name` or bare in the
// instance's own. A class says what a node is, never what it holds: a node
// states any number of classes, or none (node_class_statements), whatever its
// kind of body. A class statement has an origin like every statement; no body
// states a class, so each is direct (docs/features/006-semantic-layer.md,
// "Non-goals").
import { db, inTransaction, type TxSql } from '#lib/platform/db.server.ts';
import { isUuid } from '#lib/features/nodes/index.ts';
import { readableNodes } from '#lib/features/nodes/server.ts';
import { distinctOrigins, originOf, type OriginColumns } from '#lib/features/nodes/index.ts';
import { labelCache, localize, compareLabels, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
import { localizedJson, parseLocalizedText } from '#lib/platform/i18n/localizedText.server.ts';
import { PARAMETER_PREFIX, TERM_NAME_RE, prefixOf } from './vocabulary';
import { orderClassTree } from './nodeClassTree';
import { nodePath } from '#lib/features/nodes/index.ts';
import { sameGround, type ClassGround, type NodeClassOption, type NodeClassRef } from './nodeClass';
import { domainRangeClassRows, domainRangeClasses } from './inference.server';

type Viewer = { id: string; role: string } | null;
import { CodedError } from '#lib/platform/codedError.ts';

// label and description are stored LocalizedText; each channel resolves them (docs/architecture/languages.md).
export interface NodeClassRow {
  id: string;
  slug: string;
  /** The prefix of its vocabulary; '' for the instance's own. */
  vocabulary: string;
  label: LocalizedText;
  description: LocalizedText;
  overview_node_id: string | null;
  parent_id: string | null; // null for a class at the top
}

export interface NodeClassListRow extends NodeClassRow {
  node_count: number;
  overview_title: string | null;
  overview_path: string | null;
  parent_slug: string | null;
  depth: number; // a class at the top 0, its subclasses 1, …
}

const CLASS_COLUMNS = 'c.id, c.slug, c.vocabulary, c.label, c.description, c.overview_node_id, c.parent_id';
// Same list without the alias — for an INSERT's `returning`, which has none.
const CLASS_COLUMNS_BARE = CLASS_COLUMNS.replaceAll('c.', '');

// Resolved for the request's locale; the label falls back to the slug.
export function toNodeClassOption(row: NodeClassRow, depth: number): NodeClassOption {
  return {
    id: row.id,
    slug: row.slug,
    label: localize(row.label, row.slug),
    description: localize(row.description, ''),
    parentId: row.parent_id,
    depth,
  };
}

// Depth-first, so the table and every picker read as a tree. SQL only measures
// `depth`: siblings are ordered in TS by their resolved label, which SQL can't
// do over a LocalizedText.
export async function listNodeClasses(): Promise<NodeClassListRow[]> {
  const rows = await db<(NodeClassRow & { depth: number; node_count: number; overview_title: string | null; overview_slug: string | null; overview_space_slug: string | null; parent_slug: string | null })[]>`
    with recursive tree as (
      select c.id, 0 as depth
      from node_classes c where c.parent_id is null
      union all
      select c.id, tree.depth + 1
      from node_classes c join tree on c.parent_id = tree.id
    )
    select ${db.unsafe(CLASS_COLUMNS)}, tree.depth,
           (select count(distinct s.node_id)::int from node_class_statements s where s.class_id = c.id) as node_count,
           o.title as overview_title, o.slug as overview_slug, ons.slug as overview_space_slug,
           p.slug as parent_slug
    from node_classes c
    join tree on tree.id = c.id
    left join node_classes p on p.id = c.parent_id
    left join nodes o on o.id = c.overview_node_id
    left join spaces ons on ons.id = o.space_id`;
  const ordered = orderClassTree(rows, (a, b) => compareLabels(localize(a.label, a.slug), localize(b.label, b.slug)) || a.slug.localeCompare(b.slug));
  return ordered.map(({ overview_slug, overview_space_slug, ...r }) => ({
    ...r,
    overview_path: overview_slug ? nodePath(overview_space_slug, overview_slug) : null,
  }));
}

// Every class, in tree order: the one list every picker and catalogue reads.
export async function listNodeClassOptions(): Promise<NodeClassOption[]> {
  return (await listNodeClasses()).map((c) => toNodeClassOption(c, c.depth));
}

export async function getNodeClass(id: string, sql: TxSql = db): Promise<NodeClassRow | null> {
  const [row] = await sql<NodeClassRow[]>`select ${sql.unsafe(CLASS_COLUMNS)} from node_classes c where c.id = ${id}`;
  return row ?? null;
}

export async function getNodeClassBySlug(slug: string): Promise<NodeClassRow | null> {
  const [row] = await db<NodeClassRow[]>`select ${db.unsafe(CLASS_COLUMNS)} from node_classes c where c.slug = ${slug}`;
  return row ?? null;
}

// The classes of readable nodes — stated, or by a domain or a range from what
// the viewer may read — and every class above them. Never the whole
// catalogue, so a picker shows no class that only hidden content carries.
export async function listClassIdsInUse(user: Viewer): Promise<Set<string>> {
  const rows = await db<{ id: string }[]>`
    with recursive used(id) as (
      select id from (
        select s.class_id as id from node_class_statements s join nodes n on n.id = s.node_id where ${readableNodes(user, 'n')}
        union
        select dr.class_id from (${domainRangeClassRows(user, (alias) => readableNodes(user, alias))}) dr
      ) base
      union
      select c.parent_id from node_classes c join used on used.id = c.id where c.parent_id is not null
    )
    select id from used`;
  return new Set(rows.map((r) => r.id));
}

// `union`, not `union all`, terminates even on a cycle.
async function subtreeIds(sql: TxSql, rootId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    with recursive down as (
      select id from node_classes where id = ${rootId}
      union
      select c.id from node_classes c join down on c.parent_id = down.id
    )
    select id from down`;
  return rows.map((r) => r.id);
}

function isFkViolationOn(err: { code?: string; constraint_name?: string }, ...constraints: string[]): boolean {
  return err.code === '23503' && !!err.constraint_name && constraints.includes(err.constraint_name);
}

async function validateClassRefs(sql: TxSql, overviewNodeId: string | null, parentId: string | null): Promise<void> {
  if (overviewNodeId) {
    const [n] = await sql`select 1 from nodes where id = ${overviewNodeId}`;
    if (!n) throw new CodedError('node_not_found', 'Unknown overview page');
  }
  if (parentId) {
    const [p] = await sql`select 1 from node_classes where id = ${isUuid(parentId) ? parentId : null}`;
    if (!p) throw new CodedError('parent_invalid', 'Unknown parent class');
  }
}

// Creates a class, or changes one. `parentId` places it: under that class, or
// at the top when empty. Left out on a change, the class stays where it is.
// Its vocabulary is its slug's prefix and never changes; its name may. Its
// fields are its shape's (shapes.server.ts).
export async function upsertNodeClass(def: {
  id?: string | null;
  slug: string;
  label?: LocalizedText;
  description?: LocalizedText;
  overviewNodeId?: string | null;
  parentId?: string | null;
}): Promise<NodeClassRow> {
  const slug = String(def.slug ?? '').trim();
  if (!TERM_NAME_RE.test(slug)) {
    throw new CodedError('invalid_key', 'A name may only contain letters, numbers, underscores and hyphens (no spaces), after a prefix and a colon.');
  }
  const vocabulary = prefixOf(slug);
  if (vocabulary === PARAMETER_PREFIX) {
    throw new CodedError('reserved_vocabulary', `"${PARAMETER_PREFIX}" is reserved for query-template parameters; classes cannot be defined in it.`);
  }
  const label = localizedJson(db, parseLocalizedText(def.label));
  const description = localizedJson(db, parseLocalizedText(def.description));
  const overviewNodeId = String(def.overviewNodeId ?? '').trim() || null;
  const parentId = def.parentId === undefined ? undefined : String(def.parentId ?? '').trim() || null;

  try {
    return await db.begin(async (sql) => {
      await validateClassRefs(sql, overviewNodeId, parentId ?? null);

      if (def.id) {
        const [existing] = await sql<NodeClassRow[]>`select ${sql.unsafe(CLASS_COLUMNS)} from node_classes c where c.id = ${def.id} for update`;
        if (!existing) throw new CodedError('not_found', 'Class not found');
        if (existing.vocabulary !== vocabulary) throw new CodedError('vocabulary_fixed', "A term's vocabulary never changes.");
        const parent = parentId === undefined ? existing.parent_id : parentId;
        if (parent && parent !== existing.parent_id && (await subtreeIds(sql, existing.id)).includes(parent)) {
          throw new CodedError('class_cycle', 'A class cannot be moved under itself or one of its subclasses.');
        }
        const [row] = await sql<NodeClassRow[]>`
          update node_classes c set slug = ${slug}, label = ${label}, description = ${description},
            overview_node_id = ${overviewNodeId}, parent_id = ${parent}, updated_at = now()
          where c.id = ${def.id}
          returning ${sql.unsafe(CLASS_COLUMNS)}`;
        return row;
      }

      const [v] = await sql`select 1 from vocabularies where prefix = ${vocabulary}`;
      if (!v) throw new CodedError('vocabulary_not_found', 'That vocabulary does not exist.');
      const [row] = await sql<NodeClassRow[]>`
        insert into node_classes (slug, vocabulary, label, description, overview_node_id, parent_id)
        values (${slug}, ${vocabulary}, ${label}, ${description}, ${overviewNodeId}, ${parentId ?? null})
        returning ${sql.unsafe(CLASS_COLUMNS_BARE)}`;
      return row;
    });
  } catch (e) {
    const err = e as Error & { code?: string; constraint_name?: string };
    if (err.code === '23505') throw new CodedError('class_slug_taken', 'A class with that key already exists.');
    throw e;
  }
}

export async function deleteNodeClass(id: string): Promise<void> {
  try {
    const rows = await db`delete from node_classes where id = ${isUuid(id) ? id : null} returning id`;
    if (rows.length === 0) throw new CodedError('not_found', 'Class not found');
  } catch (e) {
    const err = e as Error & { code?: string; constraint_name?: string };
    if (isFkViolationOn(err, 'node_class_statements_class_fkey')) {
      throw new CodedError('class_in_use', 'Cannot delete a class that is still assigned to nodes.');
    }
    if (isFkViolationOn(err, 'node_classes_parent_id_fkey')) {
      throw new CodedError('class_has_children', 'Cannot delete a class that still has subclasses.');
    }
    if (isFkViolationOn(err, 'property_definitions_domain_class_fkey', 'relationship_types_domain_class_fkey', 'relationship_types_range_class_fkey')) {
      throw new CodedError('class_named_by_term', 'Cannot delete a class a property or relationship type names as its domain or range.');
    }
    throw e;
  }
}

// Replaces the node's direct classes with `classIds`, each once: any class,
// whatever the node's body, and an empty list leaves it none. An ordinary node write,
// gated by the caller, not by class:manage. Property values and relationships
// stay: a class only changes which fields its shape offers
// (docs/features/006-semantic-layer.md, criteria 6 and 7).
export async function setNodeClasses(id: string, classIds: readonly string[], within?: TxSql): Promise<NodeClassRow[]> {
  const ids = [...new Set(classIds)];
  if (!ids.every(isUuid)) throw new CodedError('class_not_found', 'Unknown class');
  return inTransaction(within, async (sql) => {
    const [node] = await sql`select 1 from nodes where id = ${id} for update`;
    if (!node) throw new CodedError('not_found', 'Not found');
    const found: NodeClassRow[] = ids.length ? [...(await sql<NodeClassRow[]>`select ${sql.unsafe(CLASS_COLUMNS)} from node_classes c where c.id = any(${ids}::uuid[])`)] : [];
    if (found.length !== ids.length) throw new CodedError('class_not_found', 'Unknown class');
    await sql`delete from node_class_statements where node_id = ${id} and origin_node_id is null`;
    for (const c of found) await sql`insert into node_class_statements (node_id, class_id) values (${id}, ${c.id})`;
    await sql`update nodes set updated_at = now() where id = ${id}`;
    return found;
  });
}

/** The ids of the classes `names` name, in their order; a name no class has is refused, naming it. */
export async function classIdsByName(names: readonly string[], sql: TxSql = db): Promise<string[]> {
  const wanted = [...new Set(names)];
  const rows = wanted.length ? await sql<{ id: string; slug: string }[]>`select id, slug from node_classes where slug = any(${wanted}::text[])` : [];
  const bySlug = new Map(rows.map((r) => [r.slug, r.id]));
  const missing = wanted.find((name) => !bySlug.has(name));
  if (missing !== undefined) throw new CodedError('class_not_found', `Unknown class "${missing}"`, { name: missing });
  return wanted.map((name) => bySlug.get(name)!);
}

// A node's classes as a list query selects them, `as classes`, for the node
// under `alias`, each once with the origins it is stated from: read with
// toClassRefs. A node with none selects an empty list. Every class statement
// is direct, so none rests on a node the reader may not read.
const ALIAS_RE = /^[a-z_][a-z0-9_]*$/i;
export function nodeClassesColumn(alias = 'n'): string {
  if (!ALIAS_RE.test(alias)) throw new Error('nodeClassesColumn: invalid alias');
  return `coalesce((select json_agg(json_build_object('id', c.id, 'slug', c.slug, 'label', c.label, 'origins', o.origins) order by c.slug)
    from (select s.class_id, json_agg(json_build_object('origin_node_id', s.origin_node_id, 'origin_plugin', s.origin_plugin)) as origins
          from node_class_statements s where s.node_id = ${alias}.id group by s.class_id) o
    join node_classes c on c.id = o.class_id), '[]'::json) as classes`;
}

// The ids of a node's classes, `as class_ids`, for the node under `alias`: what
// the graph filters and colours by.
export function nodeClassIdsColumn(alias = 'n'): string {
  if (!ALIAS_RE.test(alias)) throw new Error('nodeClassIdsColumn: invalid alias');
  return `array(select distinct s.class_id from node_class_statements s where s.node_id = ${alias}.id order by s.class_id) as class_ids`;
}

/** A class as nodeClassesColumn selects it. */
export interface StoredClassRef {
  id: string;
  slug: string;
  label: LocalizedText;
  origins: OriginColumns[];
}

/** Named in the request's language, in the order of their names. */
export function toClassRefs(stored: readonly StoredClassRef[], label = labelCache()): NodeClassRef[] {
  return stored
    .map((c) => ({ id: c.id, slug: c.slug, name: label(c.slug, c.label), origins: distinctOrigins((c.origins ?? []).map(originOf)) }))
    .sort((a, b) => compareLabels(a.name, b.name) || a.slug.localeCompare(b.slug));
}

/** The classes a node states; with `inferred`, then those it is of by inference for `viewer`, who may read the node. */
export async function getNodeClassRefs(nodeId: string, opts: { inferred?: false } | { inferred: true; viewer: Viewer } = {}): Promise<NodeClassRef[]> {
  const [row] = await db<{ classes: StoredClassRef[] }[]>`select ${db.unsafe(nodeClassesColumn())} from nodes n where n.id = ${nodeId}`;
  const classes = toClassRefs(row?.classes ?? []);
  if (!opts.inferred) return classes;
  const [withInferred] = await withInferredClasses([{ id: nodeId, classes }], opts.viewer);
  return withInferred.classes;
}

/** The names of the classes a node is of by inference for `viewer`, sorted: what a save answers, so the editor knows when to reload its fields. */
export async function getInferredClassNames(nodeId: string, viewer: Viewer): Promise<string[]> {
  const classes = await getNodeClassRefs(nodeId, { inferred: true, viewer });
  return classes.filter((c) => c.inferredFrom).map((c) => c.slug).sort();
}

/**
 * The classes of each of `ids` the viewer may read — stated, or by a domain or
 * a range from what they may read — each with every class above it
 * (docs/features/006-semantic-layer.md, criteria 18, 21 and 25). A node they
 * may not read, or none at all, has no class for them.
 */
export async function classesOfReadableNodes(user: Viewer, ids: readonly string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
  const wanted = ids.filter((id) => isUuid(id));
  if (wanted.length === 0) return out;
  const readable = (await db<{ id: string }[]>`select n.id from nodes n where n.id = any(${wanted}::uuid[]) and ${readableNodes(user, 'n')}`).map((r) => r.id);
  if (readable.length === 0) return out;
  const byDomainRange = await domainRangeClasses(user, readable);
  const pairs = [...byDomainRange].flatMap(([nodeId, classes]) => [...classes.keys()].map((classId) => [nodeId, classId] as const));
  const rows = await db<{ node_id: string; id: string }[]>`
    with recursive up(node_id, id) as (
      select node_id, class_id from (
        select s.node_id, s.class_id from node_class_statements s where s.node_id = any(${readable}::uuid[])
        union
        select t.node_id, t.class_id from unnest(${pairs.map((p) => p[0])}::uuid[], ${pairs.map((p) => p[1])}::uuid[]) as t(node_id, class_id)
      ) base
      union
      select up.node_id, c.parent_id from up join node_classes c on c.id = up.id where c.parent_id is not null
    )
    select node_id, id from up`;
  for (const r of rows) out.get(r.node_id)?.add(r.id);
  return out;
}

/**
 * Inference for `viewer` (docs/features/006-semantic-layer.md, criteria 18,
 * 21 and 25): each of `items`' stated classes, then the classes it is of by a
 * domain or a range from what the viewer may read and — unless `ancestors` is
 * false — every class above one it has, each marked inferred with what it
 * follows from, in the order of their names. The viewer may read the items
 * themselves. One read of the statements and one walk of the class tree for
 * all of them; nothing stored.
 */
export async function withInferredClasses<T extends { id: string; classes: NodeClassRef[] }>(
  items: T[],
  viewer: Viewer,
  opts: { ancestors?: boolean } = {}
): Promise<T[]> {
  if (items.length === 0) return items;
  const ancestors = opts.ancestors !== false;
  const byDomainRange = await domainRangeClasses(viewer, items.map((i) => i.id));
  const base = new Set([...items.flatMap((i) => i.classes.map((c) => c.id)), ...[...byDomainRange.values()].flatMap((classes) => [...classes.keys()])]);
  if (base.size === 0) return items;
  const rows = await db<{ start_id: string; id: string; slug: string; label: LocalizedText; distance: number }[]>`
    with recursive up(start_id, id, distance) as (
      select c.id, c.id, 0 from node_classes c where c.id = any(${[...base]}::uuid[])
      union all
      select up.start_id, c.parent_id, up.distance + 1 from up join node_classes c on c.id = up.id
      -- A depth no tree reaches: a cycle stops here.
      where c.parent_id is not null and ${ancestors} and up.distance < 64
    )
    select up.start_id, c.id, c.slug, c.label, up.distance from up join node_classes c on c.id = up.id`;
  const label = labelCache();
  const known = new Map(rows.map((r) => [r.id, r]));
  return items.map((item) => {
    const own = new Set(item.classes.map((c) => c.id));
    const inferred = new Map<string, NodeClassRef>();
    const add = (id: string, ground: ClassGround) => {
      const r = known.get(id);
      if (own.has(id) || !r) return;
      const ref = inferred.get(id) ?? { id, slug: r.slug, name: label(r.slug, r.label), origins: [], inferredFrom: [] };
      if (!ref.inferredFrom!.some((g) => sameGround(g, ground))) ref.inferredFrom!.push(ground);
      inferred.set(id, ref);
    };
    const fromDomainRange = byDomainRange.get(item.id) ?? new Map<string, ClassGround[]>();
    for (const [classId, grounds] of fromDomainRange) for (const g of grounds) add(classId, g);
    if (ancestors) {
      const starts = new Set([...own, ...fromDomainRange.keys()]);
      for (const r of rows) if (r.distance > 0 && starts.has(r.start_id)) add(r.id, { kind: 'class', classId: r.start_id });
    }
    const extra = [...inferred.values()].sort((a, b) => compareLabels(a.name, b.name) || a.slug.localeCompare(b.slug));
    return extra.length ? { ...item, classes: [...item.classes, ...extra] } : item;
  });
}

