// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter, re-exported by src/routes/share/[id]/+page.server.ts.
import { notFound } from '#lib/features/auth/routes/requireAction.server.ts';
import { resolveShareLink } from '#lib/features/nodes/server.ts';
import { getNodeBody } from '#lib/features/nodes/server.ts';
import { getPage } from '#lib/features/pages/server.ts';
import { getIncomingEdges, getLocalGraph } from '#lib/features/graph/server.ts';
import { getDocument } from '#lib/features/documents/server.ts';
import { renderPage } from '#lib/features/reader/server.ts';
import type { ServerLoadEvent } from '@sveltejs/kit';

type Params = { id: string };

// The share_links row is the authorization (nodes/shareLinks.server.ts),
// whatever the node's visibility. locals.user is never read for access here or
// downstream: a signed-in visitor sees exactly what an anonymous one would.
export const load = async ({ params, locals, setHeaders }: ServerLoadEvent<Params>) => {
  // No browser copy, so after a revoke Back shows nothing (docs/architecture/authorization.md,
  // "What a browser keeps").
  setHeaders({ 'cache-control': 'private, no-store' });
  const shareId = params.id;
  const resolved = await resolveShareLink(params.id, locals.log);
  if (!resolved) notFound(); // unknown and revoked answer alike

  // A node without a body has nothing a link could show.
  const body = await getNodeBody(resolved.nodeId);
  if (!body) notFound();

  if (body === 'page') {
    const page = await getPage(resolved.nodeId);
    if (!page) notFound();
    // Every block's data as nobody: the link grants the page, not what its blocks show.
    const rendered = await renderPage(page, { kind: 'share', locale: locals.locale, log: locals.log });
    return {
      kind: 'page' as const,
      title: page.title,
      locale: page.locale,
      html: rendered.html,
      imagePreloads: rendered.preloads,
      css: rendered.css,
      canvasRuleId: rendered.canvasRuleId,
      groundRuleId: rendered.groundRuleId,
      afterRuleId: rendered.afterRuleId,
      referencedBy: await getIncomingEdges(page.id, null),
      localGraph: await getLocalGraph(page.id, null),
      firstBlockBleeds: rendered.firstBlockBleeds,
      contentScheme: rendered.contentScheme,
    };
  }

  // A collection is shared through the pages that show it, never by a link.
  if (body !== 'document') notFound();

  const doc = await getDocument(resolved.nodeId);
  if (!doc) notFound();
  return {
    kind: 'document' as const,
    shareId,
    doc: {
      id: doc.id,
      title: doc.title,
      source: doc.source,
      external_url: doc.external_url,
      filename: doc.filename,
      mime: doc.mime,
      size: doc.size,
      locale: doc.locale,
    },
  };
};
