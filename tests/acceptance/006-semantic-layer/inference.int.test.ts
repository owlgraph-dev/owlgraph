// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { graphql } from 'graphql';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { getNodeRelationships, removeRelationship, stateRelationship } from '#lib/features/graph/server.ts';
import { createPage } from '#lib/features/pages/server.ts';
import type { WireNodeFilter } from '#lib/features/query/index.ts';
import { countNodes, schema } from '#lib/features/query/server.ts';
import {
  createVocabulary,
  getNodeClassRefs,
  getNodeFieldReport,
  getNodeFields,
  getNodeProperties,
  getPropertySuggestions,
  setManualProperties,
  setNodeClasses,
  setShape,
  upsertNodeClass,
  upsertPropertyDefinition,
  upsertRelationshipType,
} from '#lib/features/semantic/server.ts';
import { db } from '#lib/platform/db.server.ts';
import { userOf } from '#tests/integration/users.ts';

// Inference at the time of reading (docs/features/006-semantic-layer.md,
// criteria 10 to 12, 18 to 20, 22 and 23): by subclass, by a term's parent and
// by an inverse name, on terms and classes of each test's own.

let admin: SessionUser;
beforeAll(async () => {
  admin = await userOf('admin');
});

let made = 0;
/** A vocabulary of the test's own; its prefix. */
async function vocabulary() {
  const prefix = `inf${++made}`;
  await createVocabulary({ prefix, label: { en: `Inference ${made}` } });
  return prefix;
}
const cls = async (label: string, parentId: string | null = null) => upsertNodeClass({ slug: `inference-class-${++made}`, label: { en: label }, parentId });
const page = async () => createPage(`Inferred ${++made}`, admin);

const NODES = `query($filter: NodeFilter!, $inference: Boolean) {
  nodes(filter: $filter, first: 50, inference: $inference) { id classes { id inferred inferredFrom { kind classId property relationshipType end } } }
}`;
const TRAVERSE = `query($query: TraversalQuery!, $inference: Boolean) {
  traverse(query: $query, first: 50, inference: $inference) { id }
}`;
type Ground = { kind: string; classId: string | null; property: string | null; relationshipType: string | null; end: string | null };
type Hit = { id: string; classes: { id: string; inferred: boolean; inferredFrom: Ground[] }[] };
const fromClass = (classId: string): Ground => ({ kind: 'CLASS', classId, property: null, relationshipType: null, end: null });

async function nodes(filter: unknown, inference?: boolean): Promise<Hit[]> {
  const res = await graphql({ schema, source: NODES, variableValues: { filter, inference }, contextValue: { user: admin } });
  expect(res.errors).toBeUndefined();
  return (res.data as { nodes: Hit[] }).nodes;
}
async function reached(start: string, type: string, direction: 'OUTGOING' | 'INCOMING', inference?: boolean): Promise<string[]> {
  const query = { start: { nodeIds: [start] }, steps: [{ edge: { type, direction }, repeat: 1 }] };
  const res = await graphql({ schema, source: TRAVERSE, variableValues: { query, inference }, contextValue: { user: admin } });
  expect(res.errors).toBeUndefined();
  return (res.data as { traverse: { id: string }[] }).traverse.map((n) => n.id).sort();
}
const ids = (hits: { id: string }[]) => hits.map((h) => h.id).sort();
const only = (hits: { id: string }[], among: string[]) => ids(hits).filter((id) => among.includes(id));
const sorted = (...values: string[]) => [...values].sort();

describe('the terms', () => {
  it('006.10 a relationship type names its inverse, and its edge is stored once and reads from its other end under the inverse', async () => {
    const v = await vocabulary();
    const authored = await upsertRelationshipType({ slug: `${v}:authored`, label: { en: 'Authored' }, inverseName: `${v}:authored-by`, inverseLabel: { en: 'Authored by' } });
    expect(authored.inverse_name).toBe(`${v}:authored-by`);
    const [writer, book] = [await page(), await page()];
    await stateRelationship(admin, { sourceId: writer.id, targetId: book.id, relationshipType: authored.slug });

    const [{ stored }] = await db<{ stored: number }[]>`select count(*)::int as stored from edges where relationship_type = ${authored.slug}`;
    expect(stored).toBe(1);
    const fromBook = await getNodeRelationships(admin, book.id, { type: `${v}:authored-by` });
    expect(fromBook.map((r) => [r.node.id, r.direction, r.relationshipType, r.inverseName, r.inferred])).toEqual([
      [writer.id, 'outgoing', `${v}:authored-by`, authored.slug, true],
    ]);
    expect(fromBook[0].statements.map((s) => [s.statedAs, s.backwards])).toEqual([[authored.slug, true]]);

    // An inverse name is a name of the type's vocabulary that no other term has.
    await expect(upsertRelationshipType({ slug: `${v}:cites`, inverseName: `${v}:authored-by` })).rejects.toMatchObject({ code: 'inverse_invalid' });
    await expect(upsertRelationshipType({ slug: `${v}:cites`, inverseName: `${v}:cites` })).rejects.toMatchObject({ code: 'inverse_invalid' });
    await expect(upsertRelationshipType({ slug: `${v}:cites`, inverseName: 'cited-by' })).rejects.toMatchObject({ code: 'inverse_invalid' });
    await expect(upsertPropertyDefinition({ localName: 'authored-by', vocabulary: v })).rejects.toMatchObject({ code: 'term_name_taken' });
  });

  it('006.11 a property and a relationship type each have a parent of their own kind, and neither is ever its own ancestor', async () => {
    const v = await vocabulary();
    await upsertPropertyDefinition({ localName: 'date', vocabulary: v });
    await upsertPropertyDefinition({ localName: 'start', vocabulary: v, parent: `${v}:date` });
    const day = await upsertPropertyDefinition({ localName: 'first-day', vocabulary: v, parent: `${v}:start` });
    expect(day.parent_name).toBe(`${v}:start`);
    await expect(upsertPropertyDefinition({ localName: 'date', vocabulary: v, parent: `${v}:first-day` })).rejects.toMatchObject({ code: 'term_parent_invalid' });
    await expect(upsertPropertyDefinition({ localName: 'date', vocabulary: v, parent: `${v}:date` })).rejects.toMatchObject({ code: 'term_parent_invalid' });

    await upsertRelationshipType({ slug: `${v}:related` });
    const part = await upsertRelationshipType({ slug: `${v}:part-of`, parent: `${v}:related` });
    expect(part.parent_slug).toBe(`${v}:related`);
    await expect(upsertRelationshipType({ slug: `${v}:related`, parent: `${v}:part-of` })).rejects.toMatchObject({ code: 'term_parent_invalid' });
    await expect(upsertRelationshipType({ slug: `${v}:related`, parent: `${v}:related` })).rejects.toMatchObject({ code: 'term_parent_invalid' });
    // A parent of the other kind is no parent.
    await expect(upsertRelationshipType({ slug: `${v}:part-of`, parent: `${v}:date` })).rejects.toMatchObject({ code: 'term_parent_invalid' });
  });

  it('006.12 a domain and a range, declared as a suggestion, refuse no statement and infer nothing', async () => {
    const v = await vocabulary();
    const person = await cls('Person');
    const book = await cls('Book');
    const born = await upsertPropertyDefinition({ localName: 'born', vocabulary: v, domainClassId: person.id });
    const wrote = await upsertRelationshipType({ slug: `${v}:wrote`, domainClassId: person.id, rangeClassId: book.id });
    expect([born.domain_class_id, born.domain_infers]).toEqual([person.id, false]);
    expect([wrote.domain_class_id, wrote.domain_infers, wrote.range_class_id, wrote.range_infers]).toEqual([person.id, false, book.id, false]);
    expect((await getPropertySuggestions(admin)).find((p) => p.name === born.name)?.domain_class_id).toBe(person.id);

    // Neither node is a person or a book, and each statement is made all the same.
    const [a, b] = [await page(), await page()];
    await setManualProperties(a.id, [{ name: born.name, value: '1815' }]);
    await stateRelationship(admin, { sourceId: a.id, targetId: b.id, relationshipType: wrote.slug });
    expect((await getNodeProperties(a.id, admin)).map((p) => [p.name, p.value])).toContainEqual([born.name, '1815']);
    expect((await getNodeRelationships(admin, a.id, { type: wrote.slug })).map((r) => r.node.id)).toEqual([b.id]);
    for (const node of [a, b]) expect(await getNodeClassRefs(node.id, { inferred: true, viewer: admin })).toEqual([]);
    const hits = await nodes({ intrinsic: { field: 'CLASS_ID', operator: 'IN', values: [person.id, book.id] } });
    expect(only(hits, [a.id, b.id])).toEqual([]);
  });
});

describe('inference', () => {
  it('006.18 a node of a class is also of each of its ancestors, and a condition on a class finds the nodes of its subclasses', async () => {
    const work = await cls('Work');
    const report = await cls('Report', work.id);
    const audit = await cls('Audit', report.id);
    const [node, other] = [await page(), await page()];
    await setNodeClasses(node.id, [audit.id]);

    const offered = (await getNodeFields(node.id, admin))!;
    expect(offered.classes.map((c) => c.id)).toEqual([audit.id]);
    // Inferred, by name, each with the stated class it follows from.
    expect(offered.inferredClasses.map((c) => [c.id, c.from.map((f) => (f.kind === 'class' ? f.classId : f.kind))])).toEqual([
      [report.id, [audit.id]],
      [work.id, [audit.id]],
    ]);

    const hits = await nodes({ intrinsic: { field: 'CLASS_ID', operator: 'EQ', value: work.id } });
    expect(only(hits, [node.id, other.id])).toEqual([node.id]);
    expect(hits.find((h) => h.id === node.id)!.classes).toEqual([
      { id: audit.id, inferred: false, inferredFrom: [] },
      { id: report.id, inferred: true, inferredFrom: [fromClass(audit.id)] },
      { id: work.id, inferred: true, inferredFrom: [fromClass(audit.id)] },
    ]);
  });

  it('006.19 a statement made with a term holds for its ancestors: a condition on a property or a relationship type finds what is stated with one below it', async () => {
    const v = await vocabulary();
    await upsertPropertyDefinition({ localName: 'date', vocabulary: v });
    await upsertPropertyDefinition({ localName: 'deadline', vocabulary: v, parent: `${v}:date` });
    await upsertRelationshipType({ slug: `${v}:related` });
    await upsertRelationshipType({ slug: `${v}:cites`, parent: `${v}:related` });
    const [source, target, plain] = [await page(), await page(), await page()];
    await setManualProperties(source.id, [{ name: `${v}:deadline`, value: '2026-12-01' }]);
    await stateRelationship(admin, { sourceId: source.id, targetId: target.id, relationshipType: `${v}:cites` });

    const dated = await nodes({ property: { name: `${v}:date`, operator: 'EQ', value: '2026-12-01' } });
    expect(only(dated, [source.id, target.id, plain.id])).toEqual([source.id]);
    const relating = await nodes({ edge: { type: `${v}:related`, direction: 'OUTGOING' } });
    expect(only(relating, [source.id, target.id, plain.id])).toEqual([source.id]);
    expect(await reached(source.id, `${v}:related`, 'OUTGOING')).toEqual([target.id]);

    const related = await getNodeRelationships(admin, source.id, { type: `${v}:related` });
    expect(related.map((r) => [r.node.id, r.relationshipType, r.inferred, r.statements.map((s) => s.statedAs)])).toEqual([
      [target.id, `${v}:related`, true, [`${v}:cites`]],
    ]);
  });

  it('006.20 asking by the inverse from the target finds what the relationship itself finds from the source', async () => {
    const v = await vocabulary();
    await upsertRelationshipType({ slug: `${v}:supervises`, inverseName: `${v}:supervised-by` });
    const [lead, one, two, stranger] = [await page(), await page(), await page(), await page()];
    await stateRelationship(admin, { sourceId: lead.id, targetId: one.id, relationshipType: `${v}:supervises` });
    await stateRelationship(admin, { sourceId: lead.id, targetId: two.id, relationshipType: `${v}:supervises` });

    expect(await reached(lead.id, `${v}:supervises`, 'OUTGOING')).toEqual(sorted(one.id, two.id));
    expect(await reached(one.id, `${v}:supervised-by`, 'OUTGOING')).toEqual([lead.id]);
    expect(await reached(lead.id, `${v}:supervised-by`, 'INCOMING')).toEqual(sorted(one.id, two.id));

    const supervised = await nodes({ edge: { type: `${v}:supervised-by`, direction: 'OUTGOING' } });
    const supervising = await nodes({ edge: { type: `${v}:supervises`, direction: 'INCOMING' } });
    expect(only(supervised, [lead.id, one.id, two.id, stranger.id])).toEqual(sorted(one.id, two.id));
    expect(only(supervised, [lead.id, one.id, two.id, stranger.id])).toEqual(only(supervising, [lead.id, one.id, two.id, stranger.id]));
    expect((await getNodeRelationships(admin, two.id, { type: `${v}:supervised-by` })).map((r) => r.node.id)).toEqual([lead.id]);
  });

  it('006.22 an inferred class or relationship counts in a condition, a traversal, a node’s classes and relationships, a count and a shape, and a query can ask for what is stated alone', async () => {
    const v = await vocabulary();
    await upsertPropertyDefinition({ localName: 'contact', vocabulary: v });
    await upsertPropertyDefinition({ localName: 'email', vocabulary: v, parent: `${v}:contact` });
    await upsertRelationshipType({ slug: `${v}:related` });
    await upsertRelationshipType({ slug: `${v}:member-of`, parent: `${v}:related`, inverseName: `${v}:has-member` });
    const group = await cls('Group');
    const team = await cls('Team', group.id);
    await setShape({ classId: group.id }, [{ term: `${v}:contact`, required: true, maxCount: 1 }]);
    const [member, crew] = [await page(), await page()];
    await setNodeClasses(crew.id, [team.id]);
    await stateRelationship(admin, { sourceId: member.id, targetId: crew.id, relationshipType: `${v}:member-of` });

    // A shape: the field on the parent property is offered through the inferred class, and a value of the child fills it.
    expect((await getNodeFields(crew.id, admin))!.fields.map((f) => f.name)).toContain(`${v}:contact`);
    expect((await getNodeFieldReport(crew.id, admin))!.map((s) => [s.name, s.problem])).toContainEqual([`${v}:contact`, 'missing']);
    await setManualProperties(crew.id, [{ name: `${v}:email`, value: 'crew@example.org' }]);
    expect((await getNodeFieldReport(crew.id, admin))!.filter((s) => s.name === `${v}:contact`)).toEqual([]);
    await setManualProperties(crew.id, [{ name: `${v}:email`, value: 'crew@example.org' }, { name: `${v}:email`, value: 'all@example.org' }]);
    expect((await getNodeFieldReport(crew.id, admin))!.map((s) => [s.name, s.problem])).toContainEqual([`${v}:contact`, 'too_many']);

    // A condition and a count; with inference off, what is stated alone.
    // Each condition names only this test's terms and classes, so a count is of this test's nodes.
    const byGroup: WireNodeFilter = { intrinsic: { field: 'CLASS_ID', operator: 'EQ', value: group.id } };
    const byContact: WireNodeFilter = { property: { name: `${v}:contact`, operator: 'EXISTS' } };
    const byRelated: WireNodeFilter = { edge: { type: `${v}:related`, direction: 'OUTGOING' } };
    for (const [filter, expected] of [[byGroup, [crew.id]], [byContact, [crew.id]], [byRelated, [member.id]]] as const) {
      expect(only(await nodes(filter), [member.id, crew.id]), JSON.stringify(filter)).toEqual(expected);
      expect(only(await nodes(filter, false), [member.id, crew.id]), `${JSON.stringify(filter)}, stated alone`).toEqual([]);
      expect(await countNodes(admin, { filter }), `${JSON.stringify(filter)}, counted`).toBe(1);
    }
    expect(only(await nodes({ intrinsic: { field: 'CLASS_ID', operator: 'EQ', value: team.id } }, false), [member.id, crew.id])).toEqual([crew.id]);

    // A traversal by the parent type and by the inverse; with inference off, neither.
    expect(await reached(member.id, `${v}:related`, 'OUTGOING')).toEqual([crew.id]);
    expect(await reached(crew.id, `${v}:has-member`, 'OUTGOING')).toEqual([member.id]);
    expect(await reached(member.id, `${v}:related`, 'OUTGOING', false)).toEqual([]);
    expect(await reached(crew.id, `${v}:has-member`, 'OUTGOING', false)).toEqual([]);
    expect(await reached(member.id, `${v}:member-of`, 'OUTGOING', false)).toEqual([crew.id]);

    // A node's classes and relationships, each saying whether it is stated or inferred.
    const [hit] = (await nodes({ intrinsic: { field: 'CLASS_ID', operator: 'EQ', value: team.id } })).filter((h) => h.id === crew.id);
    expect(hit.classes.map((c) => [c.id, c.inferred])).toEqual([[team.id, false], [group.id, true]]);
    const [stated] = (await nodes({ intrinsic: { field: 'CLASS_ID', operator: 'EQ', value: team.id } }, false)).filter((h) => h.id === crew.id);
    expect(stated.classes.map((c) => [c.id, c.inferred])).toEqual([[team.id, false]]);
    const relationships = await getNodeRelationships(admin, member.id, { direction: 'outgoing' });
    expect(relationships.map((r) => [r.relationshipType, r.inferred]).sort()).toEqual([[`${v}:member-of`, false], [`${v}:related`, true]].sort());
    expect((await getNodeRelationships(admin, member.id, { direction: 'outgoing', inference: false })).map((r) => [r.relationshipType, r.inferred])).toEqual([[`${v}:member-of`, false]]);
  });

  it('006.23 nothing inferred is stored: a change to a parent or an inverse changes what follows at the next read, touching no node, and removing a statement removes what followed from it', async () => {
    const v = await vocabulary();
    await upsertRelationshipType({ slug: `${v}:related` });
    await upsertRelationshipType({ slug: `${v}:cites` });
    const top = await cls('Top');
    const sub = await cls('Sub');
    const [source, target] = [await page(), await page()];
    await setNodeClasses(source.id, [sub.id]);
    await stateRelationship(admin, { sourceId: source.id, targetId: target.id, relationshipType: `${v}:cites` });
    const touched = async () => (await db<{ updated_at: Date }[]>`select updated_at from nodes where id in ${db([source.id, target.id])} order by id`).map((r) => r.updated_at.toISOString());
    const before = await touched();
    const rowsBefore = await db<{ n: number }[]>`select (select count(*) from edges where source_id = ${source.id})::int + (select count(*) from node_class_statements where node_id = ${source.id})::int as n`;

    expect(await reached(source.id, `${v}:related`, 'OUTGOING')).toEqual([]);
    await upsertRelationshipType({ slug: `${v}:cites`, parent: `${v}:related`, inverseName: `${v}:cited-by` });
    await upsertNodeClass({ id: sub.id, slug: sub.slug, label: { en: 'Sub' }, parentId: top.id });
    expect(await reached(source.id, `${v}:related`, 'OUTGOING')).toEqual([target.id]);
    expect(await reached(target.id, `${v}:cited-by`, 'OUTGOING')).toEqual([source.id]);
    expect(only(await nodes({ intrinsic: { field: 'CLASS_ID', operator: 'EQ', value: top.id } }), [source.id])).toEqual([source.id]);
    expect(await touched()).toEqual(before);
    expect(await db<{ n: number }[]>`select (select count(*) from edges where source_id = ${source.id})::int + (select count(*) from node_class_statements where node_id = ${source.id})::int as n`).toEqual(rowsBefore);

    // Back again: what followed is gone at the next read.
    await upsertRelationshipType({ slug: `${v}:cites`, parent: null, inverseName: null });
    expect(await reached(source.id, `${v}:related`, 'OUTGOING')).toEqual([]);
    expect((await graphql({ schema, source: TRAVERSE, variableValues: { query: { start: { nodeIds: [target.id] }, steps: [{ edge: { type: `${v}:cited-by`, direction: 'OUTGOING' }, repeat: 1 }] } }, contextValue: { user: admin } })).errors).toBeTruthy();

    // Removing the statements removes what followed from them alone.
    await upsertRelationshipType({ slug: `${v}:cites`, parent: `${v}:related` });
    expect(await reached(source.id, `${v}:related`, 'OUTGOING')).toEqual([target.id]);
    await removeRelationship(admin, { sourceId: source.id, targetId: target.id, relationshipType: `${v}:cites` });
    expect(await reached(source.id, `${v}:related`, 'OUTGOING')).toEqual([]);
    await setNodeClasses(source.id, []);
    expect(only(await nodes({ intrinsic: { field: 'CLASS_ID', operator: 'EQ', value: top.id } }), [source.id])).toEqual([]);
  });
});
