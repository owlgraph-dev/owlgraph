// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { afterAll, describe, expect, it } from 'vitest';
import { createApiToken, createUser } from '#lib/features/auth/server.ts';
import { addMember, createCollection } from '#lib/features/collections/server.ts';
import { createLinkDocument } from '#lib/features/documents/server.ts';
import { createPage, getPage, saveDoc } from '#lib/features/pages/server.ts';
import { upsertPropertyDefinition, upsertRelationshipType } from '#lib/features/semantic/server.ts';
import { db } from '#lib/platform/db.server.ts';
import type { NodeAnswer } from '#lib/shell/api/nodes.server.ts';
import { ORIGIN, call, startApp, type ServedApp } from '#tests/integration/http.ts';

// The public API's relationships (docs/features/004-headless-graph-backend.md,
// criteria 12 to 14; docs/architecture/api.md, "Relationships"). Each test has
// people of its own and calls from an address of its own, so the gate's limits
// per person and per address are never reached.

const app = await startApp();

const PASSWORD = 'e2e-seed-password';
const NOWHERE = '00000000-0000-4000-8000-000000000000';

let made = 0;
const unique = (what: string) => `api-relationships-${what}-${++made}`;

interface Person {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'editor' | 'viewer';
  token: string;
}

async function person(role: Person['role']): Promise<Person> {
  const user = await createUser({ email: `${unique(role)}@test`, name: unique('person'), password: PASSWORD, role });
  const { token } = await createApiToken(user.id, unique('token'));
  return { id: user.id, email: user.email, name: user.name, role, token };
}

interface Relationship {
  type: string;
  typeIri: string;
  label: string;
  node: { id: string; iri: string; title: string; body: string | null; address: string };
  statements: { origin: { kind: 'direct' } | { kind: 'body'; nodeId: string; plugin: string | null }; properties: { name: string; value: string }[] }[];
}

const DIRECT = { kind: 'direct' } as const;
const BODY = (nodeId: string, plugin: string | null = null) => ({ kind: 'body', nodeId, plugin }) as const;
const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string } & Record<string, unknown> }).error;

/** A page's content stating a typed link to `targetId`. */
const linking = (targetId: string, type: string, words = 'Linked from the content.') => ({
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: words }] },
    { type: 'quickLink', attrs: { blockId: 'link', refType: 'page', targetPageId: targetId, label: 'Link', relationshipType: type } },
  ],
});

describe.skipIf(app.skipped)('the public API’s relationships', () => {
  const served = app as ServedApp;
  afterAll(() => served.close());

  const api = (who: Person, from: string, path: string, opts: { method?: string; json?: unknown } = {}) =>
    call(served, `/api/v1${path}`, { from, method: opts.method, json: opts.json, headers: { authorization: `Bearer ${who.token}` } });
  const at = (sourceId: string, type: string, targetId: string) => `/nodes/${sourceId}/relationships/${encodeURIComponent(type)}/${targetId}`;
  const relationshipType = async (label: string) => (await upsertRelationshipType({ slug: unique('type'), label: { en: label } })).slug;
  const property = async () => (await upsertPropertyDefinition({ localName: unique('weight'), vocabulary: 'core', datatype: 'number' })).name;

  it('004.12 a client states a typed relationship with its values, from a node it may write to a node it may read, changes them and removes it', async () => {
    const from = '198.51.100.112';
    const [editor, owner, viewer, stranger] = [await person('editor'), await person('editor'), await person('viewer'), await person('editor')];
    const type = await relationshipType('Supports');
    const weight = await property();
    const source = await createPage('A supporting page', editor);
    const target = await createPage('A supported page', owner);
    const path = at(source.id, type, target.id);

    const stated = await api(editor, from, path, { method: 'PUT', json: { properties: [{ name: weight, value: '2' }] } });
    expect(stated.status).toBe(200);
    const answer = (await stated.json()) as Relationship;
    expect(answer).toEqual({
      type,
      typeIri: `${ORIGIN}/-/vocabulary#${type}`,
      label: 'Supports',
      node: { id: target.id, iri: `${ORIGIN}/-/node/${target.id}`, title: 'A supported page', body: 'page', address: `/${target.slug}` },
      statements: [{ origin: DIRECT, properties: [{ name: weight, value: '2' }] }],
    });
    expect(await (await api(editor, from, path)).json()).toEqual(answer);
    // The node lists it too.
    const node = (await (await api(editor, from, `/nodes/${source.id}`)).json()) as NodeAnswer;
    expect(node.relationships.outgoing.items).toEqual([answer]);

    // Stated again, its values replace those it had.
    const changed = await api(editor, from, path, { method: 'PUT', json: { properties: [{ name: weight, value: '3' }] } });
    expect(((await changed.json()) as Relationship).statements).toEqual([{ origin: DIRECT, properties: [{ name: weight, value: '3' }] }]);
    const emptied = await api(editor, from, path, { method: 'PUT', json: {} });
    expect(((await emptied.json()) as Relationship).statements).toEqual([{ origin: DIRECT, properties: [] }]);

    const removed = await api(editor, from, path, { method: 'DELETE' });
    expect(removed.status).toBe(204);
    expect(await removed.text()).toBe('');
    const gone = await api(editor, from, path);
    expect(gone.status).toBe(404);
    expect((await errorOf(gone)).code).toBe('relationship_not_found');
    const again = await api(editor, from, path, { method: 'DELETE' });
    expect(again.status).toBe(404);
    expect((await errorOf(again)).code).toBe('relationship_not_found');

    // From a node they may write, to a node they may read, of a type there is.
    const hidden = await createPage('A hidden page', owner, { visibility: 'restricted' });
    const nowhere = await api(stranger, from, at(NOWHERE, type, target.id), { method: 'PUT', json: {} });
    expect(nowhere.status).toBe(404);
    const notFound = await nowhere.json();
    for (const [label, who, address, status, code] of [
      ['a viewer', viewer, path, 403, 'forbidden'],
      ['from a node they may not read', stranger, at(hidden.id, type, target.id), 404, 'not_found'],
      ['to a node they may not read', editor, at(source.id, type, hidden.id), 404, 'target_not_found'],
      ['to a node there is not', editor, at(source.id, type, NOWHERE), 404, 'target_not_found'],
      ['to itself', editor, at(source.id, type, source.id), 400, 'self_relationship'],
      ['of a type there is not', editor, at(source.id, unique('no-such-type'), target.id), 404, 'relationship_type_not_found'],
      ['a collection’s membership', editor, at(source.id, 'contains', target.id), 400, 'relationship_type_reserved'],
    ] as const) {
      const res = await api(who, from, address, { method: 'PUT', json: {} });
      expect(res.status, label).toBe(status);
      const body = await res.json();
      expect(body.error.code, label).toBe(code);
      if (code === 'not_found') expect(body, label).toEqual(notFound);
    }
    expect(await db`select 1 from edges where relationship_type = ${type}`).toHaveLength(0);

    // An inverse name is no type of its own here: the relationship is read from where it starts.
    const inverse = unique('supported-by');
    await upsertRelationshipType({ slug: type, inverseName: inverse });
    await api(editor, from, path, { method: 'PUT', json: {} });
    const backwards = await api(editor, from, at(target.id, inverse, source.id));
    expect(backwards.status).toBe(404);
    expect((await errorOf(backwards)).code).toBe('relationship_type_not_found');
  });

  it('004.13 saving a body never changes or removes a relationship stated directly, and removing one directly never changes a body', async () => {
    const from = '198.51.100.113';
    const editor = await person('editor');
    const type = await relationshipType('Cites');
    const weight = await property();
    const [page, cited] = [await createPage('A citing page', editor), await createPage('A cited page', editor)];
    const path = at(page.id, type, cited.id);
    const read = async () => (await (await api(editor, from, path)).json()) as Relationship;

    // Stated by the body and directly, with a value; the body then says nothing of it.
    await saveDoc(page.id, linking(cited.id, type));
    expect((await api(editor, from, path, { method: 'PUT', json: { properties: [{ name: weight, value: '5' }] } })).status).toBe(200);
    await saveDoc(page.id, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'It cites nothing now.' }] }] });
    expect((await read()).statements).toEqual([{ origin: DIRECT, properties: [{ name: weight, value: '5' }] }]);

    // Removing the direct statement leaves the body as it was, and what it states.
    await saveDoc(page.id, linking(cited.id, type, 'It cites again.'));
    const body = async () => ({
      doc: (await getPage(page.id))!.doc,
      versions: (await db<{ n: number }[]>`select count(*)::int as n from node_versions where node_id = ${page.id}`)[0].n,
    });
    const before = await body();
    expect((await api(editor, from, path, { method: 'DELETE' })).status).toBe(204);
    expect(await body()).toEqual(before);
    expect((await read()).statements).toEqual([{ origin: BODY(page.id), properties: [] }]);

    // What only the body states is not removed directly: the refusal names the body.
    const refused = await api(editor, from, path, { method: 'DELETE' });
    expect(refused.status).toBe(409);
    expect(await errorOf(refused)).toMatchObject({ code: 'stated_by_body', origin: BODY(page.id) });
    expect(await body()).toEqual(before);
    expect((await read()).statements).toEqual([{ origin: BODY(page.id), properties: [] }]);
  });

  it('004.14 every relationship says where it comes from, directly or by the body of a node and which, and one stated more than once is returned once with each origin', async () => {
    const from = '198.51.100.114';
    const editor = await person('editor');
    const type = await relationshipType('Mentions');
    const [page, mentioned] = [await createPage('A mentioning page', editor), await createPage('A mentioned page', editor)];
    const path = at(page.id, type, mentioned.id);

    await saveDoc(page.id, linking(mentioned.id, type));
    const stated = (await (await api(editor, from, path, { method: 'PUT', json: {} })).json()) as Relationship;
    const both = [
      { origin: DIRECT, properties: [] },
      { origin: BODY(page.id), properties: [] },
    ];
    expect(stated.statements).toEqual(both);
    expect(((await (await api(editor, from, path)).json()) as Relationship).statements).toEqual(both);

    // Once, both ways round, in the nodes' answers and their counts.
    const source = (await (await api(editor, from, `/nodes/${page.id}`)).json()) as NodeAnswer;
    expect(source.relationships.outgoing).toEqual({ total: 1, items: [expect.objectContaining({ type, node: expect.objectContaining({ id: mentioned.id }), statements: both })] });
    const target = (await (await api(editor, from, `/nodes/${mentioned.id}`)).json()) as NodeAnswer;
    expect(target.relationships.incoming).toEqual({ total: 1, items: [expect.objectContaining({ type, node: expect.objectContaining({ id: page.id }), statements: both })] });

    // Stated by the body of a node, through the plugin its kind of body comes from.
    const mirrored = await createCollection({ title: unique('mirrored'), createdBy: editor.id, user: editor, plugin: 'mirror-example', sourceRef: { path: '/Shared' } });
    const file = await createLinkDocument({ url: 'https://example.org/mirrored', title: unique('file'), createdBy: editor.id, user: editor });
    await db.begin((sql) => addMember(sql, mirrored.id, file.id, BODY(mirrored.id, 'mirror-example')));
    const member = await api(editor, from, at(mirrored.id, 'contains', file.id));
    expect(member.status).toBe(200);
    expect(((await member.json()) as Relationship).statements).toEqual([expect.objectContaining({ origin: BODY(mirrored.id, 'mirror-example') })]);
  });
});
