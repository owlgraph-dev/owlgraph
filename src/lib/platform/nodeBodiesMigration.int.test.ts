// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// migrations/0005_node_bodies.sql on a database the migrations before it built:
// what it leaves of the class hierarchy and the node's type, the field groups
// it keeps for a kind of body, and the link slugs it removes
// (docs/adr/0026-a-node-has-at-most-one-body-named-by-its-kind.md). What it
// keeps of an instance's own classes and filters is spec 006's, in
// tests/acceptance/006-semantic-layer/carry-over.int.test.ts. It goes with the
// migration when the migrations are squashed into a baseline.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMigrations } from './migrate.server';
import { createEmptyDatabase, dropDatabase, urlFor } from '#tests/support/databases.ts';
import { databaseName } from '#tests/e2e/testDb.ts';

const MIGRATIONS = path.resolve(import.meta.dirname, '..', '..', '..', 'migrations');
const BEFORE = ['0001_baseline.sql', '0002_spaces.sql', '0003_node_shares.sql', '0004_node_class_statements.sql'];
const BODIES = '0005_node_bodies.sql';

const clone = databaseName(process.env.DATABASE_URL!);
const runUrl = urlFor(process.env.DATABASE_URL!, clone.replace(/_int_c\d+_[a-z0-9]+$/, ''));
// Named as a clone is (`<clone>m<n>`), so a crashed run's sweep removes it.
const name = `${clone}m3`;

const DEFAULT_SPACE = '00000000-0000-4000-8000-000000000001';
const PAGE_CLASS = '00000000-0000-4000-8000-000000000003';
const PAGE = '40000000-0000-4000-8000-000000000001';
const TARGET = '40000000-0000-4000-8000-000000000002';
const VERSION = '40000000-0000-4000-8000-000000000003';

// A link's slug inside and outside a query block, beside what stays.
const link = (text: string) => ({ type: 'text', text, marks: [{ type: 'bold' }, { type: 'pageLink', attrs: { targetPageId: TARGET, targetSlug: 'target' } }] });
const card = { type: 'quickLink', attrs: { blockId: 'c1', refType: 'page', targetPageId: TARGET, targetDocId: null, url: '', targetSlug: 'target', label: '' } };
const doc = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [link('See the target')] },
    card,
    { type: 'queryBlock', attrs: { blockId: 'q1', filter: null, traversal: null }, content: [{ type: 'paragraph', content: [link('Inside')] }, card] },
  ],
};
const unlinked = (text: string) => ({ type: 'text', text, marks: [{ type: 'bold' }, { type: 'pageLink', attrs: { targetPageId: TARGET } }] });
const { targetSlug: _slug, ...cardAttrs } = card.attrs;
const expected = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [unlinked('See the target')] },
    { ...card, attrs: cardAttrs },
    { type: 'queryBlock', attrs: { blockId: 'q1', filter: null, traversal: null }, content: [{ type: 'paragraph', content: [unlinked('Inside')] }, { ...card, attrs: cardAttrs }] },
  ],
};

let dir: string;
let sql: postgres.Sql;

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'owlgraph-node-bodies-'));
  for (const file of BEFORE) copyFileSync(path.join(MIGRATIONS, file), path.join(dir, file));
  sql = postgres(await createEmptyDatabase(runUrl, name), { max: 1, onnotice: () => {} });
  expect((await runMigrations(sql, dir)).applied).toEqual(BEFORE);

  // A group on the root reaches every kind of body; the document type keeps the
  // baseline's documents group.
  await sql`insert into property_groups (slug, label) values ('common', '{"en":"Common"}')`;
  await sql`update node_classes set property_group = 'common' where kind = 'root'`;
  await sql`
    insert into nodes (id, type, slug, space_id, title, locale) values
      (${PAGE}, 'page', 'linking', ${DEFAULT_SPACE}, 'Linking', 'en'),
      (${TARGET}, 'page', 'target', ${DEFAULT_SPACE}, 'Target', 'en')`;
  await sql`insert into node_class_statements (node_id, class_id, node_type) values (${PAGE}, ${PAGE_CLASS}, 'page'), (${TARGET}, ${PAGE_CLASS}, 'page')`;
  await sql`insert into pages (id, doc, search_locale) values (${PAGE}, ${sql.json(doc)}, 'en'), (${TARGET}, '{"type":"doc","content":[]}', 'en')`;
  await sql`insert into node_versions (id, node_id, version_no, kind) values (${VERSION}, ${PAGE}, 1, 'manual')`;
  await sql`insert into page_versions (version_id, doc) values (${VERSION}, ${sql.json(doc)})`;

  copyFileSync(path.join(MIGRATIONS, BODIES), path.join(dir, BODIES));
  expect((await runMigrations(sql, dir)).applied).toEqual([BODIES]);
});

afterAll(async () => {
  await sql?.end({ timeout: 5 });
  await dropDatabase(runUrl, name);
  rmSync(dir, { recursive: true, force: true });
});

const columns = async (table: string) =>
  (await sql<{ column_name: string }[]>`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table} order by column_name`).map((r) => r.column_name);

describe('a node’s body in place of its type', () => {
  it('names a node’s type its body, which may be empty and is one of the three kinds', async () => {
    expect(await columns('nodes')).toContain('body');
    expect(await columns('nodes')).not.toContain('type');
    const [node] = await sql<{ body: string }[]>`select body from nodes where id = ${PAGE}`;
    expect(node.body).toBe('page');
    await sql`insert into nodes (slug, space_id, title, locale) values ('plain', ${DEFAULT_SPACE}, 'Plain', 'en')`;
    await expect(sql`insert into nodes (body, slug, space_id, title, locale) values ('model', 'model', ${DEFAULT_SPACE}, 'Model', 'en')`).rejects.toThrow(/nodes_body_check/);
  });

  it('leaves classes nothing of the node types: no kind, no type, no core class, no statement of one', async () => {
    for (const gone of ['kind', 'parent_kind', 'node_type', 'parent_node_type']) expect(await columns('node_classes')).not.toContain(gone);
    expect(await columns('node_class_statements')).toEqual(['class_id', 'node_id']);
    expect(await sql`select slug from node_classes`).toEqual([]);
    expect(await sql`select node_id from node_class_statements`).toEqual([]);
    const gone = [
      'nodes_id_type_key',
      'node_class_statements_class_type_fkey',
      'node_classes_id_kind_key',
      'node_classes_id_node_type_key',
      'node_classes_kind_check',
      'node_classes_node_type_check',
      'node_classes_shape_check',
      'node_classes_parent_kind_fkey',
      'node_classes_parent_node_type_fkey',
      'nodes_type_created_idx',
      'nodes_type_updated_idx',
      'node_classes_one_root_idx',
    ];
    const left = await sql`
      select conname as name from pg_constraint where connamespace = 'public'::regnamespace and conname = any(${gone})
      union all
      select indexname from pg_indexes where schemaname = 'public' and indexname = any(${gone})`;
    expect(left).toEqual([]);
    // A statement still goes with its node.
    const [node] = await sql<{ id: string }[]>`select id from nodes where slug = 'plain'`;
    await sql`insert into node_classes (slug, label) values ('topic', '{"en":"Topic"}')`;
    await sql`insert into node_class_statements (node_id, class_id) select ${node.id}, id from node_classes where slug = 'topic'`;
    await sql`delete from nodes where id = ${node.id}`;
    expect(await sql`select node_id from node_class_statements`).toEqual([]);
    await sql`delete from node_classes where slug = 'topic'`;
  });

  it('keeps for each kind of body the field groups its type class and the root carried, nearest first', async () => {
    const rows = await sql`select body, property_group, position from body_property_groups order by body, position`;
    expect(rows).toEqual([
      { body: 'collection', property_group: 'common', position: 1 },
      { body: 'document', property_group: 'documents', position: 0 },
      { body: 'document', property_group: 'common', position: 1 },
      { body: 'page', property_group: 'common', position: 1 },
    ]);
  });

  it('drops the slug a link stored, inside and outside a query block, in a page and in its stored versions', async () => {
    const [page] = await sql<{ doc: unknown }[]>`select doc from pages where id = ${PAGE}`;
    const [version] = await sql<{ doc: unknown }[]>`select doc from page_versions where version_id = ${VERSION}`;
    expect(page.doc).toEqual(expected);
    expect(version.doc).toEqual(expected);
  });

  it('leaves the functions it used behind no trace', async () => {
    expect(await sql`select proname from pg_proc where proname like 'bodies_0005_%'`).toEqual([]);
  });
});
