// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, it, expect } from 'vitest';
import { activeFilterCount, applyGraphFilter, EMPTY_FILTER, expandClassIds, isFilterEmpty, relationshipTypeItems, type GraphFilter } from './graphFilter';
import type { GraphNode, GraphEdge } from './types';
import type { NodeClassOption } from '#lib/features/semantic/index.ts';

const cls = (id: string, parentId: string | null, depth: number): NodeClassOption => ({ id, slug: id, label: id, description: '', parentId, depth });
// topic → article → news; report
const classes = [cls('topic', null, 0), cls('article', 'topic', 1), cls('news', 'article', 2), cls('report', null, 0)];

const node = (id: string, over: Partial<GraphNode> = {}): GraphNode => ({ id, title: id, body: 'page', classIds: ['topic'], spaceId: 'ns1', ...over });
const edge = (source: string, target: string, relationshipType?: string): GraphEdge => ({
  source, target, edgeId: `${source}-${target}`,
  ...(relationshipType ? { relationshipType, relationshipLabel: relationshipType.toUpperCase() } : {}),
});

const nodes = [
  node('a'),
  node('b', { classIds: ['article'] }),
  node('c', { classIds: ['news'], spaceId: 'ns2' }),
  node('d', { body: 'document', classIds: ['report'] }),
  node('lonely'),
];
const edges = [edge('a', 'b'), edge('b', 'c', 'mentions'), edge('a', 'd', 'attaches')];

const filter = (over: Partial<GraphFilter>): GraphFilter => ({ ...EMPTY_FILTER, ...over });
const ids = (g: { nodes: GraphNode[] }) => g.nodes.map((n) => n.id);

describe('applyGraphFilter', () => {
  it('is a no-op for the empty filter', () => {
    const out = applyGraphFilter(nodes, edges, EMPTY_FILTER, classes);
    expect(ids(out)).toEqual(['a', 'b', 'c', 'd', 'lonely']);
    expect(out.edges).toHaveLength(3);
    expect(isFilterEmpty(EMPTY_FILTER)).toBe(true);
  });

  it('filters by kind of body and drops edges that lose an endpoint; a node without a body passes no kind', () => {
    const out = applyGraphFilter(nodes, edges, filter({ bodies: new Set(['document']) }), classes);
    expect(ids(out)).toEqual(['d']);
    expect(out.edges).toEqual([]);
    const every = applyGraphFilter([...nodes, node('bare', { body: null })], edges, filter({ bodies: new Set(['page', 'document', 'collection']) }), classes);
    expect(ids(every)).not.toContain('bare');
  });

  it('treats a class filter as is-a: the class and every subclass', () => {
    const out = applyGraphFilter(nodes, edges, filter({ classIds: new Set(['article']) }), classes);
    expect(ids(out)).toEqual(['b', 'c']);
    expect(out.edges.map((e) => e.edgeId)).toEqual(['b-c']);
    expect(expandClassIds(new Set(['topic']), classes)).toEqual(new Set(['topic', 'article', 'news']));
  });

  it('admits a node with several classes when any one of them passes', () => {
    const several = [node('both', { classIds: ['report', 'news'] }), node('neither', { classIds: ['report'] })];
    expect(ids(applyGraphFilter(several, [], filter({ classIds: new Set(['article']) }), classes))).toEqual(['both']);
  });

  it('filters by space', () => {
    const out = applyGraphFilter(nodes, edges, filter({ spaceIds: new Set(['ns2']) }), classes);
    expect(ids(out)).toEqual(['c']);
  });

  it('keeps only edges of the picked relationship types; untyped edges never match', () => {
    const out = applyGraphFilter(nodes, edges, filter({ relationshipTypes: new Set(['mentions']) }), classes);
    expect(ids(out)).toEqual(['a', 'b', 'c', 'd', 'lonely']);
    expect(out.edges.map((e) => e.edgeId)).toEqual(['b-c']);
  });

  it('hides unconnected nodes after the edge filter has been applied', () => {
    const out = applyGraphFilter(nodes, edges, filter({ relationshipTypes: new Set(['mentions']), hideUnconnected: true }), classes);
    expect(ids(out)).toEqual(['b', 'c']);
    const plain = applyGraphFilter(nodes, edges, filter({ hideUnconnected: true }), classes);
    expect(ids(plain)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('combines dimensions with AND', () => {
    const out = applyGraphFilter(nodes, edges, filter({ classIds: new Set(['topic']), spaceIds: new Set(['ns1']), bodies: new Set(['page']) }), classes);
    expect(ids(out)).toEqual(['a', 'b', 'lonely']);
  });

  it('admits under a relationship type the edges of every type below it', () => {
    // related → mentions; attaches stands alone.
    const types = [
      { slug: 'related', label: 'Related', parent: null },
      { slug: 'mentions', label: 'Mentions', parent: 'related' },
      { slug: 'attaches', label: 'Attaches', parent: null },
    ];
    const byRelated = applyGraphFilter(nodes, edges, filter({ relationshipTypes: new Set(['related']) }), classes, types);
    expect(byRelated.edges.map((e) => e.edgeId)).toEqual(['b-c']);
    const byMentions = applyGraphFilter(nodes, edges, filter({ relationshipTypes: new Set(['mentions']) }), classes, types);
    expect(byMentions.edges.map((e) => e.edgeId)).toEqual(['b-c']);
    // Without the types' parents, a type admits its own edges alone.
    expect(applyGraphFilter(nodes, edges, filter({ relationshipTypes: new Set(['related']) }), classes).edges).toEqual([]);
  });
});

describe('relationshipTypeItems', () => {
  it('lists each present type once, labelled, sorted', () => {
    expect(relationshipTypeItems([...edges, edge('c', 'a', 'mentions')])).toEqual([
      { value: 'attaches', label: 'ATTACHES' },
      { value: 'mentions', label: 'MENTIONS' },
    ]);
  });

  it('lists every type above a present one too, labelled by the catalogue', () => {
    const types = [
      { slug: 'topical', label: 'Topical', parent: null },
      { slug: 'related', label: 'Related', parent: 'topical' },
      { slug: 'mentions', label: 'Mentions', parent: 'related' },
    ];
    expect(relationshipTypeItems(edges, types)).toEqual([
      { value: 'attaches', label: 'ATTACHES' },
      { value: 'mentions', label: 'MENTIONS' },
      { value: 'related', label: 'Related' },
      { value: 'topical', label: 'Topical' },
    ]);
  });
});

describe('activeFilterCount', () => {
  it('counts every chosen value and the hide-unconnected switch', () => {
    expect(activeFilterCount(EMPTY_FILTER)).toBe(0);
    expect(activeFilterCount({ ...EMPTY_FILTER, bodies: new Set(['document']) })).toBe(1);
    expect(
      activeFilterCount({ bodies: new Set(['page']), classIds: new Set(['a', 'b']), spaceIds: new Set(['n']), relationshipTypes: new Set(['cites']), hideUnconnected: true })
    ).toBe(6);
  });
});
