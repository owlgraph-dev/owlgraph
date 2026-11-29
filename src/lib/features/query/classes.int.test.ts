// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { beforeAll, describe, expect, inject, it } from 'vitest';
import { graphql } from 'graphql';
import { createPage } from '#lib/features/pages/server.ts';
import { setManualProperties, setNodeClasses, upsertNodeClass } from '#lib/features/semantic/server.ts';
import { schema } from './server';
import { userOf, type Role } from '#tests/integration/users.ts';

const seed = inject('seed');

type ClassRow = { id: string; slug: string; label: string; parentId: string | null };
type Hit = { title: string; classes: { id: string; name: string; inferred: boolean }[] };

let parentId = '';
let childId = '';
let otherId = '';
const classed = { title: 'Classed page', status: 'classed-status' };
// Of the child class and of another one beside it.
const twice = { title: 'Twice classed page' };

beforeAll(async () => {
  parentId = (await upsertNodeClass({ slug: 'q-parent', label: { en: 'Q Parent' } })).id;
  childId = (await upsertNodeClass({ slug: 'q-child', label: { en: 'Q Child' }, parentId })).id;
  const page = await createPage(classed.title, await userOf('admin'), { visibility: 'internal' });
  await setManualProperties(page.id, [{ name: seed.propStatus, value: classed.status }]);
  await setNodeClasses(page.id, [childId]);
  otherId = (await upsertNodeClass({ slug: 'q-other', label: { en: 'Q Other' } })).id;
  await setNodeClasses((await createPage(twice.title, await userOf('admin'), { visibility: 'internal' })).id, [otherId, childId]);
});

async function nodesAs(role: Role, filter: unknown): Promise<Hit[]> {
  const res = await graphql({
    schema,
    source: 'query($filter: NodeFilter!) { nodes(filter: $filter) { title classes { id name inferred } } }',
    variableValues: { filter },
    contextValue: { user: await userOf(role) },
  });
  expect(res.errors).toBeUndefined();
  return (res.data as { nodes: Hit[] }).nodes;
}
const titlesAs = async (role: Role, filter: unknown) => (await nodesAs(role, filter)).map((n) => n.title).sort();
const isA = (value: string, classMatch?: 'EXACT') => ({ intrinsic: { field: 'CLASS_ID', operator: 'EQ', value, ...(classMatch ? { classMatch } : {}) } });

describe('querying by class', () => {
  it('the nodeClasses catalog lists a class with its id, label and parent, one at the top with none, and no kind of body', async () => {
    const res = await graphql({ schema, source: 'query { nodeClasses { id slug label parentId } }', contextValue: { user: await userOf('admin') } });
    expect(res.errors).toBeUndefined();
    const classes = (res.data as { nodeClasses: ClassRow[] }).nodeClasses;
    expect(classes.find((c) => c.slug === 'q-child')).toMatchObject({ id: childId, label: 'Q Child', parentId });
    expect(classes.find((c) => c.slug === 'q-parent')).toMatchObject({ parentId: null });
    expect(classes.map((c) => c.slug)).not.toEqual(expect.arrayContaining(['page']));
  });

  it('EQ and IN match a node one of whose classes is the class or a subclass, EXACT one of whose classes is the class itself, and NEQ one none of whose classes is, all under the viewer’s visibility', async () => {
    const both = [classed.title, twice.title].sort();
    expect(await titlesAs('viewer', isA(parentId))).toEqual(both);
    expect(await titlesAs('viewer', isA(childId))).toEqual(both);
    expect(await titlesAs('viewer', isA(otherId))).toEqual([twice.title]);
    expect(await titlesAs('viewer', { intrinsic: { field: 'CLASS_ID', operator: 'IN', values: [parentId] } })).toEqual(both);
    expect(await titlesAs('viewer', isA(parentId, 'EXACT'))).toEqual([]);
    expect(await titlesAs('viewer', isA(childId, 'EXACT'))).toEqual(both);

    const notParent = await titlesAs('viewer', { intrinsic: { field: 'CLASS_ID', operator: 'NEQ', value: parentId } });
    expect(notParent).toContain(seed.publicTitle); // a plain page is not a parent
    expect(notParent).not.toContain(classed.title); // a child is one
    expect(notParent).not.toContain(twice.title); // one of its classes is a child
    expect(notParent).not.toContain(seed.restrictedTitle); // visibility still applies
    expect(await titlesAs('viewer', { intrinsic: { field: 'CLASS_ID', operator: 'NEQ', value: otherId } })).toContain(classed.title);
    expect(await titlesAs('viewer', { intrinsic: { field: 'CLASS_ID', operator: 'NEQ', value: parentId, classMatch: 'EXACT' } })).toEqual(expect.arrayContaining(both));
  });

  it('EXISTS matches a node with any class, NOT_EXISTS one with none, under the viewer’s visibility', async () => {
    const classedOnes = await titlesAs('viewer', { intrinsic: { field: 'CLASS_ID', operator: 'EXISTS' } });
    expect(classedOnes).toEqual(expect.arrayContaining([classed.title, twice.title]));
    expect(classedOnes).not.toContain(seed.publicTitle);
    const plain = await titlesAs('viewer', { intrinsic: { field: 'CLASS_ID', operator: 'NOT_EXISTS' } });
    expect(plain).toEqual(expect.arrayContaining([seed.publicTitle, seed.internalTitle]));
    expect(plain).not.toContain(classed.title);
    expect(plain).not.toContain(seed.restrictedTitle);
  });

  it('each result carries every class it has, by id and name: those it states in the order of their names, then those it is of by subclass, marked inferred; a page with none an empty list', async () => {
    const byTitle = new Map((await nodesAs('viewer', { intrinsic: { field: 'BODY', operator: 'EQ', value: 'page' } })).map((n) => [n.title, n.classes]));
    expect(byTitle.get(classed.title)).toEqual([
      { id: childId, name: 'Q Child', inferred: false },
      { id: parentId, name: 'Q Parent', inferred: true },
    ]);
    expect(byTitle.get(twice.title)).toEqual([
      { id: childId, name: 'Q Child', inferred: false },
      { id: otherId, name: 'Q Other', inferred: false },
      { id: parentId, name: 'Q Parent', inferred: true },
    ]);
    expect(byTitle.get(seed.publicTitle)).toEqual([]);
  });

  it('a class condition and a property condition under AND answer only the pages meeting both', async () => {
    expect(await titlesAs('viewer', { and: [isA(parentId), { property: { name: seed.propStatus, operator: 'EQ', value: classed.status } }] })).toEqual([classed.title]);
    expect(await titlesAs('viewer', { and: [isA(parentId), { property: { name: seed.propStatus, operator: 'EQ', value: 'active' } }] })).toEqual([]);
  });
});
