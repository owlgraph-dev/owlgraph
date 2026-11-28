// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import type { BodyKind } from '#lib/features/nodes/index.ts';

export interface GraphNode {
  id: string;
  // Its kind of body; null for a node without one.
  body?: BodyKind | null;
  slug?: string;
  spaceSlug?: string | null;
  title: string;
  // Optional, so a consumer can hand the view bare {id, title} nodes. Every
  // class the node has.
  classIds?: string[];
  spaceId?: string | null;
}

/** Its kind of body: one handed to the view as a bare {id, title} is drawn as a page. */
export const bodyOf = (n: GraphNode): BodyKind | null => (n.body === undefined ? 'page' : n.body);

export interface GraphEdge {
  source: string;
  target: string;
  edgeId: string;
  // Only on a typed edge.
  relationshipType?: string;
  relationshipLabel?: string;
  properties?: { name: string; label: string; value: string }[];
}
