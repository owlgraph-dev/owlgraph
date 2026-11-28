// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, expect, it } from 'vitest';
import type { NodeSearchResult } from '#lib/features/search/index.ts';
import { appendPage, createRowBodies, pickerSpace, scopeBodies } from './nodePicker';
import { BODY_KINDS, type BodyKind } from '#lib/features/nodes/index.ts';

const ALL: BodyKind[] = [...BODY_KINDS];
const base = { query: 'Roadmap', scope: 'all' as const, bodies: ALL, create: ['page', 'collection', 'document'] as BodyKind[], exact: [] as BodyKind[], canCreate: true };

describe('createRowBodies — the create-row decision table', () => {
  it('offers nothing before a term is typed', () => {
    expect(createRowBodies({ ...base, query: '' })).toEqual([]);
    expect(createRowBodies({ ...base, query: '   ' })).toEqual([]);
  });

  it('under "All", one row per creatable type, in the create order', () => {
    expect(createRowBodies(base)).toEqual(['page', 'collection', 'document']);
  });

  it('under a type\'s chip, that type only — and nothing when it is not creatable', () => {
    expect(createRowBodies({ ...base, scope: 'collection' })).toEqual(['collection']);
    expect(createRowBodies({ ...base, scope: 'document', create: ['page'] })).toEqual([]);
  });

  it('never for a type the picker does not offer', () => {
    expect(createRowBodies({ ...base, bodies: ['collection'] })).toEqual(['collection']);
  });

  it('no row for a type that has a node titled exactly as typed', () => {
    expect(createRowBodies({ ...base, exact: ['page'] })).toEqual(['collection', 'document']);
    expect(createRowBodies({ ...base, scope: 'page', exact: ['page'] })).toEqual([]);
  });

  it('nothing for a viewer who may not make nodes, or a picker that makes none', () => {
    expect(createRowBodies({ ...base, canCreate: false })).toEqual([]);
    expect(createRowBodies({ ...base, create: null })).toEqual([]);
  });

  it('a type named twice is offered once', () => {
    expect(createRowBodies({ ...base, create: ['page', 'page'] })).toEqual(['page']);
  });
});

describe('scopeBodies', () => {
  it('asks for every type under "All", one under its chip', () => {
    expect(scopeBodies('all', ALL)).toEqual(ALL);
    expect(scopeBodies('document', ALL)).toEqual(['document']);
    expect(scopeBodies('document', ['page'])).toEqual([]);
  });
});

describe('pickerSpace', () => {
  const spaces = [
    { id: 'n1', name: 'Default', slug: 'default', isDefault: true },
    { id: 'n2', name: 'Research', slug: 'research', isDefault: false },
  ];
  it('names the space asked for; the default one has no address part', () => {
    expect(pickerSpace(spaces, 'n2')).toEqual({ id: 'n2', name: 'Research', slug: 'research' });
    expect(pickerSpace(spaces, 'n1')).toEqual({ id: 'n1', name: 'Default', slug: null });
  });
  it('is null for none, or one not among them', () => {
    expect(pickerSpace(spaces, null)).toBeNull();
    expect(pickerSpace(spaces, 'n9')).toBeNull();
  });
});

describe('appendPage', () => {
  const node = (id: string): NodeSearchResult => ({ body: 'page', id, title: id, slug: id, href: `/${id}`, space: null, plugin: null, pluginLabel: null });
  it('keeps the order and shows each node once', () => {
    expect(appendPage([node('a'), node('b')], [node('b'), node('c')]).map((n) => n.id)).toEqual(['a', 'b', 'c']);
  });
});
