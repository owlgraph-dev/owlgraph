// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { graphql } from 'graphql';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { getGraph, getLocalGraph, stateRelationship } from '#lib/features/graph/server.ts';
import { createPage } from '#lib/features/pages/server.ts';
import type { NodeFilterInput, WireNodeFilter } from '#lib/features/query/index.ts';
import { countNodes, getNodes, schema, traverse } from '#lib/features/query/server.ts';
import {
  classesOfReadableNodes,
  createVocabulary,
  getNodeClassRefs,
  getNodeFieldReport,
  getNodeFields,
  listClassIdsInUse,
  setManualProperties,
  setNodeClasses,
  setShape,
  upsertNodeClass,
  upsertPropertyDefinition,
  upsertRelationshipType,
} from '#lib/features/semantic/server.ts';
import type { ClassGround } from '#lib/features/semantic/index.ts';
import { db } from '#lib/platform/db.server.ts';
import { connectAs, jsonOf } from '#tests/integration/mcp.ts';
import { userOf } from '#tests/integration/users.ts';

// Classes from domains and ranges, for the viewer
// (docs/features/006-semantic-layer.md, criteria 21, 25 and 26, and the
// inferred halves of 9, 14 and 22), on terms and classes of each test's own.

let admin: SessionUser;
let editorC: SessionUser;
let viewer: SessionUser;
beforeAll(async () => {
  [admin, editorC, viewer] = await Promise.all([userOf('admin'), userOf('editorC'), userOf('viewer')]);
});

let made = 0;
/** A vocabulary of the test's own; its prefix. */
async function vocabulary() {
  const prefix = `dr${++made}`;
  await createVocabulary({ prefix, label: { en: `Domains and ranges ${made}` } });
  return prefix;
}
const cls = async (label: string, parentId: string | null = null) => upsertNodeClass({ slug: `dr-class-${++made}`, label: { en: `${label} ${made}` }, parentId });
const page = async (visibility: 'public' | 'restricted' = 'public') => createPage(`Inferring ${++made}`, admin, { visibility });
const pages = async (n: number) => {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await page());
  return out;
};

/** The classes a node is of by inference for `who`, each with what it follows from. */
const inferred = async (nodeId: string, who: SessionUser | null): Promise<Record<string, ClassGround[]>> =>
  Object.fromEntries((await getNodeClassRefs(nodeId, { inferred: true, viewer: who })).filter((c) => c.inferredFrom).map((c) => [c.id, c.inferredFrom!]));
const classIs = (value: string, operator: 'eq' | 'neq' = 'eq', classMatch?: 'exact'): NodeFilterInput =>
  ({ intrinsic: { field: 'classId', operator, value, ...(classMatch ? { classMatch } : {}) } }) as NodeFilterInput;
const wireClassIs = (value: string): WireNodeFilter => ({ intrinsic: { field: 'CLASS_ID', operator: 'EQ', value } });
const among = (hits: { id: string }[], ids: string[]) => hits.map((h) => h.id).filter((id) => ids.includes(id)).sort();
const sorted = (...ids: string[]) => [...ids].sort();

describe('a class from a domain or a range', () => {
  it('006.21 a value of a property whose domain infers a class, and a relationship whose domain or range does, give the node that class and its ancestors, through a term below them too; a suggestion and a property on an edge give none', async () => {
    const v = await vocabulary();
    const agent = await cls('Agent');
    const person = await cls('Person', agent.id);
    const work = await cls('Work');
    await upsertPropertyDefinition({ localName: 'born', vocabulary: v, domainClassId: person.id, domainInfers: true });
    await upsertPropertyDefinition({ localName: 'baptised', vocabulary: v, parent: `${v}:born` });
    await upsertPropertyDefinition({ localName: 'genre', vocabulary: v, domainClassId: work.id });
    await upsertRelationshipType({ slug: `${v}:created`, domainClassId: person.id, domainInfers: true, rangeClassId: work.id, rangeInfers: true });
    await upsertRelationshipType({ slug: `${v}:painted`, parent: `${v}:created` });
    await upsertRelationshipType({ slug: `${v}:mentions`, rangeClassId: work.id });
    const [ada, bea, carl, picture, book, quoting, quoted] = await pages(7);
    await setManualProperties(ada.id, [{ name: `${v}:born`, value: '1815' }]);
    await setManualProperties(bea.id, [{ name: `${v}:baptised`, value: '1820' }]);
    await setManualProperties(book.id, [{ name: `${v}:genre`, value: 'novel' }]);
    await stateRelationship(admin, { sourceId: carl.id, targetId: picture.id, relationshipType: `${v}:painted` });
    // A suggested range, and a property whose domain infers carried on an edge.
    await stateRelationship(admin, { sourceId: quoting.id, targetId: quoted.id, relationshipType: `${v}:mentions`, properties: [{ name: `${v}:born`, value: '1900' }] });

    const fromPerson: ClassGround = { kind: 'class', classId: person.id };
    expect(await inferred(ada.id, admin)).toEqual({ [person.id]: [{ kind: 'property', name: `${v}:born` }], [agent.id]: [fromPerson] });
    expect(await inferred(bea.id, admin)).toEqual({ [person.id]: [{ kind: 'property', name: `${v}:baptised` }], [agent.id]: [fromPerson] });
    expect(await inferred(carl.id, admin)).toEqual({ [person.id]: [{ kind: 'relationship', type: `${v}:painted`, end: 'source' }], [agent.id]: [fromPerson] });
    expect(await inferred(picture.id, admin)).toEqual({ [work.id]: [{ kind: 'relationship', type: `${v}:painted`, end: 'target' }] });
    for (const node of [book, quoting, quoted]) expect(await inferred(node.id, admin)).toEqual({});

    const all = [ada, bea, carl, picture, book, quoting, quoted].map((n) => n.id);
    const found = async (filter: NodeFilterInput) => among(await getNodes(admin, { filter, first: 50 }), all);
    expect(await found(classIs(agent.id))).toEqual(sorted(ada.id, bea.id, carl.id));
    expect(await found(classIs(person.id, 'eq', 'exact'))).toEqual(sorted(ada.id, bea.id, carl.id));
    expect(await found(classIs(agent.id, 'eq', 'exact'))).toEqual([]);
    expect(await found(classIs(work.id))).toEqual([picture.id]);
  });

  it('006.9 an inferred class is marked with what it follows from: a property, a relationship and its end, or a class below it, in the API, an agent’s tools and a node’s fields', async () => {
    const v = await vocabulary();
    const agent = await cls('Agent');
    const person = await cls('Person', agent.id);
    await upsertPropertyDefinition({ localName: 'born', vocabulary: v, label: { en: 'Born' }, domainClassId: person.id, domainInfers: true });
    const ada = await page();
    await setManualProperties(ada.id, [{ name: `${v}:born`, value: '1815' }]);

    const res = await graphql({
      schema,
      source: `query($filter: NodeFilter!) { nodes(filter: $filter) { id classes { id inferred inferredFrom { kind classId property relationshipType end } } } }`,
      variableValues: { filter: { intrinsic: { field: 'CLASS_ID', operator: 'EQ', value: agent.id } } },
      contextValue: { user: admin },
    });
    expect(res.errors).toBeUndefined();
    const hit = (res.data as { nodes: { id: string; classes: unknown[] }[] }).nodes.find((n) => n.id === ada.id)!;
    expect(hit.classes).toEqual([
      { id: agent.id, inferred: true, inferredFrom: [{ kind: 'CLASS', classId: person.id, property: null, relationshipType: null, end: null }] },
      { id: person.id, inferred: true, inferredFrom: [{ kind: 'PROPERTY', classId: null, property: `${v}:born`, relationshipType: null, end: null }] },
    ]);

    const agentTools = await connectAs('admin');
    const got = jsonOf<{ classes: { id: string; inferred: boolean; inferredFrom?: unknown[] }[] }>(await agentTools.callTool({ name: 'get_page', arguments: { pageId: ada.id } }));
    expect(got.classes.map((c) => [c.id, c.inferred, c.inferredFrom])).toEqual([
      [agent.id, true, [{ kind: 'class', classId: person.id }]],
      [person.id, true, [{ kind: 'property', name: `${v}:born` }]],
    ]);

    const fields = (await getNodeFields(ada.id, admin))!;
    expect(fields.classes).toEqual([]);
    expect(fields.inferredClasses.map((c) => [c.id, c.from])).toEqual([
      [agent.id, [{ kind: 'class', classId: person.id, label: person.label.en }]],
      [person.id, [{ kind: 'property', name: `${v}:born`, label: 'Born' }]],
    ]);
  });

  it('006.14 a node is offered the fields of a class it has by a domain or a range and of its ancestors, after those of the classes it states', async () => {
    const v = await vocabulary();
    for (const local of ['topic', 'alias']) await upsertPropertyDefinition({ localName: local, vocabulary: v });
    const agent = await cls('Agent');
    const person = await cls('Person', agent.id);
    const subject = await cls('Subject');
    await upsertPropertyDefinition({ localName: 'born', vocabulary: v, domainClassId: person.id, domainInfers: true });
    await setShape({ classId: subject.id }, [{ term: `${v}:topic`, required: false, maxCount: null }]);
    await setShape({ classId: person.id }, [{ term: `${v}:born`, required: true, maxCount: 1 }]);
    await setShape({ classId: agent.id }, [{ term: `${v}:alias`, required: false, maxCount: null }]);
    const ada = await page();
    await setNodeClasses(ada.id, [subject.id]);
    await setManualProperties(ada.id, [{ name: `${v}:born`, value: '1815' }]);

    const offered = (await getNodeFields(ada.id, admin))!;
    const own = offered.fields.filter((f) => f.name.startsWith(`${v}:`));
    expect(own.map((f) => [f.name, f.from.classId])).toEqual([
      [`${v}:topic`, subject.id],
      [`${v}:born`, person.id],
      [`${v}:alias`, agent.id],
    ]);
    expect((await getNodeFieldReport(ada.id, admin))!.filter((s) => s.name.startsWith(`${v}:`))).toEqual([]);
  });
});

describe('for the viewer', () => {
  it('006.25 a node that is of a class only by the range of a relationship from a node the viewer may not read, or by a value a body they may not read stated, is not of that class for them', async () => {
    const v = await vocabulary();
    const work = await cls('Work');
    await upsertRelationshipType({ slug: `${v}:wrote`, rangeClassId: work.id, rangeInfers: true });
    await upsertPropertyDefinition({ localName: 'isbn', vocabulary: v, domainClassId: work.id, domainInfers: true });
    const hidden = await page('restricted');
    const [book, novel] = await pages(2);
    await stateRelationship(admin, { sourceId: hidden.id, targetId: book.id, relationshipType: `${v}:wrote` });
    await db`insert into node_properties (node_id, name, value, origin_node_id) values (${novel.id}, ${`${v}:isbn`}, '978-0', ${hidden.id})`;

    for (const [who, label, reads] of [
      [editorC, 'an editor it is not shared with', false],
      [viewer, 'a viewer', false],
      [null, 'a visitor', false],
      [admin, 'an admin', true],
    ] as const) {
      for (const node of [book, novel]) expect(Object.keys(await inferred(node.id, who)), `${label}: its classes`).toEqual(reads ? [work.id] : []);
      expect(among(await getNodes(who, { filter: classIs(work.id), first: 50 }), [book.id, novel.id]), `${label}: a condition`).toEqual(reads ? sorted(book.id, novel.id) : []);
      expect(await countNodes(who, { filter: wireClassIs(work.id) }), `${label}: a count`).toBe(reads ? 2 : 0);
    }
  });

  it('006.26 what a viewer may not read changes nothing they observe: classes, offered fields, every class condition, counts, a traversal, a report, the class picker, the graph and the pickers’ order answer alike', async () => {
    const v = await vocabulary();
    const work = await cls('Work');
    await upsertPropertyDefinition({ localName: 'pages', vocabulary: v });
    await upsertRelationshipType({ slug: `${v}:wrote`, rangeClassId: work.id, rangeInfers: true });
    await upsertRelationshipType({ slug: `${v}:cites` });
    await setShape({ classId: work.id }, [{ term: `${v}:pages`, required: true, maxCount: null }]);
    const hidden = await page('restricted');
    const [book, start] = await pages(2);
    await stateRelationship(admin, { sourceId: hidden.id, targetId: book.id, relationshipType: `${v}:wrote` });
    await stateRelationship(admin, { sourceId: start.id, targetId: book.id, relationshipType: `${v}:cites` });

    for (const [who, label, reads] of [
      [editorC, 'an editor it is not shared with', false],
      [admin, 'an admin', true],
    ] as const) {
      const is = (expected: boolean, what: string) => (actual: unknown) => expect(actual, `${label}: ${what}`).toBe(expected);
      is(reads, 'its classes')((await getNodeClassRefs(book.id, { inferred: true, viewer: who })).some((c) => c.id === work.id));
      is(reads, 'its fields')((await getNodeFields(book.id, who))?.fields.some((f) => f.name === `${v}:pages`) ?? false);
      is(reads, 'its report')((await getNodeFieldReport(book.id, who))!.some((s) => s.name === `${v}:pages`));
      const matches = async (filter: NodeFilterInput) => (await getNodes(who, { filter, first: 50 })).some((n) => n.id === book.id);
      is(reads, 'is a')(await matches(classIs(work.id)));
      is(reads, 'is exactly')(await matches(classIs(work.id, 'eq', 'exact')));
      is(reads, 'is any of')(await matches({ intrinsic: { field: 'classId', operator: 'in', values: [work.id] } } as NodeFilterInput));
      is(!reads, 'is not a')(await matches(classIs(work.id, 'neq')));
      is(reads, 'has a class')(await matches({ intrinsic: { field: 'classId', operator: 'exists' } } as NodeFilterInput));
      is(!reads, 'has no class')(await matches({ intrinsic: { field: 'classId', operator: 'notExists' } } as NodeFilterInput));
      expect(await countNodes(who, { filter: wireClassIs(work.id) }), `${label}: a count`).toBe(reads ? 1 : 0);
      const walked = await traverse(who, {
        query: { start: { nodeIds: [start.id] }, steps: [{ edge: { type: `${v}:cites`, direction: 'outgoing' }, targetFilter: classIs(work.id), repeat: 1 }] },
        first: 20,
        offset: 0,
      });
      is(reads, 'a traversal’s target filter')(walked.some((n) => n.id === book.id));
      is(reads, 'the class picker')((await listClassIdsInUse(who)).has(work.id));
      is(reads, 'the graph')((await getGraph(who)).nodes.find((n) => n.id === book.id)!.classIds.includes(work.id));
      is(reads, 'the local graph')((await getLocalGraph(start.id, who)).nodes.find((n) => n.id === book.id)!.classIds.includes(work.id));
      is(reads, 'the pickers’ order')((await classesOfReadableNodes(who, [book.id])).get(book.id)!.has(work.id));
    }
  });

  it('006.22 a class from a domain or a range counts in a condition, a traversal, a count and a shape, and a query can ask for what is stated alone', async () => {
    const v = await vocabulary();
    const work = await cls('Work');
    await upsertPropertyDefinition({ localName: 'isbn', vocabulary: v, domainClassId: work.id, domainInfers: true });
    await upsertRelationshipType({ slug: `${v}:cites` });
    const [book, start] = await pages(2);
    await setManualProperties(book.id, [{ name: `${v}:isbn`, value: '978-1' }]);
    await stateRelationship(admin, { sourceId: start.id, targetId: book.id, relationshipType: `${v}:cites` });

    const step = (inference: boolean) =>
      traverse(admin, {
        query: { start: { nodeIds: [start.id] }, steps: [{ edge: { type: `${v}:cites`, direction: 'outgoing' }, targetFilter: classIs(work.id), repeat: 1 }] },
        first: 20,
        offset: 0,
        inference,
      });
    expect(among(await getNodes(admin, { filter: classIs(work.id), first: 50 }), [book.id])).toEqual([book.id]);
    expect(among(await getNodes(admin, { filter: classIs(work.id), first: 50, inference: false }), [book.id])).toEqual([]);
    expect(among(await step(true), [book.id])).toEqual([book.id]);
    expect(among(await step(false), [book.id])).toEqual([]);
    expect(await countNodes(admin, { filter: wireClassIs(work.id) })).toBe(1);
    // Each answer says which class is inferred; stated alone, the book has none.
    const [hit] = (await getNodes(admin, { filter: classIs(work.id), first: 50 })).filter((n) => n.id === book.id);
    expect(hit.classes.map((c) => [c.id, !!c.inferredFrom])).toEqual([[work.id, true]]);
    const walk = (inference: boolean) =>
      traverse(admin, { query: { start: { nodeIds: [start.id] }, steps: [{ edge: { type: `${v}:cites`, direction: 'outgoing' }, repeat: 1 }] }, first: 20, offset: 0, inference });
    expect((await walk(true)).find((n) => n.id === book.id)!.classes.map((c) => c.id)).toEqual([work.id]);
    expect((await walk(false)).find((n) => n.id === book.id)!.classes).toEqual([]);
  });
});
