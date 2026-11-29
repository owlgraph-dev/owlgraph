// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// migrations/0009_term_relations.sql on a database the migrations before it
// built: the terms it finds keep what they were, with no parent, no inverse
// name and no domain or range, and what a term's relations hold to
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
const TERM_RELATIONS = '0009_term_relations.sql';
const BEFORE = readdirSync(MIGRATIONS).filter((f) => /^\d{4}_.*\.sql$/.test(f) && f < TERM_RELATIONS).sort();

const clone = databaseName(process.env.DATABASE_URL!);
const runUrl = urlFor(process.env.DATABASE_URL!, clone.replace(/_int_c\d+_[a-z0-9]+$/, ''));
// Named as a clone is (`<clone>m<n>`), so a crashed run's sweep removes it.
const name = `${clone}m10`;

const PERSON = 'b0000000-0000-4000-8000-0000000000d1';

let dir: string;
let sql: postgres.Sql;

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'owlgraph-term-relations-'));
  for (const file of BEFORE) copyFileSync(path.join(MIGRATIONS, file), path.join(dir, file));
  sql = postgres(await createEmptyDatabase(runUrl, name), { max: 1, onnotice: () => {} });
  expect((await runMigrations(sql, dir)).applied).toEqual(BEFORE);

  await sql`insert into vocabularies (prefix, label) values ('org', '{"en":"Organisation"}')`;
  await sql`insert into property_definitions (name, vocabulary, label, datatype) values ('org:email', 'org', '{"en":"Email"}', 'text')`;
  await sql`insert into relationship_types (slug, vocabulary, label, inverse_label) values ('org:leads', 'org', '{"en":"Leads"}', '{"en":"Led by"}')`;
  await sql`insert into node_classes (id, slug, label) values (${PERSON}, 'person', '{"en":"Person"}')`;

  copyFileSync(path.join(MIGRATIONS, TERM_RELATIONS), path.join(dir, TERM_RELATIONS));
  expect((await runMigrations(sql, dir)).applied).toEqual([TERM_RELATIONS]);
});

afterAll(async () => {
  await sql?.end({ timeout: 5 });
  await dropDatabase(runUrl, name);
  rmSync(dir, { recursive: true, force: true });
});

/** The constraint a statement breaks, or null when it is made. */
async function refusal(statement: (tx: postgres.TransactionSql) => Promise<unknown>): Promise<string | null> {
  try {
    // Undone either way: each attempt starts from what the test set up.
    await sql.begin(async (tx) => {
      await statement(tx);
      throw new Error('rollback');
    });
  } catch (e) {
    const error = e as { message: string; constraint_name?: string };
    return error.message === 'rollback' ? null : (error.constraint_name ?? error.message);
  }
  return null;
}

describe('the terms the migration finds', () => {
  it('keep what they were, with no parent, no inverse name and no domain or range', async () => {
    expect(await sql`select name, label, datatype, parent_name, domain_class_id, domain_infers from property_definitions where name = 'org:email'`).toEqual([
      { name: 'org:email', label: { en: 'Email' }, datatype: 'text', parent_name: null, domain_class_id: null, domain_infers: false },
    ]);
    expect(
      await sql`select slug, label, inverse_label, parent_slug, inverse_name, domain_class_id, domain_infers, range_class_id, range_infers from relationship_types where slug = 'org:leads'`
    ).toEqual([
      {
        slug: 'org:leads',
        label: { en: 'Leads' },
        inverse_label: { en: 'Led by' },
        parent_slug: null,
        inverse_name: null,
        domain_class_id: null,
        domain_infers: false,
        range_class_id: null,
        range_infers: false,
      },
    ]);
  });
});

describe('a term’s relations', () => {
  it('hold to their kind: a parent is a term of the same kind and never the term itself, an inverse name is of the type’s vocabulary, never its own name, and no two types share one', async () => {
    expect(await refusal((tx) => tx`update property_definitions set parent_name = 'org:email' where name = 'org:email'`)).toBe('property_definitions_parent_not_self_check');
    expect(await refusal((tx) => tx`update property_definitions set parent_name = 'org:leads' where name = 'org:email'`)).toBe('property_definitions_parent_fkey');
    expect(await refusal((tx) => tx`update relationship_types set parent_slug = 'org:leads' where slug = 'org:leads'`)).toBe('relationship_types_parent_not_self_check');
    expect(await refusal((tx) => tx`update relationship_types set parent_slug = 'org:email' where slug = 'org:leads'`)).toBe('relationship_types_parent_fkey');

    expect(await refusal((tx) => tx`update relationship_types set inverse_name = 'led-by' where slug = 'org:leads'`)).toBe('relationship_types_inverse_matches_vocabulary_check');
    expect(await refusal((tx) => tx`update relationship_types set inverse_name = 'org:leads' where slug = 'org:leads'`)).toBe('relationship_types_inverse_not_self_check');
    expect(await refusal((tx) => tx`update relationship_types set inverse_name = 'org:led-by' where slug = 'org:leads'`)).toBeNull();
    await sql`insert into relationship_types (slug, vocabulary, label) values ('org:manages', 'org', '{}')`;
    await sql`update relationship_types set inverse_name = 'org:led-by' where slug = 'org:leads'`;
    expect(await refusal((tx) => tx`update relationship_types set inverse_name = 'org:led-by' where slug = 'org:manages'`)).toBe('relationship_types_inverse_name_key');
  });

  it('name a class as a domain or a range, which infers only when one is named, and a class so named is not deleted', async () => {
    expect(await refusal((tx) => tx`update property_definitions set domain_infers = true where name = 'org:email'`)).toBe('property_definitions_domain_infers_check');
    expect(await refusal((tx) => tx`update relationship_types set domain_infers = true where slug = 'org:leads'`)).toBe('relationship_types_domain_infers_check');
    expect(await refusal((tx) => tx`update relationship_types set range_infers = true where slug = 'org:leads'`)).toBe('relationship_types_range_infers_check');

    await sql`update property_definitions set domain_class_id = ${PERSON}, domain_infers = true where name = 'org:email'`;
    await sql`update relationship_types set domain_class_id = ${PERSON}, range_class_id = ${PERSON}, range_infers = true where slug = 'org:leads'`;
    expect(await refusal((tx) => tx`delete from node_classes where id = ${PERSON}`)).toMatch(/^(property_definitions|relationship_types)_(domain|range)_class_fkey$/);
  });
});
