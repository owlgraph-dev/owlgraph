// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { createLinkDocument } from '#lib/features/documents/server.ts';
import { stateRelationship } from '#lib/features/graph/server.ts';
import { createPage } from '#lib/features/pages/server.ts';
import {
  createVocabulary,
  getManualProperties,
  getNodeFieldReport,
  getNodeFields,
  getShape,
  setManualProperties,
  setNodeClasses,
  setShape,
  upsertNodeClass,
  upsertPropertyDefinition,
  upsertRelationshipType,
} from '#lib/features/semantic/server.ts';
import { db } from '#lib/platform/db.server.ts';
import { userOf } from '#tests/integration/users.ts';

// Shapes (docs/features/006-semantic-layer.md, criteria 13 to 17), on terms
// and classes of each test's own.

let admin: SessionUser;
let editorC: SessionUser;
let viewer: SessionUser;
beforeAll(async () => {
  [admin, editorC, viewer] = await Promise.all([userOf('admin'), userOf('editorC'), userOf('viewer')]);
});

let made = 0;
/** A vocabulary of the test's own, with properties and a relationship type in it; their full names. */
async function terms(properties: string[], relationship = 'rel') {
  const prefix = `shp${++made}`;
  await createVocabulary({ prefix, label: { en: `Shapes ${made}` } });
  for (const local of properties) await upsertPropertyDefinition({ localName: local, vocabulary: prefix, label: { en: local.toUpperCase() } });
  const rel = (await upsertRelationshipType({ slug: `${prefix}:${relationship}`, label: { en: 'Related' } })).slug;
  return { p: (local: string) => `${prefix}:${local}`, rel };
}
const cls = async (label: string, parentId: string | null = null) => upsertNodeClass({ slug: `shape-class-${++made}`, label: { en: label }, parentId });
const page = async (visibility: 'public' | 'restricted' = 'public') => createPage(`Shaped ${++made}`, admin, { visibility });
const field = (term: string, required = false, maxCount: number | null = null) => ({ term, required, maxCount });

describe('a shape', () => {
  it('006.13 a class has a shape — properties and relationship types, each required or not, with how many values it may have, in an order — and a kind of body may have one; every document shows the document fields by one', async () => {
    const t = await terms(['phase', 'budget']);
    const project = await cls('Project');
    await setShape({ classId: project.id }, [field(t.rel, true, 2), field(t.p('phase'), true, 1), field(t.p('budget'))]);
    expect(await getShape({ classId: project.id })).toEqual([
      { term: t.rel, kind: 'relationship', label: { en: 'Related' }, required: true, maxCount: 2 },
      { term: t.p('phase'), kind: 'property', label: { en: 'PHASE' }, required: true, maxCount: 1 },
      { term: t.p('budget'), kind: 'property', label: { en: 'BUDGET' }, required: false, maxCount: null },
    ]);

    await setShape({ body: 'collection' }, [field(t.p('phase'))]);
    expect((await getShape({ body: 'collection' })).map((f) => f.term)).toEqual([t.p('phase')]);
    await setShape({ body: 'collection' }, []);

    // A new document, with no class, is offered the document fields by its kind's shape.
    const doc = await createLinkDocument({ url: 'https://example.org/shaped', title: `Shaped document ${made}`, createdBy: admin.id, user: admin });
    const offered = (await getNodeFields(doc.id, admin))!;
    expect(offered.classes).toEqual([]);
    expect(offered.fields.map((f) => [f.name, f.from.classId, f.from.label])).toEqual(
      (await getShape({ body: 'document' })).map((f) => [f.term, null, 'Document'])
    );
    expect(offered.fields.map((f) => f.name)).toEqual(expect.arrayContaining(['documents:author', 'documents:source', 'documents:description', 'documents:abstract']));
  });

  it('006.14 a node is offered the fields of every class it has, of each of their ancestors and of its kind of body, a field several shapes name once, with the strictest of them', async () => {
    const t = await terms(['a', 'b', 'c']);
    const parent = await cls('Parent');
    const alpha = await cls('Alpha', parent.id);
    const beta = await cls('Beta');
    await setShape({ classId: parent.id }, [field(t.p('a'), false, 3)]);
    await setShape({ classId: alpha.id }, [field(t.p('b')), field(t.p('a'), true)]);
    await setShape({ classId: beta.id }, [field(t.p('c')), field(t.p('a'), false, 1), field('documents:author', true)]);
    const doc = await createLinkDocument({ url: 'https://example.org/union', title: `Union ${made}`, createdBy: admin.id, user: admin });
    await setNodeClasses(doc.id, [beta.id, alpha.id]);

    const offered = (await getNodeFields(doc.id, admin))!;
    expect(offered.classes.map((c) => c.label)).toEqual(['Alpha', 'Beta']);
    const documentFields = (await getShape({ body: 'document' })).map((f) => f.term).filter((term) => term !== 'documents:author');
    expect(offered.fields.map((f) => [f.name, f.from.label, f.required, f.maxCount])).toEqual([
      [t.p('b'), 'Alpha', false, null],
      [t.p('a'), 'Alpha', true, 1],
      [t.p('c'), 'Beta', false, null],
      ['documents:author', 'Beta', true, null],
      ...documentFields.map((term) => [term, 'Document', false, null]),
    ]);
  });
});

describe('what falls short', () => {
  it('006.15 a node that lacks a required field, or holds more values than a field allows, is saved all the same, and what falls short is reported to whoever may change it', async () => {
    const t = await terms(['needed', 'single']);
    const shaped = await cls('Shaped');
    await setShape({ classId: shaped.id }, [field(t.p('needed'), true), field(t.p('single'), false, 1), field(t.rel, true)]);
    const node = await page();
    await setNodeClasses(node.id, [shaped.id]);
    await setManualProperties(node.id, [
      { name: t.p('single'), value: 'one' },
      { name: t.p('single'), value: 'two' },
    ]);

    expect(await getManualProperties(node.id)).toEqual([
      { name: t.p('single'), value: 'one' },
      { name: t.p('single'), value: 'two' },
    ]);
    const report = [
      { name: t.p('needed'), label: 'NEEDED', problem: 'missing', count: 0, max: null },
      { name: t.p('single'), label: 'SINGLE', problem: 'too_many', count: 2, max: 1 },
      { name: t.rel, label: 'Related', problem: 'missing', count: 0, max: null },
    ];
    expect(await getNodeFieldReport(node.id, editorC)).toEqual(report);
    expect(await getNodeFieldReport(node.id, admin)).toEqual(report);
    // A viewer reads the node and may not change it: no report.
    expect(await getNodeFieldReport(node.id, viewer)).toBeNull();

    // Met, nothing is reported.
    const other = await page();
    await stateRelationship(admin, { sourceId: node.id, targetId: other.id, relationshipType: t.rel });
    await setManualProperties(node.id, [
      { name: t.p('needed'), value: 'here' },
      { name: t.p('single'), value: 'one' },
    ]);
    expect(await getNodeFieldReport(node.id, editorC)).toEqual([]);
  });

  it('006.16 a report is made from what its reader may read: a relationship to a node, or a value stated by a body, they may not read counts as absent for them', async () => {
    const t = await terms(['stated']);
    const shaped = await cls('Read');
    await setShape({ classId: shaped.id }, [field(t.rel, true), field(t.p('stated'), true)]);
    const node = await page();
    await setNodeClasses(node.id, [shaped.id]);
    const [hiddenTarget, hiddenBody] = [await page('restricted'), await page('restricted')];
    await stateRelationship(admin, { sourceId: node.id, targetId: hiddenTarget.id, relationshipType: t.rel });
    await db`insert into node_properties (node_id, name, value, origin_node_id) values (${node.id}, ${t.p('stated')}, 'by a body', ${hiddenBody.id})`;

    expect((await getNodeFieldReport(node.id, editorC))!.map((s) => [s.name, s.problem])).toEqual([
      [t.rel, 'missing'],
      [t.p('stated'), 'missing'],
    ]);
    const forEditor = (await getNodeFields(node.id, editorC))!.fields;
    expect(forEditor.find((f) => f.name === t.rel)?.related).toEqual([]);
    expect(forEditor.find((f) => f.name === t.p('stated'))?.elsewhere).toEqual([]);

    expect(await getNodeFieldReport(node.id, admin)).toEqual([]);
    const forAdmin = (await getNodeFields(node.id, admin))!.fields;
    expect(forAdmin.find((f) => f.name === t.rel)?.related.map((r) => r.id)).toEqual([hiddenTarget.id]);
    expect(forAdmin.find((f) => f.name === t.p('stated'))?.elsewhere).toEqual(['by a body']);
  });

  it('006.17 changing a shape changes what is offered and reported from then on, and changes no node and deletes no value', async () => {
    const t = await terms(['kept', 'dropped']);
    const shaped = await cls('Changing');
    await setShape({ classId: shaped.id }, [field(t.p('kept')), field(t.p('dropped'))]);
    const node = await page();
    await setNodeClasses(node.id, [shaped.id]);
    await setManualProperties(node.id, [{ name: t.p('dropped'), value: 'still here' }]);
    const before = {
      node: (await db`select updated_at from nodes where id = ${node.id}`)[0],
      values: await db`select name, value, origin_node_id from node_properties where node_id = ${node.id} order by name, value`,
    };
    expect(await getNodeFieldReport(node.id, admin)).toEqual([]);

    await setShape({ classId: shaped.id }, [field(t.p('kept'), true)]);
    expect((await getNodeFields(node.id, admin))!.fields.map((f) => f.name)).toEqual([t.p('kept')]);
    expect((await getNodeFieldReport(node.id, admin))!.map((s) => [s.name, s.problem])).toEqual([[t.p('kept'), 'missing']]);
    expect((await db`select updated_at from nodes where id = ${node.id}`)[0]).toEqual(before.node);
    expect(await db`select name, value, origin_node_id from node_properties where node_id = ${node.id} order by name, value`).toEqual(before.values);
  });
});
