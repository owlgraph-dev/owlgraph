// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter, re-exported by src/routes/api/documents/[id]/+server.ts.
// A document's embed and its own setting; its node's fields are the public
// API's (/api/v1/nodes/{id}).
import { bodySettings, writableDocument } from '#lib/features/nodes/routes/writable.server.ts';
import { documentEmbed, clearDocumentLocaleSuggestion } from '#lib/features/documents/server.ts';
import { isUuid } from '#lib/features/nodes/index.ts';
import type { RequestHandler } from '@sveltejs/kit';
import { apiError } from '#lib/platform/apiErrors.ts';

type Params = { id: string };

// The editor's view of a document block, resolved as a reader's page resolves it
// (docs/architecture/blocks/node-embeds.md, "Collection and document blocks"). The same 404 for a missing
// document and one the viewer may not read.
export const GET: RequestHandler<Params> = async ({ params, locals }) => {
  const embed = isUuid(params.id) ? await documentEmbed(params.id, locals.user) : null;
  if (!embed || embed.state === 'hidden') return apiError('not_found', { kind: 'document' });
  return Response.json({ embed });
};

// The document's own setting: the author dismissed the language detected in
// it (docs/architecture/languages.md).
export const PATCH: RequestHandler<Params> = async ({ params, request, locals }) => {
  const doc = await writableDocument(locals, params.id);
  if (doc instanceof Response) return doc;
  const body = await bodySettings(request, ['dismissLocaleSuggestion']);
  if (body instanceof Response) return body;
  if (body.dismissLocaleSuggestion !== true) return apiError('invalid_request', { field: 'dismissLocaleSuggestion' });
  await clearDocumentLocaleSuggestion(params.id);
  return Response.json({ dismissLocaleSuggestion: true });
};
