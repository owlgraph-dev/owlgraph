// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// What an inferred class follows from, worded for a reader. Worded on the
// server (getNodeFields), and exported from no index: the messages it loads
// would weigh on every importer of the semantic feature.
import * as m from '#lib/paraglide/messages.js';
import type { LabelledGround } from './nodeClass';

/** "Report, its property Born". */
export function groundsText(grounds: readonly LabelledGround[]): string {
  return grounds
    .map((g) =>
      g.kind === 'class'
        ? g.label
        : g.kind === 'property'
          ? m.node_class_ground_property({ name: g.label })
          : g.end === 'source'
            ? m.node_class_ground_relationship_source({ name: g.label })
            : m.node_class_ground_relationship_target({ name: g.label })
    )
    .join(', ');
}
