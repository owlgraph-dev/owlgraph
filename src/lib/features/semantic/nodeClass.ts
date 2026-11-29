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
// with where the node's statement of it comes from.
export interface NodeClassRef {
  id: string;
  slug: string;
  name: string;
  origins: StatementOrigin[];
}

