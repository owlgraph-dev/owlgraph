// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { nodeMetaClient, type NodeApiKind } from '#lib/features/nodes/index.ts';

// The app as a client of the public API (docs/features/004-headless-graph-backend.md,
// criterion 19): what the browser asks of a node, as the editor's node client
// sends it.

const ID = '6f0c1e2a-3b4d-4e5f-8a9b-0c1d2e3f4a5b';
const NODE = { title: 'A node', slug: 'a-node', visibility: null, tags: [], shares: [], properties: [], classes: [] };

afterEach(() => vi.unstubAllGlobals());

/** Every request the client makes, answered as the public API answers a node, or with nothing for a delete. */
function recording() {
  const calls: { method: string; url: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url });
      return method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json(NODE);
    })
  );
  return calls;
}

describe('the app’s requests about a node', () => {
  it('004.19 go to the public API’s node, whatever its body: its fields, its classes and its deletion; a body’s own setting and its share links stay at its kind’s address', async () => {
    for (const kind of ['pages', 'documents', 'collections'] as NodeApiKind[]) {
      const calls = recording();
      const client = nodeMetaClient(kind, ID);
      await client.rename({ title: 'Renamed' });
      await client.setTags(['one']);
      await client.setManualProperties([{ name: 'core:status', value: 'open' }]);
      await client.setNodeClasses(['core:topic']);
      await client.setLocale('de');
      await client.setVisibility('internal');
      await client.setShares([]);
      await client.setSpace(ID);
      await client.remove('Could not delete');
      expect(calls, kind).toEqual([
        ...Array.from({ length: 8 }, () => ({ method: 'PATCH', url: `/api/v1/nodes/${ID}` })),
        { method: 'DELETE', url: `/api/v1/nodes/${ID}` },
      ]);

      const own = recording();
      await client.createShareLink('For the board');
      await client.revokeShareLink('link-1');
      expect(own, kind).toEqual([
        { method: 'POST', url: `/api/${kind}/${ID}/share-links` },
        { method: 'DELETE', url: `/api/${kind}/${ID}/share-links/link-1` },
      ]);
    }

    const settings = recording();
    await nodeMetaClient('pages', ID).setContentScheme('dark');
    await nodeMetaClient('documents', ID).dismissLocaleSuggestion();
    expect(settings).toEqual([
      { method: 'PATCH', url: `/api/pages/${ID}` },
      { method: 'PATCH', url: `/api/documents/${ID}` },
    ]);
  });
});
