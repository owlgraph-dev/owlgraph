// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { afterAll, describe, expect, it } from 'vitest';
import { createCollection } from '#lib/features/collections/server.ts';
import { call, createPage, startApp, type ServedApp } from '#tests/integration/http.ts';
import { userOf } from '#tests/integration/users.ts';

// A body's statement changed directly, over HTTP (docs/features/006-semantic-layer.md,
// criterion 32): the refusal names the body it comes from.

const app = await startApp();

describe.skipIf(app.skipped)('a body’s statement, over HTTP', () => {
  const served = app as ServedApp;
  afterAll(() => served.close());

  it('006.32 adding a member to a mirrored collection directly is refused, and the refusal names the collection’s body and its plugin', async () => {
    const admin = await userOf('admin');
    const mirrored = await createCollection({ title: 'A mirrored folder', createdBy: admin.id, user: admin, plugin: 'mirror-example', sourceRef: { path: '/Shared' } });
    const page = await createPage(served, 'admin');

    const added = await call(served, `/api/collections/${mirrored.id}/members`, { as: 'admin', json: { nodeId: page.id } });
    expect(added.status).toBe(409);
    expect(((await added.json()) as { error: unknown }).error).toMatchObject({
      code: 'mirrored',
      origin: { kind: 'body', nodeId: mirrored.id, plugin: 'mirror-example' },
    });
  });
});
