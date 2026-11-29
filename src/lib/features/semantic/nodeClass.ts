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

// A group giving a node fields, and where it comes from: a class on one of the
// node's chains, or its kind of body (classId null), by name.
export interface ClassFieldGroup {
  slug: string;
  label: string;
  from: { classId: string | null; label: string };
}

// A class a node has, as every surface names it: in the request's language,
// with where the node's statement of it comes from.
export interface NodeClassRef {
  id: string;
  slug: string;
  name: string;
  origins: StatementOrigin[];
}

// The node's classes in the order of their names, their chains' groups and its
// kind of body's, each class's own first and a group once, and their
// definitions, the nearest winning a collision (mergeChainDefinitions).
export interface ClassFields {
  classes: (NodeClassOption & { overviewPath: string | null })[];
  groups: ClassFieldGroup[];
  definitions: { name: string; label: string; datatype: string; description: string; group: string }[];
}
