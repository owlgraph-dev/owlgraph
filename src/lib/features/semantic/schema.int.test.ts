// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, expect, inject, it } from 'vitest';
import { db } from '#lib/platform/db.server.ts';
import { createPage } from '#lib/features/pages/server.ts';
import {
  deleteNodeClass,
  deleteRelationshipType,
  getNodeFields,
  listNodeClasses,
  setNodeClasses,
  upsertNodeClass,
  upsertRelationshipType,
} from './server';
import { subtreeOf } from './nodeClassTree';
import { userOf } from '#tests/integration/users.ts';

// Each settings form action calls the function used here and answers its
// refusal as a failure carrying the message.

const seed = inject('seed');

/** The catalogue row of a class by key, as the classes page loads it. */
const rowOf = async (slug: string) => (await listNodeClasses()).find((c) => c.slug === slug);

let n = 0;
/** A class of the test's own under `parentId`, or at the top. */
const domainClass = async (base: string, parentId: string | null = null) => {
  const slug = `int-${base}-${++n}`;
  const label = `Int ${base} ${n}`;
  return { ...(await upsertNodeClass({ slug, label: { en: label }, parentId })), label };
};

describe('the class catalog', () => {
  it('holds only classes of the instance’s own: none is a kind of body, so a kind’s name is a key like any other', async () => {
    expect((await listNodeClasses()).map((c) => c.slug)).not.toContain('node');
    const named = await upsertNodeClass({ slug: 'document', label: { en: 'Document class' } });
    expect(await rowOf('document')).toMatchObject({ id: named.id, parent_id: null, depth: 0 });
    await deleteNodeClass(named.id);
  });

  it('refuses to delete a class while a node has it, counting the node meanwhile, and deletes it once the node has no class', async () => {
    const cls = await domainClass('assigned');
    const page = await createPage(`Assigned ${n}`, await userOf('admin'), { visibility: 'restricted' });
    await setNodeClasses(page.id, [cls.id]);

    await expect(deleteNodeClass(cls.id)).rejects.toMatchObject({ code: 'class_in_use', message: 'Cannot delete a class that is still assigned to nodes.' });
    expect((await rowOf(cls.slug))?.node_count).toBe(1);

    expect(await setNodeClasses(page.id, [])).toEqual([]);
    expect((await rowOf(cls.slug))?.node_count).toBe(0);
    await deleteNodeClass(cls.id);
    expect(await rowOf(cls.slug)).toBeUndefined();
  });

  it('refuses to delete a class that still has subclasses, listing the child directly under its parent one level deeper, and deletes it once they are gone', async () => {
    const parent = await domainClass('parent');
    const child = await domainClass('child', parent.id);

    await expect(deleteNodeClass(parent.id)).rejects.toMatchObject({ code: 'class_has_children', message: expect.stringContaining('subclasses') });
    const catalog = await listNodeClasses();
    const at = catalog.findIndex((c) => c.id === parent.id);
    expect(catalog[at + 1]).toMatchObject({ id: child.id, parent_slug: parent.slug, depth: catalog[at].depth + 1 });

    await deleteNodeClass(child.id);
    await deleteNodeClass(parent.id);
    expect(await rowOf(parent.slug)).toBeUndefined();
  });

  it('offers as a parent neither the class itself nor one of its descendants', async () => {
    const parent = await domainClass('picker-parent');
    const child = await domainClass('picker-child', parent.id);
    expect([...subtreeOf(await listNodeClasses(), parent.id)].sort()).toEqual([parent.id, child.id].sort());
  });
});

describe('moving a class', () => {
  it('is refused under itself or one of its subclasses, leaving it where it was, and moves under another class or to the top, its subtree with it, while a node has it', async () => {
    const parent = await domainClass('mover');
    const child = await domainClass('moved-child', parent.id);
    const other = await domainClass('other-parent');
    const move = (parentId: string) => upsertNodeClass({ id: parent.id, slug: parent.slug, label: { en: parent.label }, parentId });

    for (const into of [parent.id, child.id]) {
      await expect(move(into)).rejects.toMatchObject({ code: 'class_cycle', message: 'A class cannot be moved under itself or one of its subclasses.' });
    }
    expect(await rowOf(parent.slug)).toMatchObject({ parent_slug: null, depth: 0 });

    const page = await createPage(`Carries the child ${n}`, await userOf('admin'), { visibility: 'restricted' });
    await setNodeClasses(page.id, [child.id]);
    await move(other.id);
    expect(await rowOf(parent.slug)).toMatchObject({ parent_slug: other.slug, depth: 1 });
    expect(await rowOf(child.slug)).toMatchObject({ parent_slug: parent.slug, depth: 2 });
    await move('');
    expect(await rowOf(parent.slug)).toMatchObject({ parent_slug: null, depth: 0 });
    expect((await getNodeFields(page.id, await userOf('admin')))!.classes.map((c) => c.id)).toEqual([child.id]);
  });
});

describe('a catalog entry still in use', () => {
  it('keeps a relationship type an edge still uses, and the edge, until the edge is gone', async () => {
    const slug = `int-cites-${++n}`;
    await upsertRelationshipType({ slug, label: { en: 'Cites' } });
    const [edge] = await db<{ id: string }[]>`
      insert into edges (source_id, target_id, relationship_type) values (${seed.publicId}, ${seed.internalId}, ${slug}) returning id`;

    await expect(deleteRelationshipType(slug)).rejects.toMatchObject({ code: 'relationship_type_in_use' });
    expect(await db`select 1 from relationship_types where slug = ${slug}`).toHaveLength(1);
    expect(await db`select 1 from edges where id = ${edge.id} and relationship_type = ${slug}`).toHaveLength(1);

    await db`delete from edges where id = ${edge.id}`;
    await deleteRelationshipType(slug);
    expect(await db`select 1 from relationship_types where slug = ${slug}`).toHaveLength(0);
  });
});
