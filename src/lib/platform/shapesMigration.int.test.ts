// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// migrations/0008_shapes.sql on a database the migrations before it built: the
// shapes it makes of what a class and a kind of body offered as fields, and
// what a shape's field holds to
// (docs/adr/0021-the-semantic-layer-follows-rdfs-and-owl-and-a-class-has-a-shape.md).
// It goes with the migration when the migrations are squashed into a baseline.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMigrations } from './migrate.server';
import { createEmptyDatabase, dropDatabase, urlFor } from '#tests/support/databases.ts';
import { databaseName } from '#tests/e2e/testDb.ts';

const MIGRATIONS = path.resolve(import.meta.dirname, '..', '..', '..', 'migrations');
const SHAPES = '0008_shapes.sql';
const BEFORE = readdirSync(MIGRATIONS).filter((f) => /^\d{4}_.*\.sql$/.test(f) && f < SHAPES).sort();

const clone = databaseName(process.env.DATABASE_URL!);
const runUrl = urlFor(process.env.DATABASE_URL!, clone.replace(/_int_c\d+_[a-z0-9]+$/, ''));
// Named as a clone is (`<clone>m<n>`), so a crashed run's sweep removes it.
const name = `${clone}m9`;

const FIELDED = 'b0000000-0000-4000-8000-0000000000c1';
const PLAIN = 'b0000000-0000-4000-8000-0000000000c2';

let dir: string;
let sql: postgres.Sql;

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'owlgraph-shapes-'));
  for (const file of BEFORE) copyFileSync(path.join(MIGRATIONS, file), path.join(dir, file));
  sql = postgres(await createEmptyDatabase(runUrl, name), { max: 1, onnotice: () => {} });
  expect((await runMigrations(sql, dir)).applied).toEqual(BEFORE);

  // A vocabulary of three properties, named out of order, that a class takes its fields from; a class with none.
  await sql`insert into vocabularies (prefix, label) values ('project', '{"en":"Project"}')`;
  await sql`
    insert into property_definitions (name, vocabulary, label, datatype) values
      ('project:phase', 'project', '{}', 'text'), ('project:budget', 'project', '{}', 'number'), ('project:lead', 'project', '{}', 'text')`;
  await sql`insert into node_classes (id, slug, label, fields_vocabulary) values (${FIELDED}, 'project', '{"en":"Project"}', 'project'), (${PLAIN}, 'plain', '{"en":"Plain"}', null)`;
  await sql`insert into relationship_types (slug, label) values ('cites', '{"en":"Cites"}')`;

  copyFileSync(path.join(MIGRATIONS, SHAPES), path.join(dir, SHAPES));
  expect((await runMigrations(sql, dir)).applied).toEqual([SHAPES]);
});

afterAll(async () => {
  await sql?.end({ timeout: 5 });
  await dropDatabase(runUrl, name);
  rmSync(dir, { recursive: true, force: true });
});

const columns = async (table: string) =>
  (await sql<{ column_name: string }[]>`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table}`).map((r) => r.column_name);
const shapeOf = (where: postgres.PendingQuery<postgres.Row[]>) =>
  sql`select property_name, relationship_type, required, max_count, position from shape_fields where ${where} order by position`;

describe('the shapes', () => {
  it('are what a class and a kind of body offered: a vocabulary’s properties in the order they were offered, none required, none limited', async () => {
    expect(await shapeOf(sql`class_id = ${FIELDED}`)).toEqual([
      { property_name: 'project:budget', relationship_type: null, required: false, max_count: null, position: 0 },
      { property_name: 'project:lead', relationship_type: null, required: false, max_count: null, position: 1 },
      { property_name: 'project:phase', relationship_type: null, required: false, max_count: null, position: 2 },
    ]);
    expect(await shapeOf(sql`class_id = ${PLAIN}`)).toEqual([]);
    expect((await shapeOf(sql`body = 'document'`)).map((f) => f.property_name)).toEqual(['documents:abstract', 'documents:author', 'documents:description', 'documents:source']);
    expect(await shapeOf(sql`body in ('page', 'collection')`)).toEqual([]);
  });

  it('take the place of a class’s and a kind of body’s fields vocabulary', async () => {
    expect(await columns('node_classes')).not.toContain('fields_vocabulary');
    expect(await columns('body_field_vocabularies')).toEqual([]);
  });
});

describe('a shape’s field', () => {
  it('belongs to a class or a kind of body, is a property or a relationship type, once, with a maximum of at least one', async () => {
    await sql`insert into shape_fields (class_id, relationship_type, required, max_count, position) values (${PLAIN}, 'cites', true, 2, 0)`;
    await expect(sql`insert into shape_fields (class_id, body, property_name, position) values (${PLAIN}, 'page', 'project:lead', 1)`).rejects.toThrow(/shape_fields_target_check/);
    await expect(sql`insert into shape_fields (property_name, position) values ('project:lead', 1)`).rejects.toThrow(/shape_fields_target_check/);
    await expect(sql`insert into shape_fields (body, position) values ('page', 1)`).rejects.toThrow(/shape_fields_term_check/);
    await expect(sql`insert into shape_fields (body, property_name, relationship_type, position) values ('page', 'project:lead', 'cites', 1)`).rejects.toThrow(/shape_fields_term_check/);
    await expect(sql`insert into shape_fields (body, property_name, position) values ('folder', 'project:lead', 1)`).rejects.toThrow(/shape_fields_body_check/);
    await expect(sql`insert into shape_fields (body, property_name, max_count, position) values ('page', 'project:lead', 0, 1)`).rejects.toThrow(/shape_fields_max_count_check/);
    await expect(sql`insert into shape_fields (class_id, relationship_type, position) values (${PLAIN}, 'cites', 1)`).rejects.toThrow(/shape_fields_target_term_idx/);
    await expect(sql`insert into shape_fields (body, property_name, position) values ('document', 'project:missing', 9)`).rejects.toThrow(/shape_fields_property_fkey/);
  });

  it('goes with its term and with its class', async () => {
    await sql`delete from property_definitions where name = 'project:lead'`;
    expect((await shapeOf(sql`class_id = ${FIELDED}`)).map((f) => f.property_name)).toEqual(['project:budget', 'project:phase']);
    await sql`delete from node_classes where id = ${FIELDED}`;
    expect(await sql`select 1 from shape_fields where class_id = ${FIELDED}`).toEqual([]);
  });
});
