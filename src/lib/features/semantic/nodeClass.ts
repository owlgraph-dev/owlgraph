// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Identifiers say nodeClass, clear of the `class` keyword; "class" is the
// user-facing term.

import type { StatementOrigin } from '#lib/features/nodes/index.ts';

export interface NodeClassOption {
  id: string;
  slug: string;
  label: string;
  description: string;
  // Null for a class at the top.
  parentId: string | null;
  // A class at the top 0, its subclasses 1, …
  depth: number;
}

/**
 * What an inferred class follows from (docs/features/006-semantic-layer.md,
 * criteria 9, 18 and 21): a class the node has below it; a value of a
 * property, named as stated, whose domain — or an ancestor's — infers it; or a
 * relationship, named by the type it is stated with, whose domain infers it
 * when the node starts it (`source`) or whose range does when it ends there
 * (`target`).
 */
export type ClassGround =
  | { kind: 'class'; classId: string }
  | { kind: 'property'; name: string }
  | { kind: 'relationship'; type: string; end: 'source' | 'target' };

/** A ground with its class's or term's label in the request's language. */
export type LabelledGround = ClassGround & { label: string };

export function sameGround(a: ClassGround, b: ClassGround): boolean {
  if (a.kind === 'class' && b.kind === 'class') return a.classId === b.classId;
  if (a.kind === 'property' && b.kind === 'property') return a.name === b.name;
  if (a.kind === 'relationship' && b.kind === 'relationship') return a.type === b.type && a.end === b.end;
  return false;
}

// A class a node has, as every surface names it: in the request's language,
// with where the node's statement of it comes from. An inferred class has no
// origin of its own and names what it follows from.
export interface NodeClassRef {
  id: string;
  slug: string;
  name: string;
  origins: StatementOrigin[];
  /** Inferred: what it follows from. Absent for a stated class. */
  inferredFrom?: ClassGround[];
}

/**
 * The classes a rendered label names — a search card, a query block's class
 * label and `class` mapping, the graph's colours: those the node states and
 * those it has by a domain or a range, unmarked; a class it is of only by
 * being above another is left out.
 */
export function labelledClasses<C extends { inferredFrom?: ClassGround[] }>(classes: readonly C[]): C[] {
  return classes.filter((c) => !c.inferredFrom || c.inferredFrom.some((g) => g.kind !== 'class'));
}

/** A node's class as an agent's tool returns it: saying whether it is stated
 * or inferred, and for an inferred one what it follows from
 * (docs/features/006-semantic-layer.md, criteria 9 and 22). */
export function classForAgent(c: NodeClassRef): {
  id: string;
  slug: string;
  name: string;
  origins: StatementOrigin[];
  inferred: boolean;
  inferredFrom?: ClassGround[];
} {
  return { id: c.id, slug: c.slug, name: c.name, origins: c.origins, inferred: !!c.inferredFrom, ...(c.inferredFrom ? { inferredFrom: c.inferredFrom } : {}) };
}

