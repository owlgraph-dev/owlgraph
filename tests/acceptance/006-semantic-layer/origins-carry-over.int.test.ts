// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Where what an instance stored before comes from afterwards
// (docs/features/006-semantic-layer.md, criterion 36;
// migrations/0006_statement_origins.sql): a database the migrations before it
// built, holding values from a page's content and values set on nodes, links
// from a page, and the members of a curated and of a mirrored collection, is
// migrated, and the app's own code then reads it. The app's modules are loaded
// only once the database is migrated, and bound to it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMigrations } from '#lib/platform/migrate.server.ts';
import { createEmptyDatabase, dropDatabase, urlFor } from '#tests/support/databases.ts';
import { databaseName } from '#tests/e2e/testDb.ts';

const MIGRATIONS = path.resolve(import.meta.dirname, '..', '..', '..', 'migrations');
const ORIGINS = '0006_statement_origins.sql';
const ALL = readdirSync(MIGRATIONS).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
const BEFORE = ALL.filter((f) => f < ORIGINS);
// 0006 and every migration after it, as an upgrading instance runs them.
const UPGRADE = ALL.filter((f) => f >= ORIGINS);

const clone = databaseName(process.env.DATABASE_URL!);
const runUrl = urlFor(process.env.DATABASE_URL!, clone.replace(/_int_c\d+_[a-z0-9]+$/, ''));
// Named as a clone is (`<clone>m<n>`), so a crashed run's sweep removes it.
const name = `${clone}m6`;

const SPACE = '00000000-0000-4000-8000-000000000001';
const id = (n: number) => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [PAGE, TARGET, DOCUMENT, CURATED, MIRRORED] = [id(1), id(2), id(3), id(4), id(5)];

let dir: string;
let sql: postgres.Sql;
let tempUrl: string;
let app: typeof import('#lib/features/semantic/server.ts') & typeof import('#lib/features/graph/server.ts') & typeof import('#lib/features/pages/server.ts');

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'owlgraph-origins-carry-over-'));
  for (const file of BEFORE) copyFileSync(path.join(MIGRATIONS, file), path.join(dir, file));
  tempUrl = await createEmptyDatabase(runUrl, name);
  sql = postgres(tempUrl, { max: 1, onnotice: () => {} });
  expect((await runMigrations(sql, dir)).applied).toEqual(BEFORE);

  // Readable to anyone, so every read needs no viewer.
  await sql`update spaces set access_level = 'public' where id = ${SPACE}`;
  const nodes = [
    { id: PAGE, body: 'page' },
    { id: TARGET, body: 'page' },
    { id: DOCUMENT, body: 'document' },
    { id: CURATED, body: 'collection' },
    { id: MIRRORED, body: 'collection' },
  ];
  for (const [i, n] of nodes.entries()) {
    await sql`insert into nodes (id, body, slug, space_id, title, locale, visibility) values (${n.id}, ${n.body}, ${`node-${i}`}, ${SPACE}, ${`Node ${i}`}, 'en', 'public')`;
  }
  await sql`insert into pages (id, search_locale) values (${PAGE}, 'en'), (${TARGET}, 'en')`;
  await sql`insert into documents (id, source, external_url, search_locale) values (${DOCUMENT}, 'link', 'https://example.org/file', 'en')`;
  await sql`insert into collections (id, search_locale) values (${CURATED}, 'en')`;
  await sql`insert into collections (id, plugin, source_ref, search_locale) values (${MIRRORED}, 'mirror-example', '{"path":"/Shared"}', 'en')`;
  await sql`insert into relationship_types (slug, label) values ('cites', '{"en":"Cites"}'), ('contains', '{"en":"Contains"}')`;

  // A value from the page's content, values set on the page, the document and a collection.
  await sql`
    insert into node_properties (node_id, name, value, source) values
      (${PAGE}, 'core:status', 'open', 'inline'), (${PAGE}, 'core:owner', 'Ada', 'manual'),
      (${DOCUMENT}, 'documents:author', 'Grace', 'manual'), (${CURATED}, 'core:status', 'filed', 'manual')`;
  // Links the page made, typed and untyped; members of either collection.
  await sql`insert into edges (source_id, target_id, relationship_type) values (${PAGE}, ${TARGET}, null), (${PAGE}, ${DOCUMENT}, 'cites')`;
  await sql`insert into edges (source_id, target_id, relationship_type) values (${CURATED}, ${PAGE}, 'contains'), (${MIRRORED}, ${DOCUMENT}, 'contains')`;

  for (const file of UPGRADE) copyFileSync(path.join(MIGRATIONS, file), path.join(dir, file));
  expect((await runMigrations(sql, dir)).applied).toEqual(UPGRADE);
  // From here on the app's modules read the migrated instance.
  process.env.DATABASE_URL = tempUrl;
  app = {
    ...(await import('#lib/features/semantic/server.ts')),
    ...(await import('#lib/features/graph/server.ts')),
    ...(await import('#lib/features/pages/server.ts')),
  };
}, 180_000);

afterAll(async () => {
  const { db } = await import('#lib/platform/db.server.ts');
  await db.end({ timeout: 5 });
  await sql?.end({ timeout: 5 });
  await dropDatabase(runUrl, name);
  rmSync(dir, { recursive: true, force: true });
});

const BODY = (nodeId: string, plugin: string | null = null) => ({ kind: 'body' as const, nodeId, plugin });
const DIRECT = { kind: 'direct' as const };
const statedFrom = async (nodeId: string) =>
  (await app.getNodeRelationships(null, nodeId, { direction: 'outgoing' })).map((r) => [r.node.id, r.relationshipType, r.statements.map((s) => s.origin)]);

describe('an instance that upgrades', () => {
  it('006.36 a value from a page’s content is its body’s afterwards, and a value set on a node is direct', async () => {
    expect(await app.getNodeProperties(PAGE, null)).toEqual(
      expect.arrayContaining([
        { name: 'core:status', value: 'open', origins: [BODY(PAGE)] },
        { name: 'core:owner', value: 'Ada', origins: [DIRECT] },
      ])
    );
    expect(await app.getNodeProperties(DOCUMENT, null)).toEqual([{ name: 'documents:author', value: 'Grace', origins: [DIRECT] }]);
    expect(await app.getNodeProperties(CURATED, null)).toEqual([{ name: 'core:status', value: 'filed', origins: [DIRECT] }]);
  });

  it('006.36 every link a page made is its body’s', async () => {
    expect(await statedFrom(PAGE)).toEqual([[DOCUMENT, 'cites', [BODY(PAGE)]]]);
    // An untyped link is no relationship to list; its origin is the page's body all the same.
    expect(await sql`select origin_node_id, origin_plugin from edges where source_id = ${PAGE} and relationship_type is null`).toEqual([{ origin_node_id: PAGE, origin_plugin: null }]);
  });

  it('006.36 a curated collection’s members are direct, and a mirrored collection’s are its plugin’s', async () => {
    expect(await statedFrom(CURATED)).toEqual([[PAGE, 'contains', [DIRECT]]]);
    expect(await statedFrom(MIRRORED)).toEqual([[DOCUMENT, 'contains', [BODY(MIRRORED, 'mirror-example')]]]);
  });

  it('006.36 the page’s next save replaces what its content stated before, and what was set on it stays', async () => {
    await app.saveDoc(PAGE, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Rewritten.' }] }] });
    expect(await app.getNodeProperties(PAGE, null)).toEqual([{ name: 'core:owner', value: 'Ada', origins: [DIRECT] }]);
    expect(await sql`select target_id from edges where source_id = ${PAGE}`).toEqual([]);
    expect(await statedFrom(CURATED)).toEqual([[PAGE, 'contains', [DIRECT]]]);
  });
});
