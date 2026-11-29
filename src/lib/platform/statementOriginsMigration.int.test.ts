// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// migrations/0006_statement_origins.sql on a database the migrations before it
// built: the origin columns it adds, what they hold to, and the uniqueness it
// grows by the origin (docs/adr/0024-a-statement-records-its-origin.md). What
// it keeps of stored statements is spec 006's, in
// tests/acceptance/006-semantic-layer/origins-carry-over.int.test.ts. It goes
// with the migration when the migrations are squashed into a baseline.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMigrations } from './migrate.server';
import { createEmptyDatabase, dropDatabase, urlFor } from '#tests/support/databases.ts';
import { databaseName } from '#tests/e2e/testDb.ts';

const MIGRATIONS = path.resolve(import.meta.dirname, '..', '..', '..', 'migrations');
const ORIGINS = '0006_statement_origins.sql';
const BEFORE = readdirSync(MIGRATIONS).filter((f) => /^\d{4}_.*\.sql$/.test(f) && f < ORIGINS).sort();

const clone = databaseName(process.env.DATABASE_URL!);
const runUrl = urlFor(process.env.DATABASE_URL!, clone.replace(/_int_c\d+_[a-z0-9]+$/, ''));
// Named as a clone is (`<clone>m<n>`), so a crashed run's sweep removes it.
const name = `${clone}m5`;

const SPACE = '00000000-0000-4000-8000-000000000001';
const PAGE = '80000000-0000-4000-8000-000000000001';
const OTHER = '80000000-0000-4000-8000-000000000002';
const CLASS = '80000000-0000-4000-8000-0000000000c1';

let dir: string;
let sql: postgres.Sql;

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'owlgraph-statement-origins-'));
  for (const file of BEFORE) copyFileSync(path.join(MIGRATIONS, file), path.join(dir, file));
  sql = postgres(await createEmptyDatabase(runUrl, name), { max: 1, onnotice: () => {} });
  expect((await runMigrations(sql, dir)).applied).toEqual(BEFORE);

  await sql`insert into nodes (id, body, slug, space_id, title, locale) values (${PAGE}, 'page', 'a-page', ${SPACE}, 'A page', 'en'), (${OTHER}, 'page', 'other', ${SPACE}, 'Other', 'en')`;
  await sql`insert into pages (id, search_locale) values (${PAGE}, 'en'), (${OTHER}, 'en')`;
  await sql`insert into node_classes (id, slug, label) values (${CLASS}, 'topic', '{"en":"Topic"}')`;
  // The same value set twice on the node: one statement afterwards.
  await sql`insert into node_properties (node_id, name, value, source) values (${PAGE}, 'core:status', 'open', 'manual'), (${PAGE}, 'core:status', 'open', 'manual')`;

  copyFileSync(path.join(MIGRATIONS, ORIGINS), path.join(dir, ORIGINS));
  expect((await runMigrations(sql, dir)).applied).toEqual([ORIGINS]);
});

afterAll(async () => {
  await sql?.end({ timeout: 5 });
  await dropDatabase(runUrl, name);
  rmSync(dir, { recursive: true, force: true });
});

const columns = async (table: string) =>
  (await sql<{ column_name: string }[]>`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table}`).map((r) => r.column_name);

describe('the origin of every statement', () => {
  it('gives relationships, values and class statements an origin node and plugin, and values no source any more', async () => {
    for (const table of ['edges', 'node_properties', 'node_class_statements']) {
      expect(await columns(table), table).toEqual(expect.arrayContaining(['origin_node_id', 'origin_plugin']));
    }
    expect(await columns('node_properties')).not.toContain('source');
    expect(await sql`select name, value from node_properties`).toEqual([{ name: 'core:status', value: 'open' }]);
  });

  it('holds one statement per origin: the same relationship, value or class from two origins, never twice from one', async () => {
    await sql`insert into edges (source_id, target_id, relationship_type) values (${PAGE}, ${OTHER}, null)`;
    await sql`insert into edges (source_id, target_id, relationship_type, origin_node_id) values (${PAGE}, ${OTHER}, null, ${PAGE})`;
    await expect(sql`insert into edges (source_id, target_id) values (${PAGE}, ${OTHER})`).rejects.toThrow(/edges_source_target_type_origin_idx/);
    await expect(sql`insert into edges (source_id, target_id, origin_node_id) values (${PAGE}, ${OTHER}, ${PAGE})`).rejects.toThrow(/edges_source_target_type_origin_idx/);

    await sql`insert into node_properties (node_id, name, value, origin_node_id) values (${PAGE}, 'core:status', 'open', ${PAGE})`;
    await expect(sql`insert into node_properties (node_id, name, value) values (${PAGE}, 'core:status', 'open')`).rejects.toThrow(/node_properties_node_name_value_origin_idx/);

    await sql`insert into node_class_statements (node_id, class_id) values (${PAGE}, ${CLASS})`;
    await sql`insert into node_class_statements (node_id, class_id, origin_node_id) values (${PAGE}, ${CLASS}, ${OTHER})`;
    await expect(sql`insert into node_class_statements (node_id, class_id) values (${PAGE}, ${CLASS})`).rejects.toThrow(/node_class_statements_node_class_origin_idx/);
  });

  it('names a plugin only beside the node whose body it is, in a plugin’s id format, and drops a body’s statements with its node', async () => {
    await expect(sql`insert into edges (source_id, target_id, origin_plugin) values (${OTHER}, ${PAGE}, 'mirror-example')`).rejects.toThrow(/edges_origin_plugin_body_check/);
    await expect(sql`insert into node_properties (node_id, name, value, origin_node_id, origin_plugin) values (${PAGE}, 'core:x', 'y', ${OTHER}, 'Not A Plugin')`).rejects.toThrow(
      /node_properties_origin_plugin_format_check/
    );
    await sql`insert into node_properties (node_id, name, value, origin_node_id, origin_plugin) values (${PAGE}, 'core:x', 'y', ${OTHER}, 'mirror-example')`;
    await sql`delete from pages where id = ${OTHER}`;
    await sql`delete from nodes where id = ${OTHER}`;
    expect(await sql`select origin_node_id from node_properties where origin_node_id is not null and origin_node_id <> ${PAGE}`).toEqual([]);
    expect(await sql`select origin_node_id from node_class_statements where origin_node_id is not null`).toEqual([]);
  });
});
