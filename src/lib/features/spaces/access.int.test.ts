// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, expect, inject, it } from 'vitest';
import { db } from '#lib/platform/db.server.ts';
import { renameNode } from '#lib/features/nodes/server.ts';
import { createPage } from '#lib/features/pages/server.ts';
import { setNodeShares, setNodeVisibility } from '#lib/features/nodes/server.ts';
import { userOf } from '#tests/integration/users.ts';
import {
  createSpace,
  deleteSpace,
  listSpaces,
  listSpaceSlugsForUser,
  renameSpace,
  setSpaceAccessLevel,
  setSpaceMembers,
} from './server';

const seed = inject('seed');

const storedVisibility = async (id: string) => (await db<{ visibility: string | null }[]>`select visibility from nodes where id = ${id}`)[0].visibility;
const levelOf = async (id: string) => (await listSpaces()).find((ns) => ns.id === id)?.access_level;

describe('a space as an admin manages it', () => {
  it('a new access level is stored, and the space list answers it', async () => {
    const ns = await createSpace({ name: 'Level change', slug: 'level-change', accessLevel: 'internal' });
    await setSpaceAccessLevel(ns.id, 'public');
    expect(await levelOf(ns.id)).toBe('public');
  });

  it('a deleted space is no longer in the list', async () => {
    const ns = await createSpace({ name: 'To delete', slug: 'to-delete', accessLevel: 'internal' });
    await deleteSpace(ns.id);
    expect((await listSpaces()).map((n) => n.id)).not.toContain(ns.id);
  });

  it('the slugs a user routes by hold a restricted space for its members, for whoever may read a node in it, and for no one else', async () => {
    const [admin, editorA, editorB, editorC, viewer] = await Promise.all((['admin', 'editorA', 'editorB', 'editorC', 'viewer'] as const).map((role) => userOf(role)));
    const ns = await createSpace({ name: 'Routed for some', slug: 'routed-for-some', accessLevel: 'restricted' });
    await setSpaceMembers(ns.id, [editorA.id, editorC.id]);
    await createPage('Kept by its owner', editorC, { spaceId: ns.id });
    const shared = await createPage('Shared beyond', admin, { spaceId: ns.id });
    await setNodeVisibility(shared.id, 'restricted');
    await setNodeShares(shared.id, [editorB.id]);
    // editorC leaves and keeps their page; editorB never was a member.
    await setSpaceMembers(ns.id, [editorA.id]);
    const routes = async (user: typeof admin | null) => (await listSpaceSlugsForUser(user)).includes(ns.slug!);
    expect({ admin: await routes(admin), member: await routes(editorA), owner: await routes(editorC), shared: await routes(editorB), viewer: await routes(viewer), visitor: await routes(null) }).toEqual({
      admin: true,
      member: true,
      owner: true,
      shared: true,
      viewer: false,
      visitor: false,
    });
  });

  it('a node named like the space deleted keeps its name at the root: that space is gone', async () => {
    const ns = await createSpace({ name: 'Own name', slug: 'own-name', accessLevel: 'internal' });
    const page = await createPage('Own name', await userOf('admin'), { spaceId: ns.id });
    await renameNode(page.id, { slug: 'own-name' });
    await deleteSpace(ns.id);
    expect((await db<{ slug: string }[]>`select slug from nodes where id = ${page.id}`)[0].slug).toBe('own-name');
  });

  it('a prefix reserved for a built-in route, another space’s, or a page’s slug at the site root is refused, on create and on rename', async () => {
    const taken = await createSpace({ name: 'Taken', slug: 'taken-prefix', accessLevel: 'internal' });
    const refusals = { settings: 'space_slug_reserved', 'taken-prefix': 'space_slug_taken', [seed.publicSlug]: 'space_slug_taken' };
    const other = await createSpace({ name: 'Renamed', slug: 'renamed-prefix', accessLevel: 'internal' });
    for (const [slug, code] of Object.entries(refusals)) {
      await expect(createSpace({ name: `Try ${slug}`, slug, accessLevel: 'internal' }), `create ${slug}`).rejects.toMatchObject({ code });
      await expect(renameSpace(other.id, { slug }), `rename to ${slug}`).rejects.toMatchObject({ code });
    }
    expect((await listSpaces()).find((n) => n.id === taken.id)?.slug).toBe('taken-prefix');
  });
});

// Who reads and who changes a node a space's level or membership opens is
// spec 002's (criteria 3, 7 and 12).
describe('the access a space gives its content', () => {
  it('a public level asked for a node is stored as inherit in a public space, refused in an internal one, and no level resets an override', async () => {
    const admin = await userOf('admin');
    const open = await createSpace({ name: 'Open', slug: 'open-ns', accessLevel: 'public' });
    const closed = await createSpace({ name: 'Closed', slug: 'closed-ns', accessLevel: 'internal' });
    const inOpen = await createPage('In open', admin, { spaceId: open.id });
    const inClosed = await createPage('In closed', admin, { spaceId: closed.id });

    expect(await setNodeVisibility(inOpen.id, 'public')).toBeNull();
    expect(await storedVisibility(inOpen.id)).toBeNull();

    await expect(setNodeVisibility(inClosed.id, 'public')).rejects.toMatchObject({ code: 'widening_not_allowed' });
    await setNodeVisibility(inClosed.id, 'restricted');
    expect(await storedVisibility(inClosed.id)).toBe('restricted');
    expect(await setNodeVisibility(inClosed.id, null)).toBeNull();
    expect(await storedVisibility(inClosed.id)).toBeNull();
  });
});
