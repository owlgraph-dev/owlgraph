// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { JSDOM } from 'jsdom';
import { afterAll, describe, expect, it } from 'vitest';
import { createCollection } from '#lib/features/collections/server.ts';
import { createLinkDocument } from '#lib/features/documents/server.ts';
import { call, createPage, createSpace, startApp, type CallOptions, type ServedApp } from '#tests/integration/http.ts';
import { userOf } from '#tests/integration/users.ts';

// A node's IRI, where the instance shows pages
// (docs/features/004-headless-graph-backend.md, criterion 20;
// docs/adr/0028-a-nodes-iri-is-built-on-its-id.md).

const app = await startApp();

// The seeded accounts' password (tests/support/seed.ts).
const PASSWORD = 'e2e-seed-password';

describe.skipIf(app.skipped)('a node’s IRI', () => {
  const served = app as ServedApp;
  afterAll(() => served.close());

  const resolve = (id: string, asker: CallOptions = {}) => call(served, `/-/node/${id}`, asker);
  const location = (res: Response) => res.headers.get('location');
  // What a reader sees: the start-up script differs by the address's depth and its nonce, never the page.
  const text = async (res: Response) => {
    const body = new JSDOM(await res.text()).window.document.body;
    for (const script of body.querySelectorAll('script, style')) script.remove();
    return (body.textContent ?? '').replace(/\s+/g, ' ').trim();
  };

  it('004.20 leads a reader who may read the node to its current address — a page, a document and a collection alike — and still does after a rename and a move', async () => {
    const by = await userOf('editorA');
    const page = await createPage(served, 'editorA', { title: 'An addressed page' });
    const doc = await createLinkDocument({ url: 'https://example.org/addressed', title: 'An addressed document', createdBy: by.id, user: by });
    const collection = await createCollection({ title: 'An addressed collection', createdBy: by.id, user: by });
    for (const [label, node] of [
      ['a page', page],
      ['a document', doc],
      ['a collection', collection],
    ] as const) {
      const res = await resolve(node.id, { as: 'editorA' });
      expect(res.status, label).toBe(303);
      expect(location(res), label).toBe(`/${node.slug}`);
    }

    // The IRI stays; the address it leads to follows the node.
    const slug = 'iri-renamed-page';
    expect((await call(served, `/api/v1/nodes/${page.id}`, { as: 'editorA', method: 'PATCH', json: { slug } })).status).toBe(200);
    expect(location(await resolve(page.id, { as: 'editorA' }))).toBe(`/${slug}`);

    const spaceId = await createSpace(served, { name: 'Addressed elsewhere', slug: 'iri-elsewhere', accessLevel: 'internal' });
    expect((await call(served, `/api/v1/nodes/${page.id}`, { as: 'admin', method: 'PATCH', json: { spaceId } })).status).toBe(200);
    expect(location(await resolve(page.id, { as: 'editorA' }))).toBe(`/iri-elsewhere/${slug}`);
    expect((await call(served, `/iri-elsewhere/${slug}`, { as: 'editorA' })).status).toBe(200);
  });

  it('004.20 is not found for anyone who may not read the node, and for an id no node has or no id at all — the same answer as an address no node has', async () => {
    const restricted = await createPage(served, 'editorA', { visibility: 'restricted' });
    for (const [label, asker] of [
      ['an editor it is not shared with', { as: 'editorC' }],
      ['a signed-out visitor', {}],
    ] as const) {
      const nowhere = await call(served, '/no-node-has-this-address', asker);
      expect(nowhere.status, `${label}: an address no node has`).toBe(404);
      const expected = await text(nowhere);
      for (const [what, res] of [
        ['the node', await resolve(restricted.id, asker)],
        ['an id no node has', await resolve('00000000-0000-4000-8000-000000000000', asker)],
        ['no id at all', await resolve('not-an-id', asker)],
      ] as const) {
        expect(res.status, `${label}, ${what}`).toBe(404);
        expect(location(res), `${label}, ${what}`).toBeNull();
        expect(res.headers.get('cache-control'), `${label}, ${what}`).toBe('private, no-store');
        expect(await text(res), `${label}, ${what}`).toBe(expected);
      }
    }
  });

  it('004.20 sends a signed-out visitor to sign in for a node any signed-in reader may read, and on to the node once they have; a public node they reach at once', async () => {
    const internal = await createPage(served, 'editorA', { visibility: 'internal', title: 'An internal page' });
    const iri = `/-/node/${internal.id}`;
    const toSignIn = await resolve(internal.id);
    expect(toSignIn.status).toBe(303);
    // Back to the IRI, never the address: the answer says nothing of where the node sits.
    expect(location(toSignIn)).toBe(`/login?redirect=${encodeURIComponent(iri)}`);

    const signedIn = await call(served, location(toSignIn)!, { from: '198.51.100.52', body: new URLSearchParams({ email: 'viewer@test', password: PASSWORD }) });
    expect(signedIn.status).toBe(303);
    expect(location(signedIn)).toBe(iri);
    const cookie = signedIn.headers.get('set-cookie')!.split(';')[0];
    const arrived = await call(served, iri, { cookie });
    expect(arrived.status).toBe(303);
    expect(location(arrived)).toBe(`/${internal.slug}`);

    // A page in a public space: a page's own 'public' inherits its space's level.
    const spaceId = await createSpace(served, { name: 'Open to all', slug: 'iri-open', accessLevel: 'public' });
    const open = await createPage(served, 'admin', { spaceId });
    const direct = await resolve(open.id);
    expect(direct.status).toBe(303);
    expect(location(direct)).toBe(`/iri-open/${open.slug}`);
    expect(direct.headers.get('cache-control')).toBe('private, no-store');
  });
});
