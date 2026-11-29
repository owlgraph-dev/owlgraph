// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// migrations/0007_vocabularies.sql on a database the migrations before it
// built: the vocabularies it makes of the property groups and of the prefixes
// in use, what a term's vocabulary holds to, and what is left of the groups
// (docs/adr/0021-the-semantic-layer-follows-rdfs-and-owl-and-a-class-has-a-shape.md).
// What every stored name means afterwards is spec 006's, in
// tests/acceptance/006-semantic-layer/vocabularies-carry-over.int.test.ts. It
// goes with the migration when the migrations are squashed into a baseline.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMigrations } from './migrate.server';
import { createEmptyDatabase, dropDatabase, urlFor } from '#tests/support/databases.ts';
import { databaseName } from '#tests/e2e/testDb.ts';

const MIGRATIONS = path.resolve(import.meta.dirname, '..', '..', '..', 'migrations');
const VOCABULARIES = '0007_vocabularies.sql';
const BEFORE = readdirSync(MIGRATIONS).filter((f) => /^\d{4}_.*\.sql$/.test(f) && f < VOCABULARIES).sort();

const clone = databaseName(process.env.DATABASE_URL!);
const runUrl = urlFor(process.env.DATABASE_URL!, clone.replace(/_int_c\d+_[a-z0-9]+$/, ''));
// Named as a clone is (`<clone>m<n>`), so a crashed run's sweep removes it.
const name = `${clone}m7`;

const SPACE = '00000000-0000-4000-8000-000000000001';
const PAGE = '90000000-0000-4000-8000-000000000001';
const OTHER = '90000000-0000-4000-8000-000000000002';
const CLASS = '90000000-0000-4000-8000-0000000000c1';
const GROUP_CREATED = '2026-01-02T03:04:05.000Z';

let dir: string;
let sql: postgres.Sql;

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'owlgraph-vocabularies-'));
  for (const file of BEFORE) copyFileSync(path.join(MIGRATIONS, file), path.join(dir, file));
  sql = postgres(await createEmptyDatabase(runUrl, name), { max: 1, onnotice: () => {} });
  expect((await runMigrations(sql, dir)).applied).toEqual(BEFORE);

  await sql`insert into nodes (id, body, slug, space_id, title, locale) values (${PAGE}, 'page', 'a-page', ${SPACE}, 'A page', 'en'), (${OTHER}, 'page', 'other', ${SPACE}, 'Other', 'en')`;
  await sql`insert into pages (id, search_locale) values (${PAGE}, 'en'), (${OTHER}, 'en')`;
  // A group of the instance's own, its property, and a class whose fields it gives.
  await sql`insert into property_groups (slug, label, description, created_at) values ('project', '{"en":"Project"}', '{"en":"Project fields"}', ${GROUP_CREATED})`;
  await sql`insert into property_definitions (name, group_slug, label, datatype) values ('project:phase', 'project', '{"en":"Phase"}', 'text')`;
  await sql`insert into node_classes (id, slug, label, property_group) values (${CLASS}, 'topic', '{"en":"Topic"}', 'project')`;
  await sql`insert into relationship_types (slug, label) values ('cites', '{"en":"Cites"}')`;
  // Prefixes in use with no group behind them, on a node and on an edge; the
  // reserved one, and one no IRI could take, make none.
  await sql`
    insert into node_properties (node_id, name, value, origin_node_id) values
      (${PAGE}, 'legacy:code', 'L1', ${PAGE}), (${PAGE}, 'parameter:slot', 'x', null), (${PAGE}, 'not a prefix:x', 'y', null), (${PAGE}, 'bare', 'z', null)`;
  const [edge] = await sql<{ id: string }[]>`insert into edges (source_id, target_id, relationship_type, origin_node_id) values (${PAGE}, ${OTHER}, 'cites', ${PAGE}) returning id`;
  await sql`insert into edge_properties (edge_id, name, value) values (${edge.id}, 'edgy:weight', '3')`;

  copyFileSync(path.join(MIGRATIONS, VOCABULARIES), path.join(dir, VOCABULARIES));
  expect((await runMigrations(sql, dir)).applied).toEqual([VOCABULARIES]);
});

afterAll(async () => {
  await sql?.end({ timeout: 5 });
  await dropDatabase(runUrl, name);
  rmSync(dir, { recursive: true, force: true });
});

const columns = async (table: string) =>
  (await sql<{ column_name: string }[]>`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table}`).map((r) => r.column_name);

describe('the vocabularies', () => {
  it('are the instance’s own, every group with its label, description and date, and every prefix a stored value uses with no group behind it', async () => {
    const rows = await sql<{ prefix: string; iri: string | null; label: unknown; description: unknown; created_at: Date }[]>`
      select prefix, iri, label, description, created_at from vocabularies order by prefix`;
    expect(rows.map((r) => r.prefix)).toEqual(['', 'core', 'documents', 'edgy', 'legacy', 'project']);
    expect(rows.every((r) => r.iri === null)).toBe(true);
    const of = (prefix: string) => rows.find((r) => r.prefix === prefix)!;
    expect(of('')).toMatchObject({ label: { en: 'Own vocabulary', de: 'Eigenes Vokabular' } });
    expect(of('project')).toMatchObject({ label: { en: 'Project' }, description: { en: 'Project fields' } });
    expect(of('project').created_at.toISOString()).toBe(GROUP_CREATED);
    expect(of('documents')).toMatchObject({ label: { en: 'Documents', de: 'Dokumente' } });
    // The baseline's description of core named the groups.
    expect(of('core').description).toEqual({ en: 'The default prefix for properties.', de: 'Das Standardpräfix für Eigenschaften.' });
    expect(of('legacy')).toMatchObject({ label: {}, description: {} });
  });

  it('take the groups’ place: a property names its vocabulary, every relationship type and class is the instance’s own, and a class and a kind of body name the vocabulary of their fields', async () => {
    expect(await columns('property_groups')).toEqual([]);
    expect(await columns('body_property_groups')).toEqual([]);
    expect(await columns('property_definitions')).not.toContain('group_slug');
    expect(await sql`select name, vocabulary from property_definitions where name = 'project:phase'`).toEqual([{ name: 'project:phase', vocabulary: 'project' }]);
    expect(await sql`select slug, vocabulary from relationship_types`).toEqual([{ slug: 'cites', vocabulary: '' }]);
    expect(await sql`select slug, vocabulary, fields_vocabulary from node_classes`).toEqual([{ slug: 'topic', vocabulary: '', fields_vocabulary: 'project' }]);
    expect(await sql`select body, vocabulary, position from body_field_vocabularies`).toEqual([{ body: 'document', vocabulary: 'documents', position: 0 }]);
  });
});

describe('a term and its vocabulary', () => {
  it('is named by its vocabulary’s prefix, or bare in the instance’s own, in a vocabulary that exists', async () => {
    await sql`insert into property_definitions (name, vocabulary) values ('plain', '')`;
    await sql`insert into relationship_types (slug, vocabulary, label) values ('project:leads', 'project', '{}')`;
    await sql`insert into node_classes (slug, vocabulary, label) values ('project:Milestone', 'project', '{}')`;
    await expect(sql`insert into property_definitions (name, vocabulary) values ('core:x', 'project')`).rejects.toThrow(/property_definitions_name_matches_vocabulary_check/);
    await expect(sql`insert into property_definitions (name, vocabulary) values ('project:y', '')`).rejects.toThrow(/property_definitions_name_matches_vocabulary_check/);
    await expect(sql`insert into relationship_types (slug, vocabulary, label) values ('project', 'project', '{}')`).rejects.toThrow(/relationship_types_slug_matches_vocabulary_check/);
    await expect(sql`insert into node_classes (slug, vocabulary, label) values ('legacy:Thing', '', '{}')`).rejects.toThrow(/node_classes_slug_matches_vocabulary_check/);
    await expect(sql`insert into node_classes (slug, vocabulary, label) values ('nowhere:Thing', 'nowhere', '{}')`).rejects.toThrow(/node_classes_vocabulary_fkey/);
  });

  it('keeps a vocabulary while it holds a term or gives fields, and its prefix and IRI to the forms an IRI takes', async () => {
    await expect(sql`delete from vocabularies where prefix = 'project'`).rejects.toThrow(/_fkey/);
    await expect(sql`delete from vocabularies where prefix = 'documents'`).rejects.toThrow(/_fkey/);
    await expect(sql`insert into vocabularies (prefix) values ('parameter')`).rejects.toThrow(/vocabularies_prefix_reserved_check/);
    await expect(sql`insert into vocabularies (prefix) values ('a b')`).rejects.toThrow(/vocabularies_prefix_format_check/);
    await expect(sql`insert into vocabularies (prefix, iri) values ('dc', 'https://purl.org/dc/terms')`).rejects.toThrow(/vocabularies_iri_format_check/);
    await sql`insert into vocabularies (prefix, iri) values ('dc', 'http://purl.org/dc/terms/'), ('skos', 'http://www.w3.org/2004/02/skos/core#')`;
    await expect(sql`insert into vocabularies (prefix, iri) values ('dcterms', 'http://purl.org/dc/terms/')`).rejects.toThrow(/vocabularies_iri_key/);
  });
});
