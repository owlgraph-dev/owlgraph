// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, expect, it } from 'vitest';
import { fitsDomainAndRange, suggestedFirst, withAncestorClasses } from '#lib/features/semantic/index.ts';

// What a property picker offers first (docs/features/006-semantic-layer.md,
// criterion 12): the editor orders every property it offers by the classes
// the node has as it is being edited.

const CLASSES = [
  { id: 'agent', parentId: null },
  { id: 'person', parentId: 'agent' },
  { id: 'author', parentId: 'person' },
  { id: 'work', parentId: null },
];

describe('a property picker', () => {
  it('006.12 offers first the properties whose domain is a class the node has or one above it, and every other property after them in its order', () => {
    const properties = [
      { name: 'a:isbn', domainClassId: 'work' },
      { name: 'b:note', domainClassId: null },
      { name: 'c:born', domainClassId: 'person' },
      { name: 'd:alias', domainClassId: 'agent' },
      { name: 'e:pen-name', domainClassId: 'author' },
      { name: 'f:ad-hoc' },
    ];
    const order = (classIds: string[]) => {
      const classes = withAncestorClasses(CLASSES, classIds);
      return suggestedFirst(properties, (p) => fitsDomainAndRange(p, classes)).map((p) => p.name);
    };

    expect(order(['person'])).toEqual(['c:born', 'd:alias', 'a:isbn', 'b:note', 'e:pen-name', 'f:ad-hoc']);
    expect(order(['author', 'work'])).toEqual(['a:isbn', 'c:born', 'd:alias', 'e:pen-name', 'b:note', 'f:ad-hoc']);
    expect(order([])).toEqual(properties.map((p) => p.name));
  });
});
