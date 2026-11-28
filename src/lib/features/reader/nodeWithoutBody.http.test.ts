// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// A node without a body, at its address (docs/adr/0026-a-node-has-at-most-one-body-named-by-its-kind.md):
// its header is all of its page, read like any node's; nothing edits or shares it yet.
import { JSDOM } from 'jsdom';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '#lib/platform/db.server.ts';
import { insertNode } from '#lib/features/nodes/server.ts';
import { getDefaultSpace } from '#lib/features/spaces/server.ts';
import { setNodeClasses, setNodeTags, upsertNodeClass } from '#lib/features/semantic/server.ts';
import { call, startApp, type ServedApp } from '#tests/integration/http.ts';
import { userOf } from '#tests/integration/users.ts';

const app = await startApp();

describe.skipIf(app.skipped)('a node without a body, at its address', () => {
  const served = app as ServedApp;
  afterAll(() => served.close());

  let open: { id: string; slug: string };
  let closed: { id: string; slug: string };
  const make = async (slug: string, title: string, visibility: 'restricted' | null) => {
    const [space, admin] = await Promise.all([getDefaultSpace(), userOf('admin')]);
    const node = await db.begin((sql) => insertNode(sql, { body: null, slug, spaceId: space.id, createdBy: admin.id, visibility, title }));
    return { id: node.id, slug };
  };

  beforeAll(async () => {
    open = await make('a-bare-person', 'Ada, a person', null);
    closed = await make('a-bare-secret', 'A bare secret', 'restricted');
    const person = await upsertNodeClass({ slug: 'bare-person', label: { en: 'Person' } });
    await setNodeClasses(open.id, [person.id]);
    await setNodeTags(open.id, ['mathematics']);
  });

  it('is its header alone: its title, its classes, its tags, and its kind where no class names it', async () => {
    const res = await call(served, `/${open.slug}`, { as: 'viewer' });
    expect(res.status).toBe(200);
    const document = new JSDOM(await res.text()).window.document;
    expect(document.querySelector('h1')?.textContent).toBe('Ada, a person');
    const header = document.querySelector('.node-head')?.textContent ?? '';
    expect(header).toContain('Person');
    expect(header).toContain('mathematics');

    await setNodeClasses(open.id, []);
    const plain = new JSDOM(await (await call(served, `/${open.slug}`, { as: 'viewer' })).text()).window.document;
    expect(plain.querySelector('.node-head')?.textContent).toContain('Node');
  });

  it('is answered as missing to a reader who may not read it, and at its edit address to everyone', async () => {
    expect((await call(served, `/${closed.slug}`, { as: 'editorC' })).status).toBe(404);
    expect((await call(served, `/${closed.slug}`, { as: 'admin' })).status).toBe(200);
    expect((await call(served, `/${open.slug}/edit`, { as: 'admin' })).status).toBe(404);
  });
});
