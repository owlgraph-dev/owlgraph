// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The `edges` table (source -> target, optionally typed) holds relationships,
// each with its origin (docs/adr/0024-a-statement-records-its-origin.md). What
// a page's content states, its body's, is regenerated on every save, so the
// graph never drifts from the content; a relationship stated directly stays.
// Viewer scoping is readableNodes and readableOrigin throughout, and a
// relationship stated more than once is drawn once.
import { db, type TxSql } from '#lib/platform/db.server.ts';
import { labelCache, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
import { timed } from '#lib/platform/logger.server.ts';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { readableNodes, readableOrigin, spaceJoin, spaceSlugColumn } from '#lib/features/nodes/server.ts';
import { applyEdgeProperties, getEdgeProperties } from './edges.server';
import { blockEdges, isUnknownType, type BlockEdge, type JsonNode } from '#lib/features/content/index.ts';
import type { BodyKind } from '#lib/features/nodes/index.ts';
import { domainRangeClasses, nodeClassIdsColumn } from '#lib/features/semantic/server.ts';

// A block's declared link, or an inline pageLink/docLink mark (always untyped).
export type EdgeDraft = BlockEdge;

export function collectEdges(node: JsonNode | null | undefined, out: EdgeDraft[]) {
  // A block this build cannot read declares no edge until its kind is back (docs/architecture/blocks/anatomy.md, "Unknown blocks").
  if (!node || isUnknownType(node)) return;
  out.push(...blockEdges(node));
  for (const mark of node.marks ?? []) {
    if (mark.type === 'pageLink' && mark.attrs?.targetPageId) out.push({ targetId: String(mark.attrs.targetPageId), relationshipType: null, properties: [] });
    if (mark.type === 'docLink' && mark.attrs?.targetDocId) out.push({ targetId: String(mark.attrs.targetDocId), relationshipType: null, properties: [] });
  }
  for (const child of node.content ?? []) collectEdges(child, out);
}

// Keyed by (target, type): a surviving pair keeps its `edges.id`, and a changed
// type is a delete plus an insert that drops the old properties. Self-links and
// missing targets are skipped; a type that no longer exists becomes untyped
// rather than failing the save. Timed under a label, never SQL text or
// parameters (docs/architecture/logging.md, "Performance and limits").
export function syncEdges(...args: Parameters<typeof syncEdgesImpl>): ReturnType<typeof syncEdgesImpl> {
  return timed('graph.sync_edges', () => syncEdgesImpl(...args)) as ReturnType<typeof syncEdgesImpl>;
}

async function syncEdgesImpl(sql: TxSql, sourceId: string, doc: JsonNode) {
  const drafts: EdgeDraft[] = [];
  collectEdges(doc, drafts);
  const raw = drafts.filter((d) => d.targetId !== sourceId);

  // What the page's body stated before: every edge of its origin.
  if (raw.length === 0) {
    await sql`delete from edges where origin_node_id = ${sourceId}`;
    return;
  }

  const targetIds = [...new Set(raw.map((d) => d.targetId))];
  const typeSlugs = [...new Set(raw.map((d) => d.relationshipType).filter((t): t is string => t != null))];
  const [existingTargets, existingTypes] = await Promise.all([
    sql<{ id: string }[]>`select id from nodes where id in ${sql(targetIds)}`,
    typeSlugs.length ? sql<{ slug: string }[]>`select slug from relationship_types where slug in ${sql(typeSlugs)}` : Promise.resolve([] as { slug: string }[]),
  ]);
  const validTargets = new Set(existingTargets.map((r) => r.id));
  const validTypes = new Set(existingTypes.map((r) => r.slug));

  const coerced = raw
    .filter((d) => validTargets.has(d.targetId))
    .map((d) => (d.relationshipType && !validTypes.has(d.relationshipType) ? { targetId: d.targetId, relationshipType: null, properties: [] } : d));

  // After coercion, which can collapse two keys onto one untyped pair; the
  // first in document order wins.
  const desiredByKey = new Map<string, EdgeDraft>();
  for (const d of coerced) {
    const key = `${d.targetId} ${d.relationshipType ?? ''}`;
    if (!desiredByKey.has(key)) desiredByKey.set(key, d);
  }

  if (desiredByKey.size === 0) {
    await sql`delete from edges where origin_node_id = ${sourceId}`;
    return;
  }

  const existing = await sql<{ id: string; target_id: string; relationship_type: string | null }[]>`
    select id, target_id, relationship_type from edges where origin_node_id = ${sourceId}`;
  const existingByKey = new Map(existing.map((r) => [`${r.target_id} ${r.relationship_type ?? ''}`, r]));

  const toDelete = existing.filter((r) => !desiredByKey.has(`${r.target_id} ${r.relationship_type ?? ''}`));
  if (toDelete.length) {
    await sql`delete from edges where id in ${sql(toDelete.map((r) => r.id))}`;
  }

  for (const [key, d] of desiredByKey) {
    const match = existingByKey.get(key);
    if (match) {
      await applyEdgeProperties(sql, match.id, d.properties);
      continue;
    }
    const [row] = await sql<{ id: string }[]>`
      insert into edges (source_id, target_id, relationship_type, origin_node_id)
      values (${sourceId}, ${d.targetId}, ${d.relationshipType}, ${sourceId})
      on conflict (source_id, target_id, coalesce(relationship_type, ''), coalesce(origin_node_id, '00000000-0000-0000-0000-000000000000'::uuid)) do nothing
      returning id`;
    if (row) await applyEdgeProperties(sql, row.id, d.properties);
  }
}

// Pages this page links to, one row per page (several edges can share a pair),
// only those the viewer may read: a readable page can link to one they may not,
// and its title is not theirs to learn.
export async function getOutgoingEdges(id: string, user: SessionUser | null = null) {
  return db`
    select distinct p.id, n.slug, n.title, 'links_to' as relation
    from edges l
    join pages p on p.id = l.target_id
    join nodes n on n.id = p.id
    where l.source_id = ${id} and ${readableNodes(user, 'n')} and ${readableOrigin(user, 'l')}
    order by n.title`;
}

// Readable pages linking to this page or document. Sources are always pages:
// documents have no content to link from.
export async function getIncomingEdges(nodeId: string, user: SessionUser | null = null) {
  return db`
    select distinct p.id, n.slug, ${db.unsafe(spaceSlugColumn())}, n.title, 'links_to' as relation
    from edges l
    join pages p on p.id = l.source_id
    join nodes n on n.id = p.id ${db.unsafe(spaceJoin('n'))}
    where l.target_id = ${nodeId} and ${readableNodes(user, 'n')} and ${readableOrigin(user, 'l')}
    order by n.title`;
}

/** Statements of one relationship, one per origin, drawn as one edge: the first statement's id, every statement's properties once. */
function collapseEdges<T extends { edge_id: string; relationship_type: string | null }>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  propsByEdgeId: Map<string, { name: string; label: string; value: string }[]>
): { row: T; properties: { name: string; label: string; value: string }[] }[] {
  const groups = new Map<string, { row: T; properties: { name: string; label: string; value: string }[] }>();
  for (const r of rows) {
    const key = keyOf(r);
    const group = groups.get(key) ?? { row: r, properties: [] };
    for (const p of propsByEdgeId.get(r.edge_id) ?? []) {
      if (!group.properties.some((q) => q.name === p.name && q.value === p.value)) group.properties.push(p);
    }
    groups.set(key, group);
  }
  return [...groups.values()];
}

// A node's classes as the graph colours and filters by them: those it states
// and those it has by a domain or a range for the viewer
// (docs/features/006-semantic-layer.md, criteria 21 and 25). The class filter
// reaches the classes above them itself.
async function withDomainRangeClassIds<T extends { id: string; classIds: string[] }>(nodes: T[], user: SessionUser | null): Promise<T[]> {
  const byDomainRange = await domainRangeClasses(user, nodes.map((n) => n.id));
  return nodes.map((n) => {
    const inferred = byDomainRange.get(n.id);
    return inferred ? { ...n, classIds: [...new Set([...n.classIds, ...inferred.keys()])].sort() } : n;
  });
}

// Only the nodes the viewer may read, and the edges between them.
export async function getGraph(user: SessionUser | null = null) {
  const nodeRows = await db<{ id: string; body: BodyKind | null; slug: string; space_slug: string | null; title: string; class_ids: string[]; space_id: string }[]>`
    select n.id, n.body, n.slug, ${db.unsafe(spaceSlugColumn())}, n.title, ${db.unsafe(nodeClassIdsColumn())}, n.space_id
    from nodes n ${db.unsafe(spaceJoin('n'))}
    where ${readableNodes(user, 'n')}
    order by n.title`;

  const edgeRows = await db<{ edge_id: string; source: string; target: string; relationship_type: string | null; relationship_label: LocalizedText | null }[]>`
    select l.id as edge_id, l.source_id as source, l.target_id as target, l.relationship_type, rt.label as relationship_label
    from edges l
    join nodes s on s.id = l.source_id
    join nodes t on t.id = l.target_id
    left join relationship_types rt on rt.slug = l.relationship_type
    where ${readableNodes(user, 's')} and ${readableNodes(user, 't')} and ${readableOrigin(user, 'l')}
    order by l.origin_node_id nulls first, l.id`;

  const propsByEdgeId = await getEdgeProperties(edgeRows.map((e) => e.edge_id));
  const label = labelCache();

  return {
    nodes: await withDomainRangeClassIds(
      nodeRows.map((n) => ({ id: n.id, body: n.body, slug: n.slug, spaceSlug: n.space_slug, title: n.title, classIds: n.class_ids, spaceId: n.space_id })),
      user
    ),
    edges: collapseEdges(edgeRows, (e) => `${e.source} ${e.target} ${e.relationship_type ?? ''}`, propsByEdgeId).map(({ row: e, properties }) => ({
      source: e.source,
      target: e.target,
      edgeId: e.edge_id,
      ...(e.relationship_type
        ? {
            relationshipType: e.relationship_type,
            relationshipLabel: label(e.relationship_type, e.relationship_label),
            ...(properties.length ? { properties } : {}),
          }
        : {}),
    })),
  };
}

// A page's depth-1 neighbourhood, viewer-scoped, for the local graph.
export async function getLocalGraph(pageId: string, user: SessionUser | null = null) {
  const [center] = await db<{ id: string; body: BodyKind | null; slug: string; space_slug: string | null; title: string; class_ids: string[]; space_id: string }[]>`
    select n.id, n.body, n.slug, ${db.unsafe(spaceSlugColumn())}, n.title, ${db.unsafe(nodeClassIdsColumn())}, n.space_id
    from nodes n ${db.unsafe(spaceJoin('n'))} where n.id = ${pageId}`;
  if (!center) return { nodes: [], edges: [], focusId: pageId };

  // One row per incident relationship, not per neighbour: an untyped and a
  // typed edge to the same neighbour both render, one relationship stated
  // twice once. Nodes are deduped below.
  const rows = await db<{
    edge_id: string;
    source_id: string;
    neighbor_id: string;
    body: BodyKind | null;
    slug: string;
    space_slug: string | null;
    title: string;
    class_ids: string[];
    space_id: string;
    relationship_type: string | null;
    relationship_label: LocalizedText | null;
  }[]>`
    select l.id as edge_id, l.source_id, n.id as neighbor_id, n.body, n.slug, ${db.unsafe(spaceSlugColumn())}, n.title, ${db.unsafe(nodeClassIdsColumn())}, n.space_id,
           l.relationship_type, rt.label as relationship_label
    from edges l
    join nodes n on n.id = (case when l.source_id = ${pageId} then l.target_id else l.source_id end) ${db.unsafe(spaceJoin('n'))}
    left join relationship_types rt on rt.slug = l.relationship_type
    where (l.source_id = ${pageId} or l.target_id = ${pageId})
      and n.id <> ${pageId}
      and ${readableNodes(user, 'n')} and ${readableOrigin(user, 'l')}
    order by l.origin_node_id nulls first, l.id`;

  const propsByEdgeId = await getEdgeProperties(rows.map((r) => r.edge_id));
  const label = labelCache();

  const neighborNodes = new Map<string, { id: string; body: BodyKind | null; slug: string; spaceSlug: string | null; title: string; classIds: string[]; spaceId: string }>();
  for (const r of rows) {
    if (neighborNodes.has(r.neighbor_id)) continue;
    neighborNodes.set(r.neighbor_id, { id: r.neighbor_id, body: r.body, slug: r.slug, spaceSlug: r.space_slug, title: r.title, classIds: r.class_ids, spaceId: r.space_id });
  }

  const nodes = await withDomainRangeClassIds(
    [
      { id: center.id, body: center.body, slug: center.slug, spaceSlug: center.space_slug, title: center.title, classIds: center.class_ids, spaceId: center.space_id },
      ...neighborNodes.values(),
    ],
    user
  );
  // Every edge points centre -> neighbour, incoming ones too: the local graph shows no direction.
  const edges = collapseEdges(rows, (r) => `${r.source_id} ${r.neighbor_id} ${r.relationship_type ?? ''}`, propsByEdgeId).map(({ row: r, properties }) => ({
    source: center.id,
    target: r.neighbor_id,
    edgeId: r.edge_id,
    ...(r.relationship_type
      ? {
          relationshipType: r.relationship_type,
          relationshipLabel: label(r.relationship_type, r.relationship_label),
          ...(properties.length ? { properties } : {}),
        }
      : {}),
  }));
  return { nodes, edges, focusId: center.id };
}

// Target id -> current path (no leading "/") for the pages and documents this
// page links to that `viewer` may read, so a rendered link survives a rename.
// A target the viewer may not read is left out, as one that is gone is: its
// link then carries no address (docs/architecture/routing.md, "The ID-vs-slug invariant").
export async function linkSlugMap(id: string, viewer: SessionUser | null): Promise<Record<string, string>> {
  const rows = await db<{ id: string; path: string }[]>`
    select distinct n.id, case when ns.slug is not null then ns.slug || '/' || n.slug else n.slug end as path
    from edges l join nodes n on n.id = l.target_id ${db.unsafe(spaceJoin('n'))}
    where l.source_id = ${id} and ${readableNodes(viewer, 'n')} and ${readableOrigin(viewer, 'l')}`;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.id] = r.path;
  return map;
}
