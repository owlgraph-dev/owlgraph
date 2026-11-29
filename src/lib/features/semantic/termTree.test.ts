// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, expect, it } from 'vitest';
import { termSubtree, withTermsBelow } from './termTree';

// date → start → first-day; date → end; status alone.
const TERMS = [
  { name: 'first-day', parent: 'start' },
  { name: 'date', parent: null },
  { name: 'start', parent: 'date' },
  { name: 'end', parent: 'date' },
  { name: 'status', parent: null },
];

describe('termSubtree', () => {
  it('is the term and every term below it, at any depth, whatever order the terms come in', () => {
    expect([...termSubtree(TERMS, 'date')].sort()).toEqual(['date', 'end', 'first-day', 'start']);
    expect([...termSubtree(TERMS, 'start')].sort()).toEqual(['first-day', 'start']);
    expect([...termSubtree(TERMS, 'status')]).toEqual(['status']);
  });

  it('is the term alone when it is not among the terms', () => {
    expect([...termSubtree(TERMS, 'unknown')]).toEqual(['unknown']);
  });
});

describe('withTermsBelow', () => {
  it('is each of the names with every term below it', () => {
    expect([...withTermsBelow(TERMS, ['start', 'status'])].sort()).toEqual(['first-day', 'start', 'status']);
    expect([...withTermsBelow(TERMS, [])]).toEqual([]);
  });
});
