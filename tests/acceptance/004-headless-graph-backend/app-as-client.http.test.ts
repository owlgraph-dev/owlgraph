// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { afterAll, describe, expect, it } from 'vitest';
import { createCollection } from '#lib/features/collections/server.ts';
import { createLinkDocument } from '#lib/features/documents/server.ts';
import { db } from '#lib/platform/db.server.ts';
import { call, createPage, startApp, type ServedApp } from '#tests/integration/http.ts';
import { userOf } from '#tests/integration/users.ts';

// The app as a client of the public API (docs/features/004-headless-graph-backend.md,
// criterion 19): the instance serves a node's fields at one address, and its
// kinds of body keep only what is their own.

const app = await startApp();

describe.skipIf(app.skipped)('a node’s fields, at the addresses of its kinds of body', () => {
  const served = app as ServedApp;
  afterAll(() => served.close());

  it('004.19 the instance serves no second endpoint for a node: a page’s, a document’s and a collection’s address change none of its fields and delete none of them', async () => {
    const by = await userOf('admin');
    const page = await createPage(served, 'admin');
    const doc = await createLinkDocument({ url: 'https://example.org/second', title: 'A document', createdBy: by.id, user: by });
    const collection = await createCollection({ title: 'A collection', createdBy: by.id, user: by });
    const titleOf = async (id: string) => (await db<{ title: string }[]>`select title from nodes where id = ${id}`)[0]?.title;
    const before = { page: await titleOf(page.id), doc: await titleOf(doc.id), collection: await titleOf(collection.id) };

    // A page and a document take their own setting alone, and name the field that is not.
    for (const [label, path, field] of [
      ['a page', `/api/pages/${page.id}`, 'title'],
      ['a document', `/api/documents/${doc.id}`, 'visibility'],
    ] as const) {
      const res = await call(served, path, { as: 'admin', method: 'PATCH', json: { [field]: field === 'title' ? 'Renamed elsewhere' : 'restricted' } });
      expect(res.status, label).toBe(400);
      expect(((await res.json()) as { error: unknown }).error, label).toMatchObject({ code: 'invalid_request', field });
    }
    // A collection has no setting of its own there, and no kind of body deletes its node.
    for (const [label, path, method] of [
      ['a collection, changed', `/api/collections/${collection.id}`, 'PATCH'],
      ['a page, deleted', `/api/pages/${page.id}`, 'DELETE'],
      ['a document, deleted', `/api/documents/${doc.id}`, 'DELETE'],
      ['a collection, deleted', `/api/collections/${collection.id}`, 'DELETE'],
    ] as const) {
      const res = await call(served, path, { as: 'admin', method, ...(method === 'PATCH' ? { json: { title: 'Renamed elsewhere' } } : {}) });
      expect(res.status, label).toBe(405);
    }
    expect({ page: await titleOf(page.id), doc: await titleOf(doc.id), collection: await titleOf(collection.id) }).toEqual(before);
  });
});
