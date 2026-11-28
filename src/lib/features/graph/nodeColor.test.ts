// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, it, expect } from 'vitest';
import { buildColorScheme, VIZ_COLORS, DOCUMENT_COLOR, OTHER_COLOR, PAGE_COLOR } from './nodeColor';
import type { GraphNode } from './types';

const labels = {
  page: 'Seite',
  document: 'Dokument',
  collection: 'Sammlung',
  none: 'Knoten',
  noClass: 'Keine Klasse',
  other: 'Andere',
  classLabel: (id: string) => ({ c1: 'Artikel', c2: 'Bericht', c3: 'Zettel' })[id] ?? null,
  classKey: (id: string) => ({ c1: 'article', c2: 'report', c3: 'slip' })[id] ?? null,
  spaceLabel: (id: string) => ({ ns1: 'Default', ns2: 'Team' })[id] ?? null,
};
const node = (id: string, over: Partial<GraphNode> = {}): GraphNode => ({ id, title: id, body: 'page', classIds: ['c1'], spaceId: 'ns1', ...over });

describe('buildColorScheme', () => {
  it('colors by type with the fixed page/document colors and a two-entry legend', () => {
    const scheme = buildColorScheme('type', [node('a'), node('d', { body: 'document' })], labels);
    expect(scheme.colorOf(node('a'))).toBe(PAGE_COLOR);
    expect(scheme.colorOf(node('d', { body: 'document' }))).toBe(DOCUMENT_COLOR);
    expect(scheme.legend([]).map((e) => [e.label, e.shape])).toEqual([['Seite', 'circle'], ['Dokument', 'square']]);
  });

  it('draws a collection in the neutral colour on a shape of its own, listed while one is on screen', () => {
    const collection = node('k', { body: 'collection' });
    const scheme = buildColorScheme('type', [node('a'), collection], labels);
    expect(scheme.colorOf(collection)).toBe(OTHER_COLOR);
    expect(scheme.legend([collection]).map((e) => [e.label, e.shape])).toEqual([['Seite', 'circle'], ['Dokument', 'square'], ['Sammlung', 'diamond']]);
  });

  it('draws a node without a body in the neutral colour, a circle, listed while one is on screen', () => {
    const bare = node('n', { body: null });
    const scheme = buildColorScheme('type', [node('a'), bare], labels);
    expect(scheme.colorOf(bare)).toBe(OTHER_COLOR);
    expect(scheme.legend([bare]).map((e) => [e.label, e.shape])).toEqual([['Seite', 'circle'], ['Dokument', 'square'], ['Knoten', 'circle']]);
  });

  it('assigns class colors by slug and lists only present classes in the legend, by label', () => {
    const all = [node('a', { classIds: ['c3'] }), node('b', { classIds: ['c1'] }), node('c', { classIds: ['c2'] })];
    const scheme = buildColorScheme('class', all, labels);
    expect(scheme.colorOf(node('b', { classIds: ['c1'] }))).toBe(VIZ_COLORS[0]); // article
    expect(scheme.colorOf(node('c', { classIds: ['c2'] }))).toBe(VIZ_COLORS[1]); // report
    expect(scheme.colorOf(node('a', { classIds: ['c3'] }))).toBe(VIZ_COLORS[2]); // slip
    const legend = scheme.legend([all[0], all[1]]);
    expect(legend.map((e) => e.label)).toEqual(['Artikel', 'Zettel']);
    expect(legend[1].color).toBe(VIZ_COLORS[2]); // its own slot, not its rank among the visible
  });

  it('keeps every class on its colour when the labels change with the locale', () => {
    const all = [node('a', { classIds: ['c1'] }), node('b', { classIds: ['c2'] }), node('c', { classIds: ['c3'] })];
    const german = buildColorScheme('class', all, labels);
    // These labels sort in a different order.
    const english = buildColorScheme('class', all, { ...labels, classLabel: (id: string) => ({ c1: 'Zebra article', c2: 'A report', c3: 'Memo' })[id] ?? null });
    expect(all.map((n) => english.colorOf(n))).toEqual(all.map((n) => german.colorOf(n)));
    expect(english.legend(all).map((e) => e.label)).toEqual(['A report', 'Memo', 'Zebra article']);
  });

  it('gives a node with several classes the colour and the legend entry of that combination, its classes in any order', () => {
    const all = [node('a', { classIds: ['c1'] }), node('b', { classIds: ['c2', 'c1'] }), node('c', { classIds: ['c1', 'c2'] })];
    const scheme = buildColorScheme('class', all, labels);
    expect(scheme.colorOf(all[1])).toBe(scheme.colorOf(all[2]));
    expect(scheme.colorOf(all[1])).not.toBe(scheme.colorOf(all[0]));
    expect(scheme.legend(all).map((e) => e.label)).toEqual(['Artikel', 'Artikel + Bericht']);
  });

  it('folds categories beyond the palette into "other"', () => {
    const many = Array.from({ length: 10 }, (_, i) => node(`n${i}`, { spaceId: `ns${i}` }));
    const scheme = buildColorScheme('space', many, labels);
    const colors = many.map((n) => scheme.colorOf(n));
    expect(colors.filter((c) => c === OTHER_COLOR)).toHaveLength(2);
    const legend = scheme.legend(many);
    expect(legend).toHaveLength(VIZ_COLORS.length + 1);
    expect(legend.at(-1)).toMatchObject({ label: 'Andere', color: OTHER_COLOR });
  });

  it('names a node without a class "no class", in the neutral colour, and one without a space "other"', () => {
    const scheme = buildColorScheme('class', [node('a', { classIds: [] }), node('b', { classIds: undefined })], labels);
    expect(scheme.colorOf(node('a', { classIds: [] }))).toBe(OTHER_COLOR);
    expect(scheme.legend([node('a', { classIds: [] }), node('b', { classIds: undefined })]).map((e) => e.label)).toEqual(['Keine Klasse']);
    const bySpace = buildColorScheme('space', [node('c', { spaceId: null })], labels);
    expect(bySpace.legend([node('c', { spaceId: null })]).map((e) => e.label)).toEqual(['Andere']);
  });
});
