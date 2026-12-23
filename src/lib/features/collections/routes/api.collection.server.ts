// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter, re-exported by src/routes/api/collections/[id]/+server.ts:
// a collection's embed. Its node's fields are the public API's
// (/api/v1/nodes/{id}).
import { collectionEmbed } from '#lib/features/collections/server.ts';
import { isUuid } from '#lib/features/nodes/index.ts';
import type { RequestHandler } from '@sveltejs/kit';
import { apiError } from '#lib/platform/apiErrors.ts';

type Params = { id: string };

// The editor's view of a collection block, resolved as a reader's page resolves
// it (docs/architecture/blocks/node-embeds.md, "Collection and document blocks"). The same 404 for a
// missing collection and one the viewer may not read.
export const GET: RequestHandler<Params> = async ({ params, locals }) => {
  const embed = isUuid(params.id) ? await collectionEmbed(params.id, locals.user) : null;
  if (!embed || embed.state === 'hidden') return apiError('not_found', { kind: 'collection' });
  return Response.json({ embed });
};
