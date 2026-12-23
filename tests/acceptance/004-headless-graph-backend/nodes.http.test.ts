// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { afterAll, describe, expect, it } from 'vitest';
import { createApiToken, createUser, setUserRole } from '#lib/features/auth/server.ts';
import { addMember, createCollection } from '#lib/features/collections/server.ts';
import { createLinkDocument } from '#lib/features/documents/server.ts';
import { stateRelationship } from '#lib/features/graph/server.ts';
import { DIRECT_ORIGIN } from '#lib/features/nodes/index.ts';
import { createPage, saveDoc } from '#lib/features/pages/server.ts';
import { setManualProperties, upsertNodeClass, upsertRelationshipType } from '#lib/features/semantic/server.ts';
import { getHomePageId, setHomePage } from '#lib/features/site/server.ts';
import { setSpaceMembers } from '#lib/features/spaces/server.ts';
import { db } from '#lib/platform/db.server.ts';
import type { NodeAnswer, NodeBodyAnswer } from '#lib/shell/api/nodes.server.ts';
import { ORIGIN, call, createSpace, startApp, type ServedApp } from '#tests/integration/http.ts';

// The public API's nodes (docs/features/004-headless-graph-backend.md,
// criteria 3, 5, 7, 8, 9 and 15; docs/architecture/api.md, "Nodes"). Each test
// has people of its own and calls from an address of its own, so the gate's
// limits per person and per address are never reached.

const app = await startApp();

const PASSWORD = 'e2e-seed-password';
const NOWHERE = '00000000-0000-4000-8000-000000000000';

let made = 0;
const unique = (what: string) => `api-nodes-${what}-${++made}`;

interface Person {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'editor' | 'viewer';
  token: string;
}

/** Someone of the test's own, with a token. */
async function person(role: Person['role']): Promise<Person> {
  const user = await createUser({ email: `${unique(role)}@test`, name: unique('person'), password: PASSWORD, role });
  const { token } = await createApiToken(user.id, unique('token'));
  return { id: user.id, email: user.email, name: user.name, role, token };
}

const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string } }).error;

describe.skipIf(app.skipped)('the public API’s nodes', () => {
  const served = app as ServedApp;
  afterAll(() => served.close());

  const api = (who: Person, from: string, path: string, opts: { method?: string; json?: unknown } = {}) =>
    call(served, `/api/v1${path}`, { from, method: opts.method, json: opts.json, headers: { authorization: `Bearer ${who.token}` } });
  const read = async (who: Person, from: string, id: string) => (await (await api(who, from, `/nodes/${id}`)).json()) as NodeAnswer;
  const make = async (who: Person, from: string, json: Record<string, unknown>) => {
    const res = await api(who, from, '/nodes', { json });
    if (res.status !== 201) throw new Error(`making a node answered ${res.status}: ${await res.text()}`);
    return (await res.json()) as NodeAnswer;
  };
  const relationshipType = async (label: string) => (await upsertRelationshipType({ slug: unique('type'), label: { en: label } })).slug;

  it('004.3 a token’s person has their access to each node as in the app: what is shared with them, what their space holds, everything as an administrator, and nothing to change once they are a viewer', async () => {
    const from = '198.51.100.103';
    const [owner, sharedWith, member, outsider, admin] = [await person('editor'), await person('editor'), await person('editor'), await person('editor'), await person('admin')];
    const spaceId = await createSpace(served, { name: 'A members’ space', slug: unique('members'), accessLevel: 'restricted' });
    await setSpaceMembers(spaceId, [owner.id, member.id]);
    const shared = await make(owner, from, { title: 'Shared with one', visibility: 'restricted' });
    const sharing = await api(owner, from, `/nodes/${shared.id}`, { method: 'PATCH', json: { shares: [sharedWith.id] } });
    expect(sharing.status).toBe(200);
    expect(((await sharing.json()) as NodeAnswer).shares).toEqual([sharedWith.id]);
    const inSpace = await make(owner, from, { title: 'In the members’ space', spaceId });

    for (const [label, who, node, status] of [
      ['the person it is shared with', sharedWith, shared, 200],
      ['someone it is not shared with', outsider, shared, 404],
      ['a member of its space', member, inSpace, 200],
      ['someone outside its space', outsider, inSpace, 404],
      ['an administrator, shared with no one', admin, shared, 200],
      ['an administrator, outside the space', admin, inSpace, 200],
    ] as const) {
      expect((await api(who, from, `/nodes/${node.id}`)).status, label).toBe(status);
    }

    // Whom a restricted node is shared with may change it, until their role says otherwise.
    expect((await api(sharedWith, from, `/nodes/${shared.id}`, { method: 'PATCH', json: { tags: ['by-them'] } })).status).toBe(200);
    await setUserRole(sharedWith.id, 'viewer');
    const lowered = await api(sharedWith, from, `/nodes/${shared.id}`, { method: 'PATCH', json: { tags: ['again'] } });
    expect(lowered.status).toBe(403);
    expect((await errorOf(lowered)).code).toBe('forbidden');
    expect((await api(sharedWith, from, `/nodes/${shared.id}`)).status).toBe(200);
  });

  it('004.5 a node the client may not read is not found on every endpoint, as an id no node has, and is left out of what another node lists, and out of its counts', async () => {
    const from = '198.51.100.105';
    const [owner, stranger] = [await person('editor'), await person('editor')];
    const hiddenPage = await createPage('A hidden page', owner, { visibility: 'restricted' });
    const hiddenNode = await make(owner, from, { title: 'A hidden node', visibility: 'restricted' });

    const nowhere = await api(stranger, from, `/nodes/${NOWHERE}`);
    expect(nowhere.status).toBe(404);
    const expected = await nowhere.json();
    for (const id of [hiddenPage.id, hiddenNode.id]) {
      for (const [method, path, json] of [
        ['GET', `/nodes/${id}`, undefined],
        ['PATCH', `/nodes/${id}`, { title: 'Found it' }],
        ['DELETE', `/nodes/${id}`, undefined],
        ['GET', `/nodes/${id}/body`, undefined],
      ] as const) {
        const res = await api(stranger, from, path, { method, json });
        expect(res.status, `${method} ${path}`).toBe(404);
        expect(await res.json(), `${method} ${path}`).toEqual(expected);
      }
    }
    const [kept] = await db<{ title: string }[]>`select title from nodes where id = ${hiddenNode.id}`;
    expect(kept.title).toBe('A hidden node');

    // What another node lists of them, and counts.
    const type = await relationshipType('Relates to');
    const open = await createPage('An open page', owner);
    const seen = await createPage('A seen page', owner);
    await stateRelationship(owner, { sourceId: open.id, targetId: seen.id, relationshipType: type });
    await stateRelationship(owner, { sourceId: open.id, targetId: hiddenPage.id, relationshipType: type });
    await stateRelationship(owner, { sourceId: hiddenNode.id, targetId: open.id, relationshipType: type });
    const asStranger = await read(stranger, from, open.id);
    expect(asStranger.relationships.outgoing.total).toBe(1);
    expect(asStranger.relationships.outgoing.items.map((r) => r.node.id)).toEqual([seen.id]);
    expect(asStranger.relationships.incoming).toEqual({ total: 0, items: [] });
    const asOwner = await read(owner, from, open.id);
    expect(asOwner.relationships.outgoing.total).toBe(2);
    expect(asOwner.relationships.incoming.total).toBe(1);
  });

  it('004.7 a client creates a node with no body and any classes, or none, choosing its space, slug, title, language and visibility, with its values and tags — all of it, or none of it', async () => {
    const from = '198.51.100.107';
    const [editor, viewer] = [await person('editor'), await person('viewer')];
    const spaceSlug = unique('space');
    const spaceId = await createSpace(served, { name: 'A space for the API', slug: spaceSlug, accessLevel: 'internal' });
    const closedId = await createSpace(served, { name: 'A closed space', slug: unique('closed'), accessLevel: 'restricted' });
    const topic = await upsertNodeClass({ slug: unique('topic'), label: { en: 'Topic' } });
    const place = await upsertNodeClass({ slug: unique('place'), label: { en: 'Place' } });
    const slug = unique('slug');

    const res = await api(editor, from, '/nodes', {
      json: {
        title: '  A node of its own ',
        slug,
        spaceId,
        locale: 'de',
        visibility: 'restricted',
        classes: [topic.slug, place.slug],
        properties: [{ name: 'core:status', value: 'draft' }],
        tags: ['alpha', 'beta'],
      },
    });
    expect(res.status).toBe(201);
    const node = (await res.json()) as NodeAnswer;
    expect(node).toMatchObject({
      body: null,
      title: 'A node of its own',
      slug,
      address: `/${spaceSlug}/${slug}`,
      space: { id: spaceId, slug: spaceSlug },
      locale: 'de',
      visibility: 'restricted',
      effectiveVisibility: 'restricted',
      createdBy: editor.id,
      tags: ['alpha', 'beta'],
    });
    expect(node.classes.map((c) => [c.name, c.inferred]).sort()).toEqual([
      [place.slug, false],
      [topic.slug, false],
    ]);
    expect(node.properties).toEqual([{ name: 'core:status', iri: expect.any(String), value: 'draft', origins: [{ kind: 'direct' }] }]);
    expect(await read(editor, from, node.id)).toEqual(node);

    // Nothing chosen: the default space, a slug from its title, its space's visibility, no class.
    const bare = await make(editor, from, { title: 'Bare' });
    expect(bare).toMatchObject({ body: null, space: { slug: null }, visibility: null, classes: [], properties: [], tags: [] });
    expect(bare.slug).toMatch(/^bare/);
    expect(bare.address).toBe(`/${bare.slug}`);

    // A refusal makes nothing at all.
    const never = 'Never made';
    for (const [label, who, json, status, code] of [
      ['an unknown class', editor, { title: never, classes: [topic.slug, unique('no-such-class')] }, 400, 'class_not_found'],
      ['a slug taken in its space', editor, { title: never, slug, spaceId, tags: ['gamma'] }, 409, 'slug_taken'],
      ['wider than its space', editor, { title: never, spaceId, visibility: 'public' }, 409, 'widening_not_allowed'],
      ['a space they are not a member of', editor, { title: never, spaceId: closedId }, 403, 'space_membership_required'],
      ['a viewer', viewer, { title: never }, 403, 'forbidden'],
      ['no title', editor, { title: '   ' }, 400, 'invalid_request'],
    ] as const) {
      const refused = await api(who, from, '/nodes', { json });
      expect(refused.status, label).toBe(status);
      expect((await errorOf(refused)).code, label).toBe(code);
    }
    expect(await db`select 1 from nodes where title = ${never}`).toHaveLength(0);
  });

  it('004.8 a client changes a node it may write — its classes included, never deleting a value — all of it or none, and deletes it; one it may only read it may not change', async () => {
    const from = '198.51.100.108';
    const [editor, viewer] = [await person('editor'), await person('viewer')];
    const topic = await upsertNodeClass({ slug: unique('topic'), label: { en: 'Topic' } });
    const other = await upsertNodeClass({ slug: unique('other'), label: { en: 'Other' } });
    const node = await make(editor, from, { title: 'To change', classes: [topic.slug], properties: [{ name: 'core:status', value: 'open' }], tags: ['one'] });
    const slug = unique('changed');

    const changed = await api(editor, from, `/nodes/${node.id}`, {
      method: 'PATCH',
      json: { title: 'Changed', slug, locale: 'de', visibility: 'internal', classes: [other.slug], tags: ['two'] },
    });
    expect(changed.status).toBe(200);
    const after = (await changed.json()) as NodeAnswer;
    expect(after).toMatchObject({ id: node.id, title: 'Changed', slug, address: `/${slug}`, locale: 'de', visibility: 'internal', tags: ['two'] });
    expect(after.classes.map((c) => c.name)).toEqual([other.slug]);
    expect(after.properties).toEqual([expect.objectContaining({ name: 'core:status', value: 'open' })]);
    // Down to no class at all, the value stays.
    const none = (await (await api(editor, from, `/nodes/${node.id}`, { method: 'PATCH', json: { classes: [] } })).json()) as NodeAnswer;
    expect(none.classes).toEqual([]);
    expect(none.properties).toEqual([expect.objectContaining({ name: 'core:status', value: 'open' })]);

    // A node with a body changes at the same address.
    const page = await createPage('A page to change', editor);
    const pageChanged = await api(editor, from, `/nodes/${page.id}`, { method: 'PATCH', json: { title: 'A changed page', classes: [topic.slug] } });
    expect(pageChanged.status).toBe(200);
    expect((await pageChanged.json()) as NodeAnswer).toMatchObject({ body: 'page', title: 'A changed page', classes: [expect.objectContaining({ name: topic.slug })] });

    // One field refused leaves every other as it was.
    const refused = await api(editor, from, `/nodes/${node.id}`, { method: 'PATCH', json: { title: 'Never changed', tags: ['three'], classes: [unique('no-such-class')] } });
    expect(refused.status).toBe(400);
    expect((await errorOf(refused)).code).toBe('class_not_found');
    expect(await read(editor, from, node.id)).toMatchObject({ title: 'Changed', tags: ['two'] });

    // Someone who may read it but not change it.
    for (const [method, json] of [
      ['PATCH', { title: 'A viewer’s title' }],
      ['DELETE', undefined],
    ] as const) {
      const res = await api(viewer, from, `/nodes/${node.id}`, { method, json });
      expect(res.status, method).toBe(403);
      expect((await errorOf(res)).code, method).toBe('forbidden');
    }

    const deleted = await api(editor, from, `/nodes/${node.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe('');
    expect((await api(editor, from, `/nodes/${node.id}`)).status).toBe(404);

    // The site's home page stays.
    const home = await createPage('A home page', editor);
    const before = await getHomePageId();
    await setHomePage(home.id);
    try {
      const res = await api(editor, from, `/nodes/${home.id}`, { method: 'DELETE' });
      expect(res.status).toBe(409);
      expect((await errorOf(res)).code).toBe('home_page');
    } finally {
      await setHomePage(before);
    }
  });

  it('004.9 every node reads the same way, with a body or without: its identity and IRI, its kind of body, its classes stated and inferred, its values, its tags and its relationships both ways', async () => {
    const from = '198.51.100.109';
    const [editor, viewer] = [await person('editor'), await person('viewer')];
    const work = await upsertNodeClass({ slug: unique('work'), label: { en: 'Work' } });
    const book = await upsertNodeClass({ slug: unique('book'), label: { en: 'Book' }, parentId: work.id });
    const type = await relationshipType('Cites');
    const cited = await createPage('A cited page', editor);
    const citing = await createPage('A citing page', editor);

    const bare = await make(editor, from, { title: 'A node without a body' });
    const page = await createPage('A page', editor);
    const doc = await createLinkDocument({ url: 'https://example.org/read', title: 'A document', createdBy: editor.id, user: editor });
    const collection = await createCollection({ title: 'A collection', createdBy: editor.id, user: editor });
    const nodes = [
      ['a node without a body', bare.id, null],
      ['a page', page.id, 'page'],
      ['a document', doc.id, 'document'],
      ['a collection', collection.id, 'collection'],
    ] as const;

    let keys: string[] | null = null;
    for (const [label, id, body] of nodes) {
      const patched = await api(editor, from, `/nodes/${id}`, {
        method: 'PATCH',
        json: { classes: [book.slug], properties: [{ name: 'core:status', value: 'read' }], tags: ['shared'] },
      });
      expect(patched.status, label).toBe(200);
      await stateRelationship(editor, { sourceId: id, targetId: cited.id, relationshipType: type });
      await stateRelationship(editor, { sourceId: citing.id, targetId: id, relationshipType: type });

      const node = await read(editor, from, id);
      keys ??= Object.keys(node).sort();
      expect(Object.keys(node).sort(), label).toEqual(keys);
      expect(node, label).toMatchObject({ id, iri: `${ORIGIN}/-/node/${id}`, body, tags: ['shared'], shares: [] });
      expect(node.classes, label).toHaveLength(2);
      expect(node.classes, label).toEqual(
        expect.arrayContaining([
          { name: book.slug, iri: `${ORIGIN}/-/vocabulary#${book.slug}`, label: 'Book', inferred: false, origins: [{ kind: 'direct' }] },
          { name: work.slug, iri: `${ORIGIN}/-/vocabulary#${work.slug}`, label: 'Work', inferred: true, inferredFrom: [{ kind: 'class', class: book.slug }], origins: [] },
        ])
      );
      expect(node.properties, label).toEqual([{ name: 'core:status', iri: expect.stringMatching(/status$/), value: 'read', origins: [{ kind: 'direct' }] }]);
      expect(node.relationships.outgoing, label).toEqual({
        total: 1,
        items: [
          {
            type,
            typeIri: `${ORIGIN}/-/vocabulary#${type}`,
            label: 'Cites',
            node: { id: cited.id, iri: `${ORIGIN}/-/node/${cited.id}`, title: 'A cited page', body: 'page', address: `/${cited.slug}` },
            statements: [{ origin: { kind: 'direct' }, properties: [] }],
          },
        ],
      });
      expect(node.relationships.incoming, label).toMatchObject({ total: 1, items: [{ type, node: { id: citing.id, body: 'page' } }] });
    }

    // Who it is shared with is told to whoever may change it, alone.
    const asViewer = await read(viewer, from, bare.id);
    expect(asViewer.id).toBe(bare.id);
    expect(asViewer).not.toHaveProperty('shares');
  });

  it('004.15 a node with a body is read with that body rendered — HTML, its stylesheet, no scripts — and with what the body states; its stored format is not part of the answer', async () => {
    const from = '198.51.100.115';
    const editor = await person('editor');
    const type = await relationshipType('Links to');
    const linked = await createPage('A linked page', editor);
    const elsewhere = await createPage('Related directly', editor);
    const page = await createPage('A page with a body', editor);
    await saveDoc(page.id, {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Words on the page.' }] },
        { type: 'quickLink', attrs: { blockId: 'link', refType: 'page', targetPageId: linked.id, label: 'Link', relationshipType: type } },
        { type: 'paragraph', content: [{ type: 'text', text: 'open', marks: [{ type: 'semanticProperty', attrs: { propName: 'core:status' } }] }] },
        { type: 'htmlBlock', attrs: { blockId: 'html', html: '<p class="kept">Kept words</p><script>window.ran = true</script>' } },
      ],
    });
    await setManualProperties(page.id, [{ name: 'core:owner', value: 'Ada' }]);
    await stateRelationship(editor, { sourceId: page.id, targetId: elsewhere.id, relationshipType: type });

    const res = await api(editor, from, `/nodes/${page.id}/body`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as NodeBodyAnswer;
    expect(Object.keys(body).sort()).toEqual(['body', 'css', 'html', 'states']);
    expect(body.body).toBe('page');
    expect(body.html).toContain('Words on the page.');
    expect(body.html).toContain('Kept words');
    expect(body.html).not.toMatch(/<script/i);
    expect(typeof body.css).toBe('string');
    // What the body states, and not what is stated directly.
    expect(body.states.properties).toEqual([{ name: 'core:status', iri: expect.stringMatching(/status$/), value: 'open' }]);
    expect(body.states.relationships).toEqual([
      expect.objectContaining({ type, node: expect.objectContaining({ id: linked.id }), statements: [{ origin: { kind: 'body', nodeId: page.id, plugin: null }, properties: [] }] }),
    ]);

    // A document and a collection, as a page shows them where it embeds them:
    // a document by its title, a collection by its members.
    const doc = await createLinkDocument({ url: 'https://example.org/embedded', title: 'An embedded document', createdBy: editor.id, user: editor });
    const collection = await createCollection({ title: 'An embedded collection', createdBy: editor.id, user: editor });
    await db.begin((sql) => addMember(sql, collection.id, linked.id, DIRECT_ORIGIN));
    for (const [label, id, kind, shown] of [
      ['a document', doc.id, 'document', 'An embedded document'],
      ['a collection', collection.id, 'collection', 'A linked page'],
    ] as const) {
      const rendered = await api(editor, from, `/nodes/${id}/body`);
      expect(rendered.status, label).toBe(200);
      const answer = (await rendered.json()) as NodeBodyAnswer;
      expect(answer.body, label).toBe(kind);
      expect(answer.html, label).toContain(shown);
      expect(answer.html, label).not.toMatch(/<script/i);
    }

    // A node without a body has none to read.
    const bare = await make(editor, from, { title: 'No body here' });
    const none = await api(editor, from, `/nodes/${bare.id}/body`);
    expect(none.status).toBe(404);
    expect((await errorOf(none)).code).toBe('no_body');
  });
});
