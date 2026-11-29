// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// What every stored name means when property groups become vocabularies, and
// what becomes of the `page` datatype (docs/features/006-semantic-layer.md,
// criteria 35 and 37; migrations/0007_vocabularies.sql): a database the
// migrations before it built, holding a group of its own, properties named in
// a page's text, set on a node and carried by a link, a relationship type, a
// class, and query blocks that name them all, is migrated, and the app's own
// code then reads it. The app's modules are loaded only once the database is
// migrated, and bound to it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMigrations } from '#lib/platform/migrate.server.ts';
import { createEmptyDatabase, dropDatabase, urlFor } from '#tests/support/databases.ts';
import { databaseName } from '#tests/e2e/testDb.ts';

const MIGRATIONS = path.resolve(import.meta.dirname, '..', '..', '..', 'migrations');
const VOCABULARIES = '0007_vocabularies.sql';
const ALL = readdirSync(MIGRATIONS).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
const BEFORE = ALL.filter((f) => f < VOCABULARIES);
// 0007 and every migration after it, as an upgrading instance runs them.
const UPGRADE = ALL.filter((f) => f >= VOCABULARIES);

const clone = databaseName(process.env.DATABASE_URL!);
const runUrl = urlFor(process.env.DATABASE_URL!, clone.replace(/_int_c\d+_[a-z0-9]+$/, ''));
// Named as a clone is (`<clone>m<n>`), so a crashed run's sweep removes it.
const name = `${clone}m8`;

const SPACE = '00000000-0000-4000-8000-000000000001';
const id = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [PAGE, TARGET, VERSION, TOPIC] = [id(1), id(2), id(3), id(4)];

type Filter = Record<string, unknown>;
const BY_PROPERTY: Filter = { property: { name: 'project:phase', operator: 'EQ', value: 'build' } };
const BY_LINK: Filter = { edge: { type: 'cites', direction: 'OUTGOING', property: { name: 'project:weight', operator: 'EQ', value: '3' } } };
const BY_CLASS: Filter = { intrinsic: { field: 'CLASS_ID', operator: 'EQ', value: TOPIC } };
const BY_REFERENCE: Filter = { property: { name: 'project:ref', operator: 'CONTAINS', value: 'target' } };

const marked = (text: string, attrs: Record<string, string>) => ({ type: 'text', text, marks: [{ type: 'semanticProperty', attrs }] });
const query = (blockId: string, filter: Filter, content: unknown[] = []) => ({ type: 'queryBlock', attrs: { blockId, traversal: null, filter, format: 'template' }, content });
const html = (blockId: string, value: string) => ({ type: 'htmlBlock', attrs: { blockId, html: value } });
/** The page's content before and after: only a parameter declared `page` changes. */
const doc = (declared: 'page' | 'text') => ({
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Phase: ' }, marked('build', { propName: 'project:phase' })] },
    { type: 'quickLink', attrs: { blockId: 'link', refType: 'page', targetPageId: TARGET, label: 'Cites', relationshipType: 'cites', properties: { 'project:weight': '3' } } },
    query('by-property', BY_PROPERTY, [
      { type: 'paragraph', content: [marked('ref', { propName: 'parameter:ref', paramType: declared }), marked('phase', { propName: 'project:phase' })] },
      html('tokens', `<p>{{{ref:${declared}}}} {{{project:phase}}} {{{project:phase:date}}}</p>`),
    ]),
    query('by-link', BY_LINK),
    query('by-class', BY_CLASS),
    query('by-reference', BY_REFERENCE),
    // Outside a query block a token is text like any other.
    html('outside', '<p>{{{x:page}}}</p>'),
  ],
});

let dir: string;
let sql: postgres.Sql;
let tempUrl: string;
let app: typeof import('#lib/features/semantic/server.ts') &
  typeof import('#lib/features/semantic/index.ts') &
  typeof import('#lib/features/content/index.ts') &
  typeof import('#lib/features/graph/server.ts') &
  typeof import('#lib/features/query/server.ts') &
  typeof import('#lib/features/query/index.ts');

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'owlgraph-vocabularies-carry-over-'));
  for (const file of BEFORE) copyFileSync(path.join(MIGRATIONS, file), path.join(dir, file));
  tempUrl = await createEmptyDatabase(runUrl, name);
  sql = postgres(tempUrl, { max: 1, onnotice: () => {} });
  expect((await runMigrations(sql, dir)).applied).toEqual(BEFORE);

  // Readable to anyone, so every read needs no viewer.
  await sql`update spaces set access_level = 'public' where id = ${SPACE}`;
  for (const [i, n] of [PAGE, TARGET].entries()) {
    await sql`insert into nodes (id, body, slug, space_id, title, locale, visibility) values (${n}, 'page', ${`node-${i}`}, ${SPACE}, ${`Node ${i}`}, 'en', 'public')`;
  }
  await sql`insert into pages (id, doc, search_locale) values (${PAGE}, ${sql.json(doc('page') as never)}, 'en'), (${TARGET}, '{"type":"doc","content":[]}', 'en')`;
  await sql`insert into node_versions (id, node_id, version_no, kind) values (${VERSION}, ${PAGE}, 1, 'manual')`;
  await sql`insert into page_versions (version_id, doc) values (${VERSION}, ${sql.json(doc('page') as never)})`;

  // A group of the instance's own with a text and a `page` property, a relationship type and a class.
  await sql`insert into property_groups (slug, label) values ('project', '{"en":"Project"}')`;
  await sql`
    insert into property_definitions (name, group_slug, label, datatype) values
      ('project:phase', 'project', '{"en":"Phase"}', 'text'), ('project:ref', 'project', '{"en":"Reference"}', 'page'),
      ('project:weight', 'project', '{"en":"Weight"}', 'number')`;
  await sql`insert into relationship_types (slug, label) values ('cites', '{"en":"Cites"}')`;
  await sql`insert into node_classes (id, slug, label, property_group) values (${TOPIC}, 'topic', '{"en":"Topic"}', 'project')`;
  await sql`insert into node_class_statements (node_id, class_id) values (${TARGET}, ${TOPIC})`;
  // What the page's content stated, a value set on each node, and the link the page made.
  await sql`
    insert into node_properties (node_id, name, value, origin_node_id) values
      (${PAGE}, 'project:phase', 'build', ${PAGE}), (${PAGE}, 'project:ref', 'the target page', null), (${TARGET}, 'legacy:code', 'L-1', null)`;
  const [link] = await sql<{ id: string }[]>`insert into edges (source_id, target_id, relationship_type, origin_node_id) values (${PAGE}, ${TARGET}, 'cites', ${PAGE}) returning id`;
  await sql`insert into edge_properties (edge_id, name, value) values (${link.id}, 'project:weight', '3')`;

  for (const file of UPGRADE) copyFileSync(path.join(MIGRATIONS, file), path.join(dir, file));
  expect((await runMigrations(sql, dir)).applied).toEqual(UPGRADE);
  // From here on the app's modules read the migrated instance.
  process.env.DATABASE_URL = tempUrl;
  app = {
    ...(await import('#lib/features/semantic/server.ts')),
    ...(await import('#lib/features/semantic/index.ts')),
    ...(await import('#lib/features/content/index.ts')),
    ...(await import('#lib/features/graph/server.ts')),
    ...(await import('#lib/features/query/server.ts')),
    ...(await import('#lib/features/query/index.ts')),
  };
}, 180_000);

afterAll(async () => {
  const { db } = await import('#lib/platform/db.server.ts');
  await db.end({ timeout: 5 });
  await sql?.end({ timeout: 5 });
  await dropDatabase(runUrl, name);
  rmSync(dir, { recursive: true, force: true });
});

/** A filter a query block stores, run as the app runs it, for anyone. */
async function found(stored: Filter): Promise<string[]> {
  const filter = app.fromWireFilter(stored as never);
  app.validateFilterShape(filter);
  const names = [...app.collectPropertyNames(filter)];
  const datatypes = await app.getPropertyDatatypes(names);
  app.validateFilterOperators(filter, datatypes);
  return (await app.findNodesByFilter(null, filter, datatypes, { scope: 'node', first: 100, offset: 0 })).map((r) => r.id).sort();
}

describe('an instance that upgrades', () => {
  it('006.35 every name stored before means what it meant: a property in a page’s text and in a node’s properties, a relationship type in a link, each a term of its vocabulary', async () => {
    expect((await app.listVocabularies()).map((v) => v.prefix)).toEqual(['', 'core', 'documents', 'legacy', 'project']);
    const definitions = await app.listPropertyDefinitions();
    expect(definitions.filter((d) => d.vocabulary === 'project').map((d) => d.name)).toEqual(['project:phase', 'project:ref', 'project:weight']);
    expect((await app.listRelationshipTypes()).find((r) => r.slug === 'cites')).toMatchObject({ vocabulary: '' });
    expect((await app.listNodeClasses()).find((c) => c.slug === 'topic')).toMatchObject({ vocabulary: '', fields_vocabulary: 'project' });

    expect(await app.getNodeProperties(PAGE, null)).toEqual(
      expect.arrayContaining([
        { name: 'project:phase', value: 'build', origins: [{ kind: 'body', nodeId: PAGE, plugin: null }] },
        { name: 'project:ref', value: 'the target page', origins: [{ kind: 'direct' }] },
      ])
    );
    expect(await app.getNodeProperties(TARGET, null)).toEqual([{ name: 'legacy:code', value: 'L-1', origins: [{ kind: 'direct' }] }]);
    const [cites] = await app.getNodeRelationships(null, PAGE, { type: 'cites' });
    expect(cites).toMatchObject({ relationshipType: 'cites', node: { id: TARGET } });
    expect(cites.statements[0].properties).toEqual([expect.objectContaining({ name: 'project:weight', value: '3' })]);
    // A class gives its nodes the fields of the vocabulary its group was.
    expect((await app.getNodeClassFields(TARGET))!.definitions.map((d) => d.name)).toEqual(['project:phase', 'project:ref', 'project:weight']);
  });

  it('006.35 a filter and a template name what they named: a property, a relationship type and a class find the same nodes, and the template keeps its keys', async () => {
    expect(await found(BY_PROPERTY)).toEqual([PAGE]);
    expect(await found(BY_LINK)).toEqual([PAGE]);
    expect(await found(BY_CLASS)).toEqual([TARGET]);
    // The template's tokens, as the renderer and the mapping read them from what is stored.
    const [page] = await sql<{ doc: { content: { content?: { attrs?: { blockId?: string; html?: string } }[] }[] } }[]>`select doc from pages where id = ${PAGE}`;
    const tokens = page.doc.content.flatMap((n) => n.content ?? []).find((n) => n.attrs?.blockId === 'tokens')!.attrs!.html!;
    expect(app.collectHtmlBlockParams(tokens)).toEqual([
      { key: 'ref', declaredType: 'text', inHtml: true },
      { key: 'project:phase', declaredType: 'date', inHtml: true },
    ]);
  });

  it('006.37 the page datatype is gone: a property defined with it is a text property afterwards and keeps every value, and a template’s parameter declared with it is declared text', async () => {
    expect(app.PROPERTY_DATATYPES).not.toContain('page');
    expect((await app.listPropertyDefinitions()).find((d) => d.name === 'project:ref')).toMatchObject({ datatype: 'text' });
    expect((await app.getNodeProperties(PAGE, null)).find((p) => p.name === 'project:ref')?.value).toBe('the target page');
    expect(await found(BY_REFERENCE)).toEqual([PAGE]);
    await expect(app.upsertPropertyDefinition({ localName: 'other', vocabulary: 'project', datatype: 'page', label: { en: 'Other' } })).rejects.toMatchObject({ code: 'invalid_datatype' });

    const [page] = await sql<{ doc: unknown }[]>`select doc from pages where id = ${PAGE}`;
    const [version] = await sql<{ doc: unknown }[]>`select doc from page_versions where version_id = ${VERSION}`;
    expect(page.doc).toEqual(doc('text'));
    expect(version.doc).toEqual(doc('text'));
  });
});
