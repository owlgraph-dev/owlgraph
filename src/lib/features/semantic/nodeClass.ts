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

// A class a node has, as every surface names it: in the request's language,
// with where the node's statement of it comes from. An inferred class — an
// ancestor of a class the node states — has no origin of its own and names
// the stated classes it follows from.
export interface NodeClassRef {
  id: string;
  slug: string;
  name: string;
  origins: StatementOrigin[];
  /** Inferred: the ids of the stated classes it follows from. Absent for a stated class. */
  inferredFrom?: string[];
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
  inferredFrom?: string[];
} {
  return { id: c.id, slug: c.slug, name: c.name, origins: c.origins, inferred: !!c.inferredFrom, ...(c.inferredFrom ? { inferredFrom: c.inferredFrom } : {}) };
}

