// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter for /api/relationship-types, re-exported by src/routes/api/relationship-types/+server.ts.
import { apiForbidden } from '#lib/features/auth/routes/requireAction.server.ts';
import { listRelationshipTypes, getAllRelationshipTypeProperties, classesOfReadableNodes } from '#lib/features/semantic/server.ts';
import { localizeRelationshipType, byLabel, fitsDomainAndRange, suggestedFirst } from '#lib/features/semantic/index.ts';
import { can } from '#lib/features/auth/server.ts';
import type { RequestHandler } from '@sveltejs/kit';

// Each type carries its mapped properties, so the editor's relationship modal
// needs no second round trip; labels resolved and sorted for the request's locale.
// Asked for an edge from a node (?node=, and ?target= for where it ends), the
// types whose domain and range fit the classes of those nodes come first,
// marked suggested (docs/features/006-semantic-layer.md, criterion 12). A node
// the viewer may not read has no class for them, so the order tells nothing.
export const GET: RequestHandler = async ({ locals, url }) => {
  if (!can(locals.user, 'relationship:read')) return apiForbidden(locals.log, { action: 'relationship:read', resourceType: 'route' });

  const node = url.searchParams.get('node');
  const target = url.searchParams.get('target');
  const [types, propsByType, classesOf] = await Promise.all([
    listRelationshipTypes(),
    getAllRelationshipTypeProperties(),
    node ? classesOfReadableNodes(locals.user, target ? [node, target] : [node]) : null,
  ]);

  const options = types
    .map((t) => ({ type: t, option: localizeRelationshipType(t, propsByType.get(t.slug) ?? []) }))
    .sort((a, b) => byLabel(a.option, b.option));
  if (!node || !classesOf) return Response.json({ results: options.map((o) => o.option) });

  const source = classesOf.get(node) ?? new Set<string>();
  const ends = (target && classesOf.get(target)) || new Set<string>();
  const fits = (t: (typeof types)[number]) => fitsDomainAndRange({ domainClassId: t.domain_class_id, rangeClassId: t.range_class_id }, source, ends);
  const results = suggestedFirst(options, (o) => fits(o.type)).map((o) => ({ ...o.option, suggested: fits(o.type) }));
  return Response.json({ results });
};
