// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter, re-exported by src/routes/api/pages/[id]/+server.ts.
// A page's content and its own settings; its node's fields are the public
// API's (/api/v1/nodes/{id}).
import { logEvent } from '#lib/platform/logger.server.ts';
import { bodySettings, writablePage } from '#lib/features/nodes/routes/writable.server.ts';
import { saveDoc, setPageContentScheme } from '#lib/features/pages/server.ts';
import { getInferredClassNames } from '#lib/features/semantic/server.ts';
import { getLock } from '#lib/features/pages/server.ts';
import { isContentScheme } from '#lib/features/content/index.ts';
import { ACKNOWLEDGE_DROPPED_HEADER, droppedSummary, isUnknownDropped, parseAcknowledged } from '#lib/features/pages/index.ts';
import type { RequestHandler } from '@sveltejs/kit';
import { apiError } from '#lib/platform/apiErrors.ts';

type Params = { id: string };

export const PUT: RequestHandler<Params> = async ({ params, request, locals }) => {
  const page = await writablePage(locals, params.id);
  if (page instanceof Response) return page;
  const doc = await request.json();
  const lockToken = request.headers.get('x-edit-lock');
  // A header, so the body stays the document itself (unknownGuard.ts).
  const acknowledgeDropped = parseAcknowledged(request.headers.get(ACKNOWLEDGE_DROPPED_HEADER));
  try {
    const saved = await saveDoc(params.id, doc, { lockToken, authorId: locals.user?.id ?? null, acknowledgeDropped });
    if (!saved) return apiError('not_found', { kind: 'page' });
    // A link in the content may give the page a class by a domain: the editor reloads its fields when that changes.
    return Response.json({ ok: true, updated_at: saved.updated_at, inferredClasses: await getInferredClassNames(params.id, locals.user) });
  } catch (e) {
    const err = e as Error & { code?: string };
    if (err.code === 'lock_lost') {
      // So the client can keep the unsaved work rather than discard it.
      return apiError('lock_lost', { status: await getLock(params.id) });
    }
    if (isUnknownDropped(e)) {
      logEvent(locals.log, 'page.unknown_drop_refused', { pageId: params.id, via: 'save', ...droppedSummary(e.details.dropped) });
      return apiError('unknown_blocks_dropped', { dropped: e.details.dropped });
    }
    throw e;
  }
};

// The page's own setting: its content scheme, or null for the site's.
export const PATCH: RequestHandler<Params> = async ({ params, request, locals }) => {
  const page = await writablePage(locals, params.id);
  if (page instanceof Response) return page;
  const body = await bodySettings(request, ['contentScheme']);
  if (body instanceof Response) return body;
  if (body.contentScheme === undefined) return apiError('invalid_request', { field: 'contentScheme' });
  if (body.contentScheme !== null && !isContentScheme(body.contentScheme)) return apiError('invalid_content_scheme');
  await setPageContentScheme(params.id, body.contentScheme);
  return Response.json({ contentScheme: body.contentScheme });
};
