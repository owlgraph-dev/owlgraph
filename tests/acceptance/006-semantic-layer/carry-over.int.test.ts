// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// What an instance carries over when the type classes go
// (docs/features/006-semantic-layer.md, criteria 34 and 35;
// migrations/0005_node_bodies.sql): a database the migrations before it built,
// holding classes of its own at several depths, plain and classed nodes,
// values, relationships and query blocks that name the type classes, is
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
const BODIES = '0005_node_bodies.sql';
const ALL = readdirSync(MIGRATIONS).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
const BEFORE = ALL.filter((f) => f < BODIES);
// 0005 and every migration after it, as an upgrading instance runs them: the app's code reads the schema they leave.
const UPGRADE = ALL.filter((f) => f >= BODIES);

const clone = databaseName(process.env.DATABASE_URL!);
const runUrl = urlFor(process.env.DATABASE_URL!, clone.replace(/_int_c\d+_[a-z0-9]+$/, ''));
// Named as a clone is (`<clone>m<n>`), so a crashed run's sweep removes it.
const name = `${clone}m4`;

const SPACE = '00000000-0000-4000-8000-000000000001';
const ROOT = '00000000-0000-4000-8000-000000000002';
const PAGE = '00000000-0000-4000-8000-000000000003';
const DOCUMENT = '00000000-0000-4000-8000-000000000004';
const COLLECTION = '00000000-0000-4000-8000-000000000005';
const id = (n: number) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// The instance's own classes: page › topic › subtopic, document › invoice and
// report, collection › dossier.
const CLASSES = [
  { id: id(901), slug: 'topic', label: { en: 'Topic', de: 'Thema' }, parent: PAGE, parentKind: 'type', type: 'page' },
  { id: id(902), slug: 'subtopic', label: { en: 'Subtopic' }, parent: id(901), parentKind: 'domain', type: 'page' },
  { id: id(903), slug: 'invoice', label: { en: 'Invoice' }, parent: DOCUMENT, parentKind: 'type', type: 'document' },
  { id: id(904), slug: 'report', label: { en: 'Report' }, parent: DOCUMENT, parentKind: 'type', type: 'document' },
  { id: id(905), slug: 'dossier', label: { en: 'Dossier' }, parent: COLLECTION, parentKind: 'type', type: 'collection' },
];
const [TOPIC, SUBTOPIC, INVOICE, REPORT, DOSSIER] = CLASSES.map((c) => c.id);

// Plain and classed nodes of each type; a node with no class of its own states its type class.
const NODES = [
  { id: id(1), type: 'page', classes: [PAGE] },
  { id: id(2), type: 'page', classes: [TOPIC] },
  { id: id(3), type: 'page', classes: [SUBTOPIC] },
  { id: id(4), type: 'document', classes: [DOCUMENT] },
  { id: id(5), type: 'document', classes: [INVOICE] },
  { id: id(6), type: 'document', classes: [INVOICE, REPORT] },
  { id: id(7), type: 'collection', classes: [COLLECTION] },
  { id: id(8), type: 'collection', classes: [DOSSIER] },
];
// The page holding the query blocks, a plain page too, and a version of it.
const HOLDER = id(9);
const VERSION = id(10);

type Filter = Record<string, unknown>;
const cls = (value: string, extra: Filter = {}) => ({ intrinsic: { field: 'CLASS_ID', operator: 'EQ', value, ...extra } });
const notCls = (value: string, extra: Filter = {}) => ({ intrinsic: { field: 'CLASS_ID', operator: 'NEQ', value, ...extra } });
const anyCls = (values: string[], extra: Filter = {}) => ({ intrinsic: { field: 'CLASS_ID', operator: 'IN', values, ...extra } });
const EXACT = { classMatch: 'EXACT' };
const body = (operator: string, value: string | string[]) => ({ intrinsic: { field: 'BODY', operator, ...(Array.isArray(value) ? { values: value } : { value }) } });
const HAS_CLASS = { intrinsic: { field: 'CLASS_ID', operator: 'EXISTS' } };
const NO_CLASS = { intrinsic: { field: 'CLASS_ID', operator: 'NOT_EXISTS' } };
const LOCALE = { intrinsic: { field: 'LOCALE', operator: 'EQ', value: 'en' } };

// Every form a stored filter takes that names a type class, the root or the
// field `type`, and what it reads afterwards.
const FORMS: { name: string; old: Filter; now: Filter }[] = [
  { name: 'the field type', old: { intrinsic: { field: 'TYPE', operator: 'EQ', value: 'document' } }, now: body('EQ', 'document') },
  { name: 'is a page', old: cls(PAGE), now: body('EQ', 'page') },
  { name: 'is not a page', old: notCls(PAGE), now: body('NEQ', 'page') },
  { name: 'is exactly a page', old: cls(PAGE, EXACT), now: { and: [body('EQ', 'page'), NO_CLASS] } },
  { name: 'is not exactly a page', old: notCls(PAGE, EXACT), now: { or: [body('NEQ', 'page'), HAS_CLASS] } },
  { name: 'is any of document and topic', old: anyCls([DOCUMENT, TOPIC]), now: { or: [body('IN', ['document']), anyCls([TOPIC])] } },
  { name: 'is exactly any of page and invoice', old: anyCls([PAGE, INVOICE], EXACT), now: { or: [{ and: [body('IN', ['page']), NO_CLASS] }, anyCls([INVOICE], EXACT)] } },
  { name: 'is any of page and collection', old: anyCls([PAGE, COLLECTION]), now: body('IN', ['page', 'collection']) },
  { name: 'is a node', old: cls(ROOT), now: { or: [HAS_CLASS, NO_CLASS] } },
  { name: 'is exactly a node', old: cls(ROOT, EXACT), now: { and: [HAS_CLASS, NO_CLASS] } },
  { name: 'is not a node', old: notCls(ROOT), now: { and: [HAS_CLASS, NO_CLASS] } },
  { name: 'joins its and', old: { and: [LOCALE, cls(PAGE, EXACT)] }, now: { and: [LOCALE, body('EQ', 'page'), NO_CLASS] } },
  { name: 'joins its or', old: { or: [cls(TOPIC), notCls(PAGE, EXACT)] }, now: { or: [cls(TOPIC), body('NEQ', 'page'), HAS_CLASS] } },
  { name: 'nests in an or', old: { or: [LOCALE, cls(DOCUMENT, EXACT)] }, now: { or: [LOCALE, { and: [body('EQ', 'document'), NO_CLASS] }] } },
  { name: 'a class of the instance’s own', old: { and: [cls(TOPIC), cls(INVOICE, EXACT)] }, now: { and: [cls(TOPIC), cls(INVOICE, EXACT)] } },
];

const block = (blockId: string, attrs: Filter, content: unknown[] = []) => ({ type: 'queryBlock', attrs: { blockId, traversal: null, filter: null, ...attrs }, content });
// A parameter: its name in the mark, its placeholder the text, which no rewrite touches.
const marked = (propName: string) => ({ type: 'text', text: 'placeholder', marks: [{ type: 'semanticProperty', attrs: { propName } }] });
const html = (value: string) => ({ type: 'htmlBlock', attrs: { blockId: 'h', html: value } });
const TOKENS = '<p>{{{type}}} {{{type:text}}} {{{parameter:type}}} {{{class}}}</p>';
// The names a query block stores beside its filter: a traversal, a sort, a mapping and its template.
const names = (start: Filter, target: Filter, sortBy: string, mapped: string, tokens: string, mark: string) =>
  block(
    'names',
    {
      traversal: { start: { filter: start }, steps: [{ edge: { type: 'cites', direction: 'OUTGOING' }, targetFilter: target, repeat: 1 }] },
      orderBy: { kind: 'INTRINSIC', name: sortBy, direction: 'ASC' },
      mapping: { [mapped]: { source: mapped }, kind: { source: mapped, transform: { id: 'upper' } } },
    },
    [{ type: 'paragraph', content: [marked(mark), marked('parameter:type')] }, html(tokens)]
  );
const OUTSIDE = [{ type: 'paragraph', content: [marked('type')] }, html(TOKENS)];
const doc = {
  type: 'doc',
  content: [
    ...OUTSIDE,
    ...FORMS.map((f, i) => block(`form-${i}`, { filter: f.old })),
    names(cls(PAGE, EXACT), { intrinsic: { field: 'TYPE', operator: 'IN', values: ['document'] } }, 'type', 'type', TOKENS, 'type'),
  ],
};
const expected = {
  type: 'doc',
  content: [
    ...OUTSIDE,
    ...FORMS.map((f, i) => block(`form-${i}`, { filter: f.now })),
    names({ and: [body('EQ', 'page'), NO_CLASS] }, body('IN', ['document']), 'body', 'body', '<p>{{{body}}} {{{body:text}}} {{{parameter:type}}} {{{class}}}</p>', 'body'),
  ],
};

// A class condition as the query engine read it before: over the classes a
// node states, a class and its subclasses unless EXACT, none of them for NEQ.
function oldWhere(f: Filter): string {
  if (Array.isArray(f.and)) return `(${(f.and as Filter[]).map(oldWhere).join(' and ')})`;
  if (Array.isArray(f.or)) return `(${(f.or as Filter[]).map(oldWhere).join(' or ')})`;
  const c = f.intrinsic as { field: string; operator: string; value?: string; values?: string[]; classMatch?: string };
  const list = (c.operator === 'IN' ? c.values! : [c.value!]).map((v) => `'${v}'`).join(', ');
  if (c.field === 'TYPE') return c.operator === 'NEQ' ? `n.type <> ${list}` : `n.type in (${list})`;
  if (c.field === 'LOCALE') return `n.locale in (${list})`;
  const among =
    c.classMatch === 'EXACT'
      ? `s.class_id in (${list})`
      : `s.class_id in (with recursive down as (select id from node_classes where id in (${list}) union select k.id from node_classes k join down on k.parent_id = down.id) select id from down)`;
  const has = `exists (select 1 from node_class_statements s where s.node_id = n.id and ${among})`;
  return c.operator === 'NEQ' ? `not ${has}` : has;
}

let dir: string;
let sql: postgres.Sql;
let tempUrl: string;
let app: typeof import('#lib/features/semantic/server.ts') & typeof import('#lib/features/query/server.ts') & typeof import('#lib/features/query/index.ts');
const before: { matches: string[][]; values: unknown; edges: unknown } = { matches: [], values: null, edges: null };

const valuesOf = () => sql`select node_id, name, value from node_properties order by node_id, name`;
const edgesOf = () => sql`
  select e.source_id, e.target_id, e.relationship_type, coalesce(json_agg(json_build_object('name', p.name, 'value', p.value)) filter (where p.name is not null), '[]') as properties
  from edges e left join edge_properties p on p.edge_id = e.id group by e.id order by e.source_id, e.target_id`;

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'owlgraph-carry-over-'));
  for (const file of BEFORE) copyFileSync(path.join(MIGRATIONS, file), path.join(dir, file));
  tempUrl = await createEmptyDatabase(runUrl, name);
  sql = postgres(tempUrl, { max: 1, onnotice: () => {} });
  expect((await runMigrations(sql, dir)).applied).toEqual(BEFORE);

  // Readable to anyone, so a list needs no viewer.
  await sql`update spaces set access_level = 'public' where id = ${SPACE}`;
  for (const c of CLASSES) {
    await sql`
      insert into node_classes (id, slug, label, kind, parent_id, parent_kind, node_type, parent_node_type)
      values (${c.id}, ${c.slug}, ${sql.json(c.label)}, 'domain', ${c.parent}, ${c.parentKind}, ${c.type}, ${c.type})`;
  }
  for (const [i, n] of [...NODES, { id: HOLDER, type: 'page', classes: [PAGE] }].entries()) {
    await sql`insert into nodes (id, type, slug, space_id, title, locale, visibility) values (${n.id}, ${n.type}, ${`node-${i}`}, ${SPACE}, ${`Node ${i}`}, 'en', 'public')`;
    for (const c of n.classes) await sql`insert into node_class_statements (node_id, class_id, node_type) values (${n.id}, ${c}, ${n.type})`;
    if (n.type === 'page') await sql`insert into pages (id, doc, search_locale) values (${n.id}, ${n.id === HOLDER ? sql.json(doc as never) : '{"type":"doc","content":[]}'}, 'en')`;
    if (n.type === 'document') await sql`insert into documents (id, source, external_url, search_locale) values (${n.id}, 'link', 'https://example.org/file', 'en')`;
    if (n.type === 'collection') await sql`insert into collections (id, search_locale) values (${n.id}, 'en')`;
  }
  await sql`insert into node_versions (id, node_id, version_no, kind) values (${VERSION}, ${HOLDER}, 1, 'manual')`;
  await sql`insert into page_versions (version_id, doc) values (${VERSION}, ${sql.json(doc as never)})`;
  await sql`insert into relationship_types (slug, label) values ('cites', '{"en":"Cites"}')`;
  await sql`insert into node_properties (node_id, name, value) values (${id(2)}, 'core:status', 'open'), (${id(4)}, 'documents:author', 'Ada'), (${id(8)}, 'core:status', 'filed')`;
  const [cites] = await sql<{ id: string }[]>`insert into edges (source_id, target_id, relationship_type) values (${id(1)}, ${id(5)}, 'cites') returning id`;
  await sql`insert into edge_properties (edge_id, name, value) values (${cites.id}, 'core:year', '2024')`;
  await sql`insert into edges (source_id, target_id) values (${id(7)}, ${id(3)}), (${id(6)}, ${id(1)})`;

  before.matches = [];
  for (const f of FORMS) before.matches.push((await sql.unsafe<{ id: string }[]>(`select n.id from nodes n where ${oldWhere(f.old)} order by n.id`)).map((r) => r.id));
  before.values = await valuesOf();
  before.edges = await edgesOf();

  for (const file of UPGRADE) copyFileSync(path.join(MIGRATIONS, file), path.join(dir, file));
  expect((await runMigrations(sql, dir)).applied).toEqual(UPGRADE);
  // From here on the app's modules read the migrated instance; loaded here, so no test waits on them.
  process.env.DATABASE_URL = tempUrl;
  app = {
    ...(await import('#lib/features/semantic/server.ts')),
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

describe('an instance that upgrades', () => {
  it('006.34 loses no class of its own making, no property value and no relationship: every node keeps its classes, and its kind of body takes a type class’s place', async () => {
    const classes = await sql<{ id: string; slug: string; label: unknown; parent_id: string | null }[]>`select id, slug, label, parent_id from node_classes order by slug`;
    expect(classes).toEqual(
      CLASSES.map((c) => ({ id: c.id, slug: c.slug, label: c.label, parent_id: c.parentKind === 'domain' ? c.parent : null })).sort((a, b) => a.slug.localeCompare(b.slug))
    );
    for (const n of NODES) {
      const [row] = await sql<{ body: string }[]>`select body from nodes where id = ${n.id}`;
      expect(row.body, n.id).toBe(n.type);
      const stated = (await sql<{ class_id: string }[]>`select class_id from node_class_statements where node_id = ${n.id} order by class_id`).map((r) => r.class_id);
      expect(stated, n.id).toEqual(n.classes.filter((c) => CLASSES.some((k) => k.id === c)).sort());
    }
    expect(await valuesOf()).toEqual(before.values);
    expect(await edgesOf()).toEqual(before.edges);

    // What the document type class gave every document, its kind of body gives: the plain one is offered the documents fields.
    const plain = await app.getNodeClassFields(id(4));
    expect(plain?.classes).toEqual([]);
    expect(plain?.definitions.map((d) => d.name)).toEqual(expect.arrayContaining(['documents:author', 'documents:source', 'documents:description', 'documents:abstract']));
    const invoice = await app.getNodeClassFields(id(5));
    expect(invoice?.classes.map((c) => c.slug)).toEqual(['invoice']);
    expect(invoice?.definitions.map((d) => d.name)).toContain('documents:author');
  });

  it('006.35 every filter and template rewritten from a type class to the kind of body, at any depth, in a page and in its stored versions', async () => {
    const [page] = await sql<{ doc: unknown }[]>`select doc from pages where id = ${HOLDER}`;
    const [version] = await sql<{ doc: unknown }[]>`select doc from page_versions where version_id = ${VERSION}`;
    expect(page.doc).toEqual(expected);
    expect(version.doc).toEqual(expected);
  });

  it('006.35 a filter that named a type class finds the same nodes as before', async () => {
    const [page] = await sql<{ doc: { content: { attrs?: { blockId?: string; filter?: Filter } }[] } }[]>`select doc from pages where id = ${HOLDER}`;
    for (const [i, form] of FORMS.entries()) {
      const stored = page.doc.content.find((n) => n.attrs?.blockId === `form-${i}`)!.attrs!.filter!;
      const filter = app.fromWireFilter(stored as never);
      app.validateFilterShape(filter);
      app.validateFilterOperators(filter, new Map());
      const rows = await app.findNodesByFilter(null, filter, new Map(), { scope: 'node', first: 100, offset: 0 });
      expect(rows.map((r) => r.id).sort(), form.name).toEqual(before.matches[i]);
    }
  });
});
