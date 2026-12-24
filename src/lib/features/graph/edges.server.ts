// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Edge property values (edge_properties) and a node's typed edges. The
// relationship-type catalogue is the semantic feature's.
import { db, type TxSql } from '#lib/platform/db.server.ts';
import { labelCache, localize, hasText, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
import * as m from '#lib/paraglide/messages.js';
import { nodePath, originOf, type RelationshipGroupView, type StatementOrigin } from '#lib/features/nodes/index.ts';
import { spaceJoin, spaceSlugColumn, readableNodes, readableOrigin, type BodyKind } from '#lib/features/nodes/server.ts';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { clampFirst } from '#lib/platform/pagination.ts';
import { edgeReadingsCte, getExistingRelationshipNames } from '#lib/features/semantic/server.ts';
import { LOCALIZED_TEXT_DATATYPE, isParameterName } from '#lib/features/semantic/index.ts';
import { hydrateContentNodes, type TraversalNodeHit } from '#lib/features/query/server.ts';
import type { EdgeDirection } from '#lib/features/query/index.ts';

// Batched for display: labels, and values that are one text per language, come
// out in the reader's language, never as the stored JSON. A name with no
// definition is labelled by itself and valued as text
// (docs/architecture/semantic-layer.md, "Vocabularies").
export async function getEdgeProperties(edgeIds: string[]): Promise<Map<string, { name: string; label: string; value: string }[]>> {
  if (edgeIds.length === 0) return new Map();
  const rows = await db<{ edge_id: string; name: string; label: LocalizedText | null; datatype: string | null; value: string }[]>`
    select lp.edge_id, lp.name, pd.label, pd.datatype, lp.value
    from edge_properties lp
    left join property_definitions pd on pd.name = lp.name
    where lp.edge_id in ${db(edgeIds)}
    order by lp.edge_id, lp.name`;
  const label = labelCache();
  const map = new Map<string, { name: string; label: string; value: string }[]>();
  for (const r of rows) {
    const list = map.get(r.edge_id) ?? [];
    list.push({ name: r.name, label: label(r.name, r.label), value: r.datatype === LOCALIZED_TEXT_DATATYPE ? localizedValue(r.value) : r.value });
    map.set(r.edge_id, list);
  }
  return map;
}

/** A stored one-text-per-language value, in the reader's language ('' for one that is not such a value). */
function localizedValue(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? localize(parsed as LocalizedText, '') : '';
  } catch {
    return '';
  }
}

// Replaced wholesale: edge_properties rows have no identity worth a diff. A
// name under the reserved `parameter` prefix is a template's, never a fact.
export async function applyEdgeProperties(sql: TxSql, edgeId: string, properties: { name: string; value: string }[]) {
  await sql`delete from edge_properties where edge_id = ${edgeId}`;
  for (const p of properties.filter((p) => !isParameterName(p.name))) {
    await sql`insert into edge_properties (edge_id, name, value) values (${edgeId}, ${p.name}, ${p.value})`;
  }
}

// A node's typed relationships (MCP get_relationships), each once under the
// name it is read by, with every statement of it: its origin, the properties
// it gives, and the type it was stated with. A relationship stated with a type
// also holds for each of the type's ancestors (inferred), and one asked by an
// inverse name is its type's edge read from the other end (inferred too);
// untyped edges are getOutgoingEdges/getIncomingEdges'.
export interface RelationshipEdge {
  direction: 'outgoing' | 'incoming';
  relationshipType: string;
  relationshipLabel: string;
  inverseLabel: string | null;
  /** The name it reads under from its other end: a type's inverse name, or for one read by an inverse its type. */
  inverseName: string | null;
  /** True when no statement is made with this name this way round: it follows from one below it, or from its other end. */
  inferred: boolean;
  node: TraversalNodeHit;
  statements: {
    origin: StatementOrigin;
    properties: { name: string; label: string; value: string }[];
    /** The type the statement is made with. */
    statedAs: string;
    /** Read from its other end, by an inverse name. */
    backwards: boolean;
  }[];
}

/**
 * Asked by `type` — a relationship type or an inverse name — or every
 * relationship stated or inferred by a parent when left out; `inference: false`
 * gives what is stated alone. An inverse reading appears only when asked by
 * the inverse name: unasked, the edge is listed under its type, incoming.
 * With `target`, only those whose other end is that node.
 */
export async function getNodeRelationships(
  user: SessionUser | null,
  nodeId: string,
  opts?: { type?: string; direction?: EdgeDirection; limit?: number; inference?: boolean; target?: string }
): Promise<RelationshipEdge[]> {
  const inference = opts?.inference !== false;
  if (opts?.type) {
    const valid = await getExistingRelationshipNames([opts.type]);
    if (!valid.has(opts.type)) throw new Error(`unknown relationship type "${opts.type}"`);
  }

  // A missing or unreadable node returns [], never a distinguishable "forbidden" or "not found".
  const [center] = await db<{ id: string }[]>`select n.id from nodes n where n.id = ${nodeId} and ${readableNodes(user, 'n')}`;
  if (!center) return [];

  const typePred = opts?.type ? db`g.name = ${opts.type}` : db`not g.flipped`;
  const direction = opts?.direction ?? 'either';
  const dirPred =
    direction === 'outgoing'
      ? db`g.reading_source = ${nodeId}`
      : direction === 'incoming'
        ? db`g.reading_target = ${nodeId}`
        : db`(g.reading_source = ${nodeId} or g.reading_target = ${nodeId})`;
  const targetPred = opts?.target ? db`c.id = ${opts.target}` : db`true`;
  const limit = clampFirst(opts?.limit);

  // The limit counts relationships, not statements: the window ranks each
  // relationship's statements, and the first `limit` relationships are kept.
  const rows = await db<{
    edge_id: string;
    name: string;
    via: string;
    flipped: boolean;
    reading_source: string;
    counterpart_id: string;
    relationship_label: LocalizedText;
    inverse_label: LocalizedText | null;
    inverse_name: string | null;
    origin_node_id: string | null;
    origin_plugin: string | null;
  }[]>`
    with recursive ${edgeReadingsCte(inference)},
    reading as (
      select l.id as edge_id, l.origin_node_id, l.origin_plugin, r.name, r.via, r.flipped,
        case when r.flipped then l.target_id else l.source_id end as reading_source,
        case when r.flipped then l.source_id else l.target_id end as reading_target
      from edges l join edge_reading r on r.via = l.relationship_type
      where (l.source_id = ${nodeId} or l.target_id = ${nodeId}) and ${readableOrigin(user, 'l')}
    )
    select * from (
      select g.edge_id, g.name, g.via, g.flipped, g.reading_source, g.origin_node_id, g.origin_plugin,
        (case when g.reading_source = ${nodeId} then g.reading_target else g.reading_source end) as counterpart_id,
        (case when g.flipped then rt.inverse_label else rt.label end) as relationship_label,
        (case when g.flipped then rt.label else rt.inverse_label end) as inverse_label,
        (case when g.flipped then rt.slug else rt.inverse_name end) as inverse_name,
        dense_rank() over (order by g.name, g.reading_source, g.reading_target) as relationship_rank
      from reading g
      join relationship_types rt on (not g.flipped and rt.slug = g.name) or (g.flipped and rt.inverse_name = g.name)
      join nodes c on c.id = (case when g.reading_source = ${nodeId} then g.reading_target else g.reading_source end)
      where ${typePred} and ${dirPred} and ${targetPred} and ${readableNodes(user, 'c')}
    ) ranked
    where relationship_rank <= ${limit}
    order by relationship_rank, flipped, (name <> via), origin_node_id nulls first, edge_id`;

  const propsByEdgeId = await getEdgeProperties([...new Set(rows.map((r) => r.edge_id))]);
  const nodes = await hydrateContentNodes([...new Set(rows.map((r) => r.counterpart_id))]);
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const label = labelCache();

  const relationships = new Map<string, RelationshipEdge>();
  for (const r of rows) {
    const node = nodeById.get(r.counterpart_id);
    if (!node) continue;
    const outgoing = r.reading_source === nodeId;
    const key = `${r.name} ${outgoing ? 'out' : 'in'} ${r.counterpart_id}`;
    const found = relationships.get(key) ?? {
      direction: outgoing ? 'outgoing' : 'incoming',
      relationshipType: r.name,
      relationshipLabel: hasText(r.relationship_label) ? localize(r.relationship_label, r.name) : label(r.name, r.relationship_label ?? {}),
      inverseLabel: hasText(r.inverse_label) ? localize(r.inverse_label, '') : null,
      inverseName: r.inverse_name,
      inferred: true,
      node,
      statements: [],
    };
    if (!r.flipped && r.via === r.name) found.inferred = false;
    found.statements.push({ origin: originOf(r), properties: propsByEdgeId.get(r.edge_id) ?? [], statedAs: r.via, backwards: r.flipped });
    relationships.set(key, found);
  }
  return [...relationships.values()];
}

/**
 * How many relationships getNodeRelationships lists in each direction when
 * asked for what is stated alone: each once by its type and the node at its
 * other end, that node and the statement's origin readable to `user`. The
 * caller has checked that they may read the node itself.
 */
export async function countNodeRelationships(user: SessionUser | null, nodeId: string): Promise<{ outgoing: number; incoming: number }> {
  const [row] = await db<{ outgoing: number; incoming: number }[]>`
    select
      count(distinct (l.relationship_type, l.target_id)) filter (where l.source_id = ${nodeId})::int as outgoing,
      count(distinct (l.relationship_type, l.source_id)) filter (where l.target_id = ${nodeId})::int as incoming
    from edges l
    join relationship_types rt on rt.slug = l.relationship_type
    join nodes c on c.id = (case when l.source_id = ${nodeId} then l.target_id else l.source_id end)
    where (l.source_id = ${nodeId} or l.target_id = ${nodeId}) and ${readableOrigin(user, 'l')} and ${readableNodes(user, 'c')}`;
  return { outgoing: row?.outgoing ?? 0, incoming: row?.incoming ?? 0 };
}

// The relationships in a node page's header: edges with a readable counterpart,
// grouped by type and direction, labelled from the node's side. Untyped edges
// count incoming only; `membership` edges are the node's body, so they count
// only incoming from a collection.

/** How many counterparts a group lists. */
const RELATIONSHIP_GROUP_SIZE = 10;

export async function relationshipGroups(
  user: SessionUser | null,
  nodeId: string,
  opts: { membership?: string; size?: number } = {}
): Promise<RelationshipGroupView[]> {
  const membership = opts.membership ?? null;
  const size = Math.min(Math.max(opts.size ?? RELATIONSHIP_GROUP_SIZE, 1), 50);
  // A relationship stated with a type is listed under each of its ancestors
  // too, inferred; a counterpart stated under a type is not inferred there.
  const rows = await db<{
    relationship_type: string | null;
    direction: 'outgoing' | 'incoming';
    id: string;
    body: BodyKind | null;
    slug: string;
    space_slug: string | null;
    title: string;
    inferred: boolean;
    total: number;
  }[]>`
    with recursive ${edgeReadingsCte(true)}
    select relationship_type, direction, id, body, slug, space_slug, title, inferred, total from (
      select e.*,
        count(*) over (partition by e.relationship_type, e.direction)::int as total,
        row_number() over (partition by e.relationship_type, e.direction order by lower(e.title), e.id) as rank
      from (
        -- A relationship stated more than once is one counterpart.
        select x.relationship_type, x.direction, x.id, x.body, x.slug, x.space_slug, x.title, bool_and(x.inferred) as inferred
        from (
          select u.name as relationship_type,
            case when l.source_id = ${nodeId} then 'outgoing' else 'incoming' end as direction,
            c.id, c.body, c.slug, ${db.unsafe(spaceSlugColumn())}, c.title,
            (u.name is distinct from l.relationship_type) as inferred
          from edges l
          left join type_up u on u.via = l.relationship_type
          join nodes c on c.id = (case when l.source_id = ${nodeId} then l.target_id else l.source_id end)
          ${db.unsafe(spaceJoin('c'))}
          where (l.source_id = ${nodeId} or l.target_id = ${nodeId})
            and ${readableNodes(user, 'c')} and ${readableOrigin(user, 'l')}
            and (l.relationship_type is not null or l.target_id = ${nodeId})
            and (${membership}::text is null or l.relationship_type is distinct from ${membership}
              or (l.target_id = ${nodeId} and c.body = 'collection'))
        ) x
        group by x.relationship_type, x.direction, x.id, x.body, x.slug, x.space_slug, x.title
      ) e
    ) ranked
    where rank <= ${size}
    order by relationship_type nulls last, direction desc, rank`;
  if (rows.length === 0) return [];

  const types = [...new Set(rows.map((r) => r.relationship_type).filter((t): t is string => t !== null))];
  const labels = types.length
    ? await db<{ slug: string; label: LocalizedText; inverse_label: LocalizedText | null }[]>`
        select slug, label, inverse_label from relationship_types where slug in ${db(types)}`
    : [];
  const label = labelCache();
  const bySlug = new Map(labels.map((t) => [t.slug, t]));
  const groupLabel = (type: string | null, direction: 'outgoing' | 'incoming'): string => {
    if (type === null) return m.node_referenced_by();
    const row = bySlug.get(type);
    const name = row ? label(type, row.label) : type;
    if (direction === 'outgoing') return name;
    return row && hasText(row.inverse_label) ? localize(row.inverse_label, name) : m.node_relationship_incoming({ label: name });
  };

  const groups = new Map<string, RelationshipGroupView>();
  for (const r of rows) {
    const key = `${r.relationship_type ?? ''}:${r.direction}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, relationshipType: r.relationship_type, direction: r.direction, label: groupLabel(r.relationship_type, r.direction), total: r.total, nodes: [] };
      groups.set(key, group);
    }
    group.nodes.push({ id: r.id, body: r.body, title: r.title, href: nodePath(r.space_slug, r.slug), ...(r.inferred ? { inferred: true } : {}) });
  }
  // Typed groups by their words, the untyped edges last.
  return [...groups.values()].sort((a, b) => (a.relationshipType === null ? 1 : 0) - (b.relationshipType === null ? 1 : 0) || a.label.localeCompare(b.label));
}
