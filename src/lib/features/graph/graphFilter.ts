// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Client-side narrowing of an already viewer-scoped graph, in the query model's
// vocabulary: a class admits its subclasses, as IS_A, and a relationship type
// the types below it (docs/features/006-semantic-layer.md, criteria 18 and 19).
// An empty set constrains nothing.
import { bodyOf, type GraphNode, type GraphEdge } from './types';
import { subtreeOf, withTermsBelow, type NodeClassOption } from '#lib/features/semantic/index.ts';
import type { BodyKind } from '#lib/features/nodes/index.ts';

export interface GraphFilter {
  // A node without a body passes no kind filter.
  bodies: Set<BodyKind>;
  classIds: Set<string>;
  spaceIds: Set<string>;
  relationshipTypes: Set<string>; // slugs
  hideUnconnected: boolean;
}

export const EMPTY_FILTER: GraphFilter = {
  bodies: new Set(),
  classIds: new Set(),
  spaceIds: new Set(),
  relationshipTypes: new Set(),
  hideUnconnected: false,
};

export function isFilterEmpty(f: GraphFilter): boolean {
  return f.bodies.size === 0 && f.classIds.size === 0 && f.spaceIds.size === 0 && f.relationshipTypes.size === 0 && !f.hideUnconnected;
}

/** Every chosen value counts, and the hide-unconnected switch: the phone sheet's "Filter · N". */
export function activeFilterCount(f: GraphFilter): number {
  return f.bodies.size + f.classIds.size + f.spaceIds.size + f.relationshipTypes.size + (f.hideUnconnected ? 1 : 0);
}

// Every picked class plus its subtree, over the parent links the server's recursive CTE follows.
export function expandClassIds(classIds: ReadonlySet<string>, classOptions: readonly NodeClassOption[]): Set<string> {
  const rows = classOptions.map((c) => ({ id: c.id, parent_id: c.parentId }));
  const out = new Set<string>();
  for (const id of classIds) for (const d of subtreeOf(rows, id)) out.add(d);
  return out;
}

/** A relationship type as the filter knows it: its label and the type above it. */
export interface GraphRelationshipType {
  slug: string;
  label: string;
  parent: string | null;
}

export interface FilteredGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export function applyGraphFilter(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  filter: GraphFilter,
  classOptions: readonly NodeClassOption[],
  relationshipTypeOptions: readonly GraphRelationshipType[] = []
): FilteredGraph {
  if (isFilterEmpty(filter)) return { nodes: [...nodes], edges: [...edges] };

  const admittedClasses = filter.classIds.size ? expandClassIds(filter.classIds, classOptions) : null;
  const admittedTypes = withTermsBelow(
    relationshipTypeOptions.map((t) => ({ name: t.slug, parent: t.parent })),
    filter.relationshipTypes
  );
  const passes = (n: GraphNode): boolean => {
    if (filter.bodies.size) {
      const body = bodyOf(n);
      if (!body || !filter.bodies.has(body)) return false;
    }
    if (admittedClasses && !(n.classIds ?? []).some((id) => admittedClasses.has(id))) return false;
    if (filter.spaceIds.size && !(n.spaceId && filter.spaceIds.has(n.spaceId))) return false;
    return true;
  };

  const visibleIds = new Set(nodes.filter(passes).map((n) => n.id));
  // An edge needs both ends, as on the server; an untyped one never matches a relationship filter.
  const visibleEdges = edges.filter(
    (e) =>
      visibleIds.has(e.source) &&
      visibleIds.has(e.target) &&
      (filter.relationshipTypes.size === 0 || (e.relationshipType != null && admittedTypes.has(e.relationshipType)))
  );

  if (filter.hideUnconnected) {
    const connected = new Set<string>();
    for (const e of visibleEdges) {
      if (e.source === e.target) continue;
      connected.add(e.source);
      connected.add(e.target);
    }
    for (const id of visibleIds) if (!connected.has(id)) visibleIds.delete(id);
  }

  return { nodes: nodes.filter((n) => visibleIds.has(n.id)), edges: visibleEdges };
}

// The types on the edges this viewer was given, and every type above them, for
// the filter's picker: picking a parent shows the edges of the types below it.
export function relationshipTypeItems(
  edges: readonly GraphEdge[],
  relationshipTypeOptions: readonly GraphRelationshipType[] = []
): { value: string; label: string }[] {
  const known = new Map(relationshipTypeOptions.map((t) => [t.slug, t]));
  const byType = new Map<string, string>();
  for (const e of edges) {
    let slug: string | null = e.relationshipType ?? null;
    if (slug && !byType.has(slug)) byType.set(slug, e.relationshipLabel ?? slug);
    while (slug) {
      const parent: string | null = known.get(slug)?.parent ?? null;
      if (parent && !byType.has(parent)) byType.set(parent, known.get(parent)?.label ?? parent);
      slug = parent && parent !== slug ? parent : null;
    }
  }
  return [...byType].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}
