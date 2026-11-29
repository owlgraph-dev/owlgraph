// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { addMember, createCollection } from '#lib/features/collections/server.ts';
import { createLinkDocument } from '#lib/features/documents/server.ts';
import { getGraph, getLocalGraph, getNodeRelationships, relationshipGroups, removeRelationship, stateRelationship } from '#lib/features/graph/server.ts';
import { createPage, deletePage, getPage, saveDoc } from '#lib/features/pages/server.ts';
import { getNodes, traverse } from '#lib/features/query/server.ts';
import {
  getNodeClassRefs,
  getNodeProperties,
  listPropertyNames,
  setManualProperties,
  setNodeClasses,
  upsertNodeClass,
  upsertPropertyDefinition,
  upsertRelationshipType,
} from '#lib/features/semantic/server.ts';
import { db } from '#lib/platform/db.server.ts';
import { userOf } from '#tests/integration/users.ts';

// Where every statement comes from (docs/features/006-semantic-layer.md,
// criteria 24 and 28 to 33): stated directly, or by the body of a node.

let admin: SessionUser;
let editorA: SessionUser;
let editorC: SessionUser;
let viewer: SessionUser;
beforeAll(async () => {
  [admin, editorA, editorC, viewer] = await Promise.all([userOf('admin'), userOf('editorA'), userOf('editorC'), userOf('viewer')]);
  // A relationship's properties are shown by their definitions.
  await upsertPropertyDefinition({ localName: 'year', vocabulary: 'core', datatype: 'number' });
});

let made = 0;
const page = async (title: string, visibility: 'public' | 'restricted' = 'public') => createPage(`${title} ${++made}`, admin, { visibility });
const relationshipType = async () => (await upsertRelationshipType({ slug: `origin-type-${++made}`, label: { en: `Origin type ${made}` } })).slug;
const BODY = (nodeId: string, plugin: string | null = null) => ({ kind: 'body' as const, nodeId, plugin });
const DIRECT = { kind: 'direct' as const };

/** A page's content stating a typed link to `targetId`, with a year on it, and a value. */
const stating = (targetId: string, type: string, value = { name: 'core:status', value: 'open' }) => ({
  type: 'doc',
  content: [
    { type: 'quickLink', attrs: { blockId: 'link', refType: 'page', targetPageId: targetId, label: 'Link', relationshipType: type, properties: { 'core:year': '2024' } } },
    { type: 'paragraph', content: [{ type: 'text', text: value.value, marks: [{ type: 'semanticProperty', attrs: { propName: value.name } }] }] },
  ],
});
const originsOf = async (user: SessionUser | null, nodeId: string, type: string) =>
  (await getNodeRelationships(user, nodeId, { type, direction: 'outgoing' })).map((r) => [r.node.id, r.statements.map((s) => s.origin)]);

describe('where a statement comes from', () => {
  it('006.28 every statement says where it comes from: stated directly, or by the body of a node, with the plugin its kind of body comes from', async () => {
    const type = await relationshipType();
    const [source, target, other] = [await page('Source'), await page('Target'), await page('Other')];
    await saveDoc(source.id, stating(target.id, type));
    await setManualProperties(source.id, [{ name: 'core:owner', value: 'Ada' }]);
    await stateRelationship(admin, { sourceId: source.id, targetId: other.id, relationshipType: type });
    const topic = await upsertNodeClass({ slug: `origin-topic-${++made}`, label: { en: 'Topic' } });
    await setNodeClasses(source.id, [topic.id]);

    expect(await getNodeProperties(source.id, admin)).toEqual(
      expect.arrayContaining([
        { name: 'core:status', value: 'open', origins: [BODY(source.id)] },
        { name: 'core:owner', value: 'Ada', origins: [DIRECT] },
      ])
    );
    expect(await originsOf(admin, source.id, type)).toEqual(expect.arrayContaining([[target.id, [BODY(source.id)]], [other.id, [DIRECT]]]));
    expect((await getNodeClassRefs(source.id)).map((c) => c.origins)).toEqual([[DIRECT]]);

    // A mirrored collection's members are stated by its body, its plugin's.
    const mirrored = await createCollection({ title: `Mirrored ${++made}`, createdBy: admin.id, user: admin, plugin: 'mirror-example', sourceRef: { path: '/Shared' } });
    const file = await createLinkDocument({ url: 'https://example.org/file', title: `File ${made}`, createdBy: admin.id, user: admin });
    await db.begin((sql) => addMember(sql, mirrored.id, file.id, BODY(mirrored.id, 'mirror-example')));
    expect(await originsOf(admin, mirrored.id, 'contains')).toEqual([[file.id, [BODY(mirrored.id, 'mirror-example')]]]);
  });

  it('006.29 whoever may change a node states a relationship from it to a node they may read, with its properties, changes and removes it, writing no content', async () => {
    const type = await relationshipType();
    const source = await createPage(`Plain ${++made}`, editorA, { visibility: 'public' });
    const target = await page('Target');
    const content = async () => ({
      doc: (await getPage(source.id))!.doc,
      versions: (await db<{ n: number }[]>`select count(*)::int as n from node_versions where node_id = ${source.id}`)[0].n,
    });
    const before = await content();
    const stated = () => getNodeRelationships(editorA, source.id, { type });

    await stateRelationship(editorA, { sourceId: source.id, targetId: target.id, relationshipType: type, properties: [{ name: 'core:year', value: '2024' }] });
    expect((await stated()).map((r) => r.statements)).toEqual([[{ origin: DIRECT, properties: [expect.objectContaining({ name: 'core:year', value: '2024' })], statedAs: type, backwards: false }]]);
    await stateRelationship(editorA, { sourceId: source.id, targetId: target.id, relationshipType: type, properties: [{ name: 'core:year', value: '2025' }] });
    expect((await stated()).map((r) => r.statements)).toEqual([[{ origin: DIRECT, properties: [expect.objectContaining({ name: 'core:year', value: '2025' })], statedAs: type, backwards: false }]]);
    await removeRelationship(editorA, { sourceId: source.id, targetId: target.id, relationshipType: type });
    expect(await stated()).toEqual([]);
    expect(await content()).toEqual(before);

    // A viewer changes no node; a node the asker may not read is one that does not exist.
    const hidden = await page('Hidden', 'restricted');
    await expect(stateRelationship(viewer, { sourceId: source.id, targetId: target.id, relationshipType: type })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(stateRelationship(editorC, { sourceId: hidden.id, targetId: target.id, relationshipType: type })).rejects.toMatchObject({ code: 'not_found' });
    await expect(stateRelationship(editorA, { sourceId: source.id, targetId: hidden.id, relationshipType: type })).rejects.toMatchObject({ code: 'target_not_found' });
    expect(await stated()).toEqual([]);
  });

  it('006.30 saving a body replaces what that body stated and nothing else, and deleting its node removes what it stated', async () => {
    const type = await relationshipType();
    const [source, target] = [await page('Source'), await page('Target')];
    await saveDoc(source.id, stating(target.id, type));
    // The same relationship and value directly, beside the body's.
    await stateRelationship(admin, { sourceId: source.id, targetId: target.id, relationshipType: type });
    await setManualProperties(source.id, [{ name: 'core:status', value: 'open' }]);

    await saveDoc(source.id, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nothing stated any more.' }] }] });
    expect(await originsOf(admin, source.id, type)).toEqual([[target.id, [DIRECT]]]);
    expect(await getNodeProperties(source.id, admin)).toEqual([{ name: 'core:status', value: 'open', origins: [DIRECT] }]);

    // A body may state what is about other nodes; deleting its node takes all of it.
    const [a, b, model] = [await page('A'), await page('B'), await page('Model')];
    await db`insert into edges (source_id, target_id, relationship_type, origin_node_id) values (${a.id}, ${b.id}, ${type}, ${model.id})`;
    await db`insert into node_properties (node_id, name, value, origin_node_id) values (${a.id}, 'core:status', 'modelled', ${model.id})`;
    expect(await originsOf(admin, a.id, type)).toEqual([[b.id, [BODY(model.id)]]]);
    await deletePage(model.id);
    expect(await originsOf(admin, a.id, type)).toEqual([]);
    expect(await getNodeProperties(a.id, admin)).toEqual([]);
  });

  it('006.31 the same relationship or value stated by a body and directly is shown once, with both origins, and every count takes it once', async () => {
    const type = await relationshipType();
    const [source, target] = [await page('Source'), await page('Target')];
    const twice = { name: `core:twice${++made}`, value: 'both' };
    await saveDoc(source.id, stating(target.id, type, twice));
    await stateRelationship(admin, { sourceId: source.id, targetId: target.id, relationshipType: type });
    await setManualProperties(source.id, [twice]);

    expect(await originsOf(admin, source.id, type)).toEqual([[target.id, [DIRECT, BODY(source.id)]]]);
    expect(await getNodeProperties(source.id, admin)).toEqual([{ ...twice, origins: [DIRECT, BODY(source.id)] }]);
    expect((await listPropertyNames(admin)).find((p) => p.name === twice.name)).toEqual({ name: twice.name, count: 1 });
    expect((await relationshipGroups(admin, source.id)).find((g) => g.relationshipType === type)).toMatchObject({ total: 1, nodes: [{ id: target.id }] });
    const drawn = (edges: { source: string; target: string; relationshipType?: string }[]) => edges.filter((e) => e.target === target.id && e.relationshipType === type);
    expect(drawn((await getGraph(admin)).edges)).toHaveLength(1);
    expect(drawn((await getLocalGraph(source.id, admin)).edges)).toHaveLength(1);
    const walked = await traverse(admin, { query: { start: { nodeIds: [source.id] }, steps: [{ edge: { type, direction: 'outgoing' }, repeat: 1 }] }, first: 20, offset: 0 });
    expect(walked.map((n) => n.id)).toEqual([target.id]);
    const found = await getNodes(admin, { filter: { and: [{ edge: { type, direction: 'outgoing' } }, { property: { name: twice.name, operator: 'eq', value: 'both' } }] }, first: 50 });
    expect(found.map((n) => n.id)).toEqual([source.id]);
  });

  it('006.32 changing or removing a body’s statement directly is refused, and the refusal names the body it comes from', async () => {
    const type = await relationshipType();
    const [source, target] = [await page('Source'), await page('Target')];
    await saveDoc(source.id, stating(target.id, type));
    await expect(removeRelationship(admin, { sourceId: source.id, targetId: target.id, relationshipType: type })).rejects.toMatchObject({
      code: 'stated_by_body',
      details: { origin: BODY(source.id) },
    });
    expect(await originsOf(admin, source.id, type)).toEqual([[target.id, [BODY(source.id)]]]);
  });

  it('006.33 when a plugin is gone, what its bodies stated stays, with its origin', async () => {
    // A collection whose plugin no build has any more, as after it was removed.
    const gone = await createCollection({ title: `Gone ${++made}`, createdBy: admin.id, user: admin, plugin: 'gone-plugin', sourceRef: { path: '/' } });
    const member = await page('Member');
    await db.begin((sql) => addMember(sql, gone.id, member.id, BODY(gone.id, 'gone-plugin')));
    await db`insert into node_properties (node_id, name, value, origin_node_id, origin_plugin) values (${member.id}, 'core:status', 'mirrored', ${gone.id}, 'gone-plugin')`;
    // Another body's save is no reason to drop them.
    await saveDoc(member.id, { type: 'doc', content: [] });
    expect(await originsOf(admin, gone.id, 'contains')).toEqual([[member.id, [BODY(gone.id, 'gone-plugin')]]]);
    expect(await getNodeProperties(member.id, admin)).toEqual([{ name: 'core:status', value: 'mirrored', origins: [BODY(gone.id, 'gone-plugin')] }]);
  });
});

describe('a statement, for the viewer', () => {
  it('006.24 a statement is readable to a viewer only if they may read every node it rests on: the node it is about, its other end and the body that stated it', async () => {
    const type = await relationshipType();
    const [a, b] = [await page('A'), await page('B')];
    const [hiddenBody, hiddenEnd] = [await page('Hidden body', 'restricted'), await page('Hidden end', 'restricted')];
    // Between two nodes anyone reads, stated by a body few read; to a node few read, stated directly.
    await db`insert into edges (source_id, target_id, relationship_type, origin_node_id) values (${a.id}, ${b.id}, ${type}, ${hiddenBody.id})`;
    await stateRelationship(admin, { sourceId: a.id, targetId: hiddenEnd.id, relationshipType: type });
    const name = `core:hidden${++made}`;
    await db`insert into node_properties (node_id, name, value, origin_node_id) values (${a.id}, ${name}, 'secret', ${hiddenBody.id})`;

    for (const [who, label, sees] of [
      [editorC, 'an editor it is not shared with', false],
      [null, 'a visitor', false],
      [admin, 'an admin', true],
    ] as const) {
      expect((await getNodeRelationships(who, a.id, { type })).length, label).toBe(sees ? 2 : 0);
      expect((await relationshipGroups(who, a.id)).some((g) => g.relationshipType === type), label).toBe(sees);
      expect((await getGraph(who)).edges.some((e) => e.source === a.id && e.relationshipType === type), label).toBe(sees);
      expect((await getLocalGraph(a.id, who)).edges.some((e) => e.relationshipType === type), label).toBe(sees);
      const walked = await traverse(who, { query: { start: { nodeIds: [a.id] }, steps: [{ edge: { type, direction: 'outgoing' }, repeat: 1 }] }, first: 20, offset: 0 });
      expect(walked.length, label).toBe(sees ? 2 : 0);
      expect((await getNodes(who, { filter: { edge: { type, direction: 'outgoing' } }, first: 50 })).some((n) => n.id === a.id), label).toBe(sees);
      expect((await getNodes(who, { filter: { property: { name, operator: 'eq', value: 'secret' } }, first: 50 })).some((n) => n.id === a.id), label).toBe(sees);
      expect((await getNodeProperties(a.id, who)).some((p) => p.name === name), label).toBe(sees);
      expect((await listPropertyNames(who)).some((p) => p.name === name), label).toBe(sees);
    }
  });
});
