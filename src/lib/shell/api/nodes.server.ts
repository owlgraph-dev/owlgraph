// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// A node as the public API reads and writes it (docs/architecture/api.md,
// "Nodes"; docs/features/004-headless-graph-backend.md, criteria 5 to 9 and
// 15). Every node reads the same way, with a body or without, as its reader
// may read it: what rests on a node they may not read is left out, and
// counted out. It draws on several features at once — the node, its space,
// its classes and values, its relationships, its body's rendering — so it
// lives here, where the shell composes them.
import { z } from 'zod';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { refreshCollectionSearchMeta } from '#lib/features/collections/server.ts';
import { refreshDocumentSearchMeta } from '#lib/features/documents/server.ts';
import { countNodeRelationships, getNodeRelationships, type RelationshipEdge } from '#lib/features/graph/server.ts';
import { effectiveVisibility, nodePath, type Visibility } from '#lib/features/nodes/index.ts';
import {
  assertCanPlaceInSpace,
  assertNotWiderThanSpace,
  assertSlugAvailable,
  cleanSlug,
  getNodeShares,
  insertNode,
  nodeIri,
  renameNode,
  setNodeLocale,
  setNodeShares,
  setNodeSpace,
  setNodeVisibility,
  slugify,
  touchNode,
  userCanWriteNode,
  type NodeRow,
  type SharesChange,
} from '#lib/features/nodes/server.ts';
import { getPage } from '#lib/features/pages/server.ts';
import { renderPage, type RenderablePage } from '#lib/features/reader/server.ts';
import { prefixOf, type ClassGround } from '#lib/features/semantic/index.ts';
import {
  classIdsByName,
  defaultNamespace,
  getNodeClassRefs,
  getNodeProperties,
  getNodeTags,
  listVocabularies,
  setManualProperties,
  setNodeClasses,
  setNodeTags,
  termIri,
} from '#lib/features/semantic/server.ts';
import { getDefaultSpace, getSpace } from '#lib/features/spaces/server.ts';
import { CodedError } from '#lib/platform/codedError.ts';
import { db, type TxSql } from '#lib/platform/db.server.ts';
import type { Logger } from '#lib/platform/logger.server.ts';

// --- Shapes ------------------------------------------------------------------

/** A node's id: what one node stores of another. Its IRI expands it. */
export const NODE_ID = z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);
const BODY = z.enum(['page', 'document', 'collection']);
const VISIBILITY = z.enum(['public', 'internal', 'restricted']);

const ORIGIN = z
  .union([z.object({ kind: z.literal('direct') }), z.object({ kind: z.literal('body'), nodeId: NODE_ID, plugin: z.string().nullable() })])
  .describe('Where a statement comes from: stated directly, or by the body of the node it names, through the plugin its kind of body comes from.');
const GROUND = z
  .union([
    z.object({ kind: z.literal('class'), class: z.string() }),
    z.object({ kind: z.literal('property'), property: z.string() }),
    z.object({ kind: z.literal('relationship'), type: z.string(), end: z.enum(['source', 'target']) }),
  ])
  .describe('What an inferred class follows from: a class below it, a value of a property whose domain infers it, or a relationship whose domain (the node starts it) or range (it ends there) does.');
const VALUE = z.object({ name: z.string(), value: z.string() });
export const NODE_REF = z.object({ id: NODE_ID, iri: z.string(), title: z.string(), body: BODY.nullable(), address: z.string() });
export const RELATIONSHIP = z.object({
  type: z.string().describe('The relationship type it is stated with, by its name.'),
  typeIri: z.string(),
  label: z.string(),
  node: NODE_REF.describe('The node at its other end.'),
  statements: z.array(z.object({ origin: ORIGIN, properties: z.array(VALUE) })).describe('Each statement of it, once per origin.'),
});
const RELATIONSHIPS = z.object({
  total: z.number().int().describe('How many there are, as the reader may read them.'),
  items: z.array(RELATIONSHIP).describe('The first of them, at most 50.'),
});

export const NODE = z.object({
  id: NODE_ID,
  iri: z.string().describe('Its IRI: the base IRI, /-/node/ and its id. It resolves, and never changes.'),
  body: BODY.nullable().describe('Its kind of body; null for a node without one.'),
  title: z.string(),
  slug: z.string(),
  address: z.string().describe('Its address on this instance, which changes with a rename or a move.'),
  space: z.object({ id: NODE_ID, slug: z.string().nullable(), name: z.string() }),
  locale: z.string().describe('The language its content is in.'),
  visibility: VISIBILITY.nullable().describe('Its own visibility; null inherits its space’s.'),
  effectiveVisibility: VISIBILITY,
  createdAt: z.string(),
  updatedAt: z.string(),
  createdBy: NODE_ID.nullable(),
  classes: z
    .array(
      z.object({
        name: z.string(),
        iri: z.string(),
        label: z.string(),
        inferred: z.boolean(),
        inferredFrom: z.array(GROUND).optional(),
        origins: z.array(ORIGIN),
      })
    )
    .describe('Those it states, then those it is of by inference, each marked.'),
  properties: z.array(z.object({ name: z.string(), iri: z.string(), value: z.string(), origins: z.array(ORIGIN) })),
  tags: z.array(z.string()),
  relationships: z.object({ outgoing: RELATIONSHIPS, incoming: RELATIONSHIPS }).describe('Stated with a type, in each direction.'),
  shares: z.array(NODE_ID).optional().describe('The people it is shared with, by id: given to whoever may change it.'),
});
export type NodeAnswer = z.input<typeof NODE>;

export const NODE_BODY = z.object({
  body: BODY,
  html: z.string().describe('The body rendered for the reader, with no scripts.'),
  css: z.string().describe('The stylesheet its markup’s data-b attributes point into.'),
  states: z.object({
    properties: z.array(z.object({ name: z.string(), iri: z.string(), value: z.string() })),
    relationships: z.array(RELATIONSHIP),
  }).describe('What the body states: the values and the relationships it is the origin of.'),
});
export type NodeBodyAnswer = z.input<typeof NODE_BODY>;

export const VALUES = z.array(z.object({ name: z.string().min(1), value: z.string() }));
export const NEW_NODE = z.object({
  title: z.string().trim().min(1),
  slug: z.string().optional().describe('Made from the title when left out.'),
  spaceId: NODE_ID.optional().describe('The default space when left out.'),
  locale: z.string().optional().describe('An enabled language; the site’s default when left out.'),
  visibility: VISIBILITY.optional().describe('Left out, it inherits its space’s; never wider than it.'),
  classes: z.array(z.string()).optional().describe('Class names.'),
  properties: VALUES.optional().describe('Values stated directly.'),
  tags: z.array(z.string()).optional(),
});
export const NODE_CHANGE = z.object({
  title: z.string().optional(),
  slug: z.string().optional(),
  spaceId: NODE_ID.optional(),
  locale: z.string().optional(),
  visibility: VISIBILITY.nullable().optional().describe('null inherits its space’s again.'),
  shares: z.array(NODE_ID).optional().describe('Every person it is to be shared with, by id.'),
  classes: z.array(z.string()).optional().describe('Every class it is to state, by name.'),
  properties: VALUES.optional().describe('Every value it is to state directly; values its body states stay.'),
  tags: z.array(z.string()).optional(),
});

// --- Reading -----------------------------------------------------------------

const LISTED = 50;

/** A term's IRI by its name, its vocabulary's namespace read once. */
export async function termIris(): Promise<(name: string) => string> {
  const namespaces = new Map((await listVocabularies()).map((v) => [v.prefix, v.namespace]));
  return (name) => termIri(namespaces.get(prefixOf(name)) ?? defaultNamespace(prefixOf(name)), name);
}

/** A relationship as the API answers it: its type, the node at its other end, each statement with its origin. */
export function relationshipOf(edge: RelationshipEdge, iriOf: (name: string) => string): z.input<typeof RELATIONSHIP> {
  return {
    type: edge.relationshipType,
    typeIri: iriOf(edge.relationshipType),
    label: edge.relationshipLabel,
    node: { id: edge.node.id, iri: nodeIri(edge.node.id), title: edge.node.title, body: edge.node.body, address: edge.node.url },
    statements: edge.statements.map((s) => ({ origin: s.origin, properties: s.properties.map(({ name, value }) => ({ name, value })) })),
  };
}

/** The node as `viewer` reads it; the caller has checked that they may. */
export async function nodeAnswer(viewer: SessionUser, node: NodeRow): Promise<NodeAnswer> {
  const [space, classes, properties, tags, outgoing, incoming, totals, iriOf, mayChange] = await Promise.all([
    getSpace(db, node.space_id),
    getNodeClassRefs(node.id, { inferred: true, viewer }),
    getNodeProperties(node.id, viewer),
    getNodeTags(node.id),
    getNodeRelationships(viewer, node.id, { direction: 'outgoing', inference: false, limit: LISTED }),
    getNodeRelationships(viewer, node.id, { direction: 'incoming', inference: false, limit: LISTED }),
    countNodeRelationships(viewer, node.id),
    termIris(),
    userCanWriteNode(viewer, node),
  ]);
  const classNames = new Map(classes.map((c) => [c.id, c.slug]));
  const ground = (g: ClassGround): z.input<typeof GROUND> =>
    g.kind === 'class' ? { kind: 'class', class: classNames.get(g.classId) ?? g.classId } : g.kind === 'property' ? { kind: 'property', property: g.name } : g;
  return {
    id: node.id,
    iri: nodeIri(node.id),
    body: node.body,
    title: node.title,
    slug: node.slug,
    address: nodePath(node.space_slug, node.slug),
    space: { id: node.space_id, slug: space?.slug ?? null, name: space?.name ?? '' },
    locale: node.locale,
    visibility: node.visibility,
    effectiveVisibility: effectiveVisibility(node),
    createdAt: new Date(node.created_at).toISOString(),
    updatedAt: new Date(node.updated_at).toISOString(),
    createdBy: node.created_by,
    classes: classes.map((c) => ({
      name: c.slug,
      iri: iriOf(c.slug),
      label: c.name,
      inferred: !!c.inferredFrom,
      ...(c.inferredFrom ? { inferredFrom: c.inferredFrom.map(ground) } : {}),
      origins: c.origins,
    })),
    properties: properties.map((p) => ({ name: p.name, iri: iriOf(p.name), value: p.value, origins: p.origins })),
    tags,
    relationships: {
      outgoing: { total: totals.outgoing, items: outgoing.map((e) => relationshipOf(e, iriOf)) },
      incoming: { total: totals.incoming, items: incoming.map((e) => relationshipOf(e, iriOf)) },
    },
    ...(mayChange ? { shares: await getNodeShares(node.id) } : {}),
  };
}

/**
 * The node's body rendered for `viewer` (criterion 15), as get_page_html
 * renders a page for an agent: HTML with its stylesheet and no scripts, no
 * plugin's service read live. A page is its content; a document and a
 * collection are what a page shows when it embeds them.
 */
export async function nodeBodyAnswer(viewer: SessionUser, node: NodeRow, log: Logger): Promise<NodeBodyAnswer> {
  if (!node.body) throw new CodedError('no_body', 'This node has no body');
  let renderable: RenderablePage;
  if (node.body === 'page') {
    const page = await getPage(node.id);
    if (!page) throw new CodedError('no_body', 'This node has no body');
    renderable = page;
  } else {
    const embed = { type: node.body === 'document' ? 'documentBlock' : 'collectionBlock', attrs: { blockId: 'body', nodeId: node.id } };
    renderable = { id: node.id, doc: { type: 'doc', content: [embed] } as unknown as RenderablePage['doc'], locale: node.locale, content_scheme: null };
  }
  const [{ html, css }, properties, outgoing, iriOf] = await Promise.all([
    renderPage(renderable, { kind: 'agent', user: viewer, log }),
    getNodeProperties(node.id, viewer),
    getNodeRelationships(viewer, node.id, { direction: 'outgoing', inference: false, limit: LISTED }),
    termIris(),
  ]);
  const byBody = (origin: { kind: string; nodeId?: string }) => origin.kind === 'body' && origin.nodeId === node.id;
  return {
    body: node.body,
    html,
    css,
    states: {
      properties: properties.filter((p) => p.origins.some(byBody)).map((p) => ({ name: p.name, iri: iriOf(p.name), value: p.value })),
      relationships: outgoing
        .map((e) => ({ ...e, statements: e.statements.filter((s) => byBody(s.origin)) }))
        .filter((e) => e.statements.length > 0)
        .map((e) => relationshipOf(e, iriOf)),
    },
  };
}

// --- Writing -----------------------------------------------------------------

/** A database refusal as the API's: a slug taken in a race, a share with nobody. */
function fromDatabase(e: unknown): never {
  const { code, constraint_name } = e as { code?: string; constraint_name?: string };
  if (code === '23505') throw new CodedError('slug_taken', 'That URL is already taken');
  if (code === '23503' && constraint_name === 'node_shares_user_id_fkey') {
    throw new CodedError('invalid_request', 'Someone it is shared with does not exist', { field: 'shares' });
  }
  throw e;
}

/** What it states, set in `sql`'s transaction: its classes, its direct values, its tags. */
async function setStatements(sql: TxSql, id: string, input: { classes?: string[]; properties?: { name: string; value: string }[]; tags?: string[] }) {
  if (input.classes !== undefined) await setNodeClasses(id, await classIdsByName(input.classes, sql), sql);
  if (input.properties !== undefined) await setManualProperties(id, input.properties, sql);
  if (input.tags !== undefined) await setNodeTags(id, input.tags, sql);
}

/** A node without a body (criterion 7), all of it or none; its id. */
export async function createBareNode(user: SessionUser, input: z.output<typeof NEW_NODE>): Promise<{ id: string; spaceId: string }> {
  try {
    return await db.begin(async (sql) => {
      const space = input.spaceId ? await getSpace(sql, input.spaceId) : await getDefaultSpace(sql);
      if (!space) throw new CodedError('unknown_space', 'Unknown space');
      await assertCanPlaceInSpace(sql, user, space.id, space.access_level);
      if (input.visibility) assertNotWiderThanSpace(input.visibility, space.access_level);
      let slug = slugify(input.title);
      if (input.slug !== undefined) {
        slug = cleanSlug(input.slug);
        if (!slug) throw new CodedError('slug_required', 'URL slug cannot be empty');
        await assertSlugAvailable(sql, slug, undefined, space.id);
      }
      // 'public' is stored as inheriting, as setNodeVisibility stores it.
      const visibility = input.visibility && input.visibility !== 'public' ? input.visibility : null;
      const node = await insertNode(sql, { body: null, slug, spaceId: space.id, createdBy: user.id, visibility, title: input.title, locale: input.locale });
      await setStatements(sql, node.id, input);
      return { id: node.id, spaceId: space.id };
    });
  } catch (e) {
    return fromDatabase(e);
  }
}

export interface NodeChangeOutcome {
  visibility?: { from: Visibility | null; to: Visibility | null };
  shares?: SharesChange;
}

/**
 * A change to a node (criterion 8), all of it or none: one field refused
 * leaves every other as it was. Its title and slug, then its space, its
 * visibility (against the space it ends in), its language, who it is shared
 * with, its classes, values and tags. Changing its classes deletes no value.
 */
export async function changeNode(user: SessionUser, node: NodeRow, input: z.output<typeof NODE_CHANGE>): Promise<NodeChangeOutcome> {
  try {
    return await db.begin(async (sql) => {
      const outcome: NodeChangeOutcome = {};
      if (input.title !== undefined || input.slug !== undefined) await renameNode(node.id, { title: input.title, slug: input.slug }, sql);
      if (input.spaceId !== undefined) {
        // An unknown space is the request's fault, not a missing node.
        if (!(await getSpace(sql, input.spaceId))) throw new CodedError('unknown_space', 'Unknown space');
        await setNodeSpace(node.id, input.spaceId, user, sql);
      }
      if (input.visibility !== undefined) {
        const to = await setNodeVisibility(node.id, input.visibility, { within: sql });
        outcome.visibility = { from: node.visibility, to };
      }
      if (input.locale !== undefined) await setNodeLocale(node.id, input.locale, sql);
      if (input.shares !== undefined) outcome.shares = await setNodeShares(node.id, input.shares, sql);
      await setStatements(sql, node.id, input);
      // A document's and a collection's search reads their values and tags.
      if (input.properties !== undefined || input.tags !== undefined) {
        if (node.body === 'document') await refreshDocumentSearchMeta(node.id, sql);
        if (node.body === 'collection') await refreshCollectionSearchMeta(node.id, sql);
      }
      if (Object.values(input).some((v) => v !== undefined)) await touchNode(sql, node.id);
      return outcome;
    });
  } catch (e) {
    return fromDatabase(e);
  }
}
