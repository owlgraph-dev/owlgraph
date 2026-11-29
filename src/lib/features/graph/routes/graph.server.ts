// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter for /graph, re-exported by src/routes/graph/+page.server.ts.
import { getGraph } from '#lib/features/graph/server.ts';
import { listNodeClassOptions, listRelationshipTypes } from '#lib/features/semantic/server.ts';
import { can } from '#lib/features/auth/server.ts';
import { localize } from '#lib/platform/i18n/localizedText.ts';
import type { ServerLoadEvent } from '@sveltejs/kit';

export const load = async ({ locals }: ServerLoadEvent) => {
  // The viewer's spaces come from the root layout's data. The schema is read by
  // whoever may read it (docs/features/006-semantic-layer.md, criterion 27),
  // as /api/relationship-types serves it.
  const [graph, classOptions, types] = await Promise.all([
    getGraph(locals.user),
    listNodeClassOptions(),
    can(locals.user, 'relationship:read') ? listRelationshipTypes() : [],
  ]);
  const relationshipTypeOptions = types.map((t) => ({ slug: t.slug, label: localize(t.label, t.slug), parent: t.parent_slug }));
  return { ...graph, classOptions, relationshipTypeOptions };
};
