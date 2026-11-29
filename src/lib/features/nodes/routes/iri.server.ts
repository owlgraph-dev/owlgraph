// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter for /-/node/[id], re-exported by src/routes/-/node/[id]/+page.server.ts:
// a node's IRI resolves (docs/features/004-headless-graph-backend.md,
// criterion 20). A reader who may read the node is sent to its current
// address, by the check its address makes. A signed-out visitor to a node
// that is not restricted is sent to sign in, as at its address, and back to
// the IRI itself, so the answer names no address. Anyone else gets the
// not-found of an address no node has — the node unreadable, unknown or no id
// at all alike (docs/features/002-visibility-and-spaces.md, criteria 5 and 6).
import { redirect, type ServerLoadEvent } from '@sveltejs/kit';
import { notFound } from '#lib/features/auth/routes/requireAction.server.ts';
import { effectiveVisibility } from '../access';
import { userCanReadNode } from '../access.server';
import { isUuid } from '../ids';
import { nodeIriPath } from '../iri';
import { getNode } from '../nodes.server';
import { nodePath } from '../nodePath';

export const load = async ({ params, locals, setHeaders }: ServerLoadEvent<{ id: string }>) => {
  // What it answers depends on who asks, so no shared cache keeps it.
  setHeaders({ 'cache-control': 'private, no-store' });
  const node = isUuid(params.id) ? await getNode(params.id) : null;
  if (!node) notFound();
  if (await userCanReadNode(locals.user, node)) redirect(303, nodePath(node.space_slug, node.slug));
  if (!locals.user && effectiveVisibility(node) !== 'restricted') redirect(303, `/login?redirect=${encodeURIComponent(nodeIriPath(node.id))}`);
  notFound();
};
