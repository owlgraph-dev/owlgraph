// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '#lib/features/auth/server.ts';
import type { NodeFilterInput, WireNodeFilter } from '#lib/features/query/index.ts';
import { listNodes, traverse } from '#lib/features/query/server.ts';
import { createVocabulary, upsertNodeClass, upsertPropertyDefinition, upsertRelationshipType } from '#lib/features/semantic/server.ts';
import { db } from '#lib/platform/db.server.ts';
import { userOf } from '#tests/integration/users.ts';

// What a reader waits for (docs/features/006-semantic-layer.md, criterion 38),
// on this file's own database grown to the reference size: 20,000 nodes, one
// in ten restricted to its owner, half with a value of a property whose
// domain infers a class, one relationship from each to the next whose range
// infers another, and a class stated on one in five. The time is the fastest
// of three runs, so a busy machine's pause is not counted against a query.

const NODES = 20_000;
const BUDGET_MS = 1000;

let viewer: SessionUser;
let agent: string;
let work: string;
beforeAll(async () => {
  const owner = await userOf('admin');
  // An editor the restricted nodes are not shared with.
  viewer = await userOf('editorC');
  await createVocabulary({ prefix: 'perf', label: { en: 'Performance' } });
  agent = (await upsertNodeClass({ slug: 'perf-agent', label: { en: 'Agent' } })).id;
  const person = (await upsertNodeClass({ slug: 'perf-person', label: { en: 'Person' }, parentId: agent })).id;
  work = (await upsertNodeClass({ slug: 'perf-work', label: { en: 'Work' } })).id;
  await upsertPropertyDefinition({ localName: 'date', vocabulary: 'perf' });
  await upsertPropertyDefinition({ localName: 'born', vocabulary: 'perf', parent: 'perf:date', domainClassId: person, domainInfers: true });
  await upsertRelationshipType({ slug: 'perf:related' });
  await upsertRelationshipType({ slug: 'perf:wrote', parent: 'perf:related', inverseName: 'perf:written-by', rangeClassId: work, rangeInfers: true });

  // One transaction: one connection, which the temporary table belongs to.
  await db.begin(async (sql) => {
    await sql`
      insert into nodes (slug, space_id, title, locale, created_by, visibility)
      select 'perf-node-' || g, (select id from spaces order by created_at limit 1), 'Perf node ' || g, 'en', ${owner.id},
        case when g % 10 = 0 then 'restricted' end
      from generate_series(1, ${NODES}) g`;
    await sql`
      create temporary table perf_nodes as
      select id, substring(slug from 11)::int as n from nodes where slug like 'perf-node-%'`;
    await sql`insert into node_properties (node_id, name, value) select id, 'perf:born', (1800 + n % 200)::text from perf_nodes where n % 2 = 0`;
    await sql`insert into node_class_statements (node_id, class_id) select id, ${person}::uuid from perf_nodes where n % 5 = 0`;
    await sql`
      insert into edges (source_id, target_id, relationship_type)
      select a.id, b.id, 'perf:wrote' from perf_nodes a join perf_nodes b on b.n = a.n + 1`;
    await sql`drop table perf_nodes`;
  });
  // As autovacuum would have it on an instance of this size.
  await db`analyze`;
}, 120_000);

async function fastest(run: () => Promise<unknown>): Promise<number> {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const started = performance.now();
    await run();
    best = Math.min(best, performance.now() - started);
  }
  return best;
}

describe('what a reader waits for', () => {
  it('006.38 a query whose conditions use inference answers any viewer in under a second, with its count, on a graph of 20,000 nodes', async () => {
    const conditions: [string, WireNodeFilter][] = [
      ['a class with its subclasses, from a domain', { intrinsic: { field: 'CLASS_ID', operator: 'EQ', value: agent } }],
      ['a class from a range', { intrinsic: { field: 'CLASS_ID', operator: 'EQ', value: work } }],
      ['no class at all', { intrinsic: { field: 'CLASS_ID', operator: 'NOT_EXISTS' } }],
      ['a term with those below it', { property: { name: 'perf:date', operator: 'EXISTS' } }],
      ['a relationship type with those below it', { edge: { type: 'perf:related', direction: 'OUTGOING' } }],
      ['an inverse name', { edge: { type: 'perf:written-by', direction: 'OUTGOING' } }],
    ];
    for (const [name, filter] of conditions) {
      let total = 0;
      const ms = await fastest(async () => {
        total = (await listNodes(viewer, { filter, orderBy: null, first: 20, offset: 0 })).total;
      });
      expect(total, `${name}: found`).toBeGreaterThan(0);
      expect(ms, `${name}: ${Math.round(ms)} ms`).toBeLessThan(BUDGET_MS);
    }

    // Five hops back from 509 stay clear of 500, which the viewer may not read.
    const [start] = await db<{ id: string }[]>`select id from nodes where slug = 'perf-node-509'`;
    let reached = 0;
    const ms = await fastest(async () => {
      reached = (
        await traverse(viewer, {
          query: {
            start: { nodeIds: [start.id] },
            steps: [{ edge: { type: 'perf:written-by', direction: 'outgoing' }, targetFilter: { intrinsic: { field: 'classId', operator: 'eq', value: agent } } as NodeFilterInput, repeat: 5 }],
          },
          first: 20,
          offset: 0,
        })
      ).length;
    });
    expect(reached, 'a traversal by an inverse name, to a class: found').toBeGreaterThan(0);
    expect(ms, `a traversal by an inverse name, to a class: ${Math.round(ms)} ms`).toBeLessThan(BUDGET_MS);
  }, 120_000);
});
