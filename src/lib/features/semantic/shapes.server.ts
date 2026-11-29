// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Shapes (docs/architecture/semantic-layer.md, "Shapes"): a class's, or a kind
// of body's, fields — properties and relationship types, each required or not,
// with how many values it may have, in an order (shape_fields). A node is
// offered the fields of every class it has, of their ancestors and of its kind
// of body, each once; what falls short is reported to whoever may change the
// node, from what they may read, and nothing is ever refused for it.
import { db, type TxSql } from '#lib/platform/db.server.ts';
import { CodedError } from '#lib/platform/codedError.ts';
import { compareLabels, labelCache, localize, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { BODY_KINDS, bodyLabel, isUuid, nodePath, type BodyKind } from '#lib/features/nodes/index.ts';
import { getNode, readableNodes, readableOrigin, spaceJoin, spaceSlugColumn, userCanReadNode, userCanWriteNode } from '#lib/features/nodes/server.ts';
import { MEMBERSHIP_RELATIONSHIP } from './membership';
import { getNodeProperties } from './properties.server';
import { propertiesBelow, relationshipTypesBelow } from './inference.server';
import { toNodeClassOption, type NodeClassRow } from './nodeClasses.server';
import { fieldShortfalls, type FieldKind, type FieldShortfall, type NodeField, type NodeFields, type NodeFieldSource, type ShapeFieldInput, type ShapeTarget } from './shapes';

/** A shape's field as its settings edit it: the term's stored label, resolved by the page. */
export interface ShapeFieldRow {
  term: string;
  kind: FieldKind;
  label: LocalizedText;
  required: boolean;
  maxCount: number | null;
}

type StoredField = {
  class_id: string | null;
  body: BodyKind | null;
  property_name: string | null;
  relationship_type: string | null;
  required: boolean;
  max_count: number | null;
  property_label: LocalizedText | null;
  datatype: string | null;
  property_description: LocalizedText | null;
  relationship_label: LocalizedText | null;
  relationship_description: LocalizedText | null;
};

const FIELD_COLUMNS = `f.class_id, f.body, f.property_name, f.relationship_type, f.required, f.max_count,
  d.label as property_label, d.datatype, d.description as property_description,
  r.label as relationship_label, r.description as relationship_description`;
const FIELD_JOINS = `left join property_definitions d on d.name = f.property_name
  left join relationship_types r on r.slug = f.relationship_type`;

const toRow = (f: StoredField): ShapeFieldRow => ({
  term: (f.property_name ?? f.relationship_type)!,
  kind: f.property_name ? 'property' : 'relationship',
  label: (f.property_name ? f.property_label : f.relationship_label) ?? {},
  required: f.required,
  maxCount: f.max_count,
});

/** Every shape, its fields in order: each class's by id, and each kind of body's. */
export async function listShapes(): Promise<{ classes: Record<string, ShapeFieldRow[]>; bodies: Record<BodyKind, ShapeFieldRow[]> }> {
  const rows = await db<StoredField[]>`
    select ${db.unsafe(FIELD_COLUMNS)} from shape_fields f ${db.unsafe(FIELD_JOINS)} order by f.position`;
  const classes: Record<string, ShapeFieldRow[]> = {};
  const bodies = Object.fromEntries(BODY_KINDS.map((b) => [b, [] as ShapeFieldRow[]])) as Record<BodyKind, ShapeFieldRow[]>;
  for (const r of rows) {
    if (r.class_id) (classes[r.class_id] ??= []).push(toRow(r));
    else if (r.body) bodies[r.body].push(toRow(r));
  }
  return { classes, bodies };
}

export async function getShape(target: ShapeTarget): Promise<ShapeFieldRow[]> {
  const where = 'classId' in target ? db`f.class_id = ${isUuid(target.classId) ? target.classId : null}` : db`f.body = ${target.body}`;
  const rows = await db<StoredField[]>`
    select ${db.unsafe(FIELD_COLUMNS)} from shape_fields f ${db.unsafe(FIELD_JOINS)} where ${where} order by f.position`;
  return rows.map(toRow);
}

/** One target's shape is written by one writer at a time. */
async function lockTarget(sql: TxSql, target: ShapeTarget): Promise<void> {
  if ('classId' in target) {
    const [cls] = await sql`select 1 from node_classes where id = ${isUuid(target.classId) ? target.classId : null} for update`;
    if (!cls) throw new CodedError('class_not_found', 'Unknown class');
    return;
  }
  if (!BODY_KINDS.includes(target.body)) throw new CodedError('invalid_request', 'Unknown kind of body', { field: 'body' });
  await sql`select pg_advisory_xact_lock(hashtext(${`shape:${target.body}`}))`;
}

/**
 * Replaces a shape with `fields`, in their order. A field is a defined
 * property or relationship type, named once; a collection's membership is its
 * body, no field. No node and no value changes.
 */
export async function setShape(target: ShapeTarget, fields: readonly ShapeFieldInput[]): Promise<ShapeFieldRow[]> {
  const list = (Array.isArray(fields) ? fields : []).map((f) => ({
    term: String(f?.term ?? '').trim(),
    required: f?.required === true,
    maxCount: f?.maxCount === null || f?.maxCount === undefined ? null : Number(f.maxCount),
  }));
  for (const f of list) {
    if (f.maxCount !== null && (!Number.isInteger(f.maxCount) || f.maxCount < 1)) throw new CodedError('invalid_max_count', 'At most is a whole number from 1.');
    if (f.term === MEMBERSHIP_RELATIONSHIP) {
      throw new CodedError('relationship_type_reserved', `"${MEMBERSHIP_RELATIONSHIP}" is a collection's membership, never a field.`);
    }
  }
  if (new Set(list.map((f) => f.term)).size !== list.length) throw new CodedError('field_duplicate', 'A shape names a field once.');
  await db.begin(async (sql) => {
    await lockTarget(sql, target);
    const terms = list.map((f) => f.term);
    const [properties, relationships] = terms.length
      ? await Promise.all([
          sql<{ name: string }[]>`select name from property_definitions where name = any(${terms}::text[])`,
          sql<{ slug: string }[]>`select slug from relationship_types where slug = any(${terms}::text[])`,
        ])
      : [[], []];
    const isProperty = new Set(properties.map((p) => p.name));
    const isRelationship = new Set(relationships.map((r) => r.slug));
    const unknown = terms.find((t) => !isProperty.has(t) && !isRelationship.has(t));
    if (unknown !== undefined) throw new CodedError('field_unknown', `"${unknown}" is no defined property or relationship type.`, { term: unknown });
    const classId = 'classId' in target ? target.classId : null;
    const body = 'body' in target ? target.body : null;
    await sql`delete from shape_fields where ${classId ? sql`class_id = ${classId}` : sql`body = ${body}`}`;
    for (const [position, f] of list.entries()) {
      await sql`
        insert into shape_fields (class_id, body, property_name, relationship_type, required, max_count, position)
        values (${classId}, ${body}, ${isProperty.has(f.term) ? f.term : null}, ${isProperty.has(f.term) ? null : f.term}, ${f.required}, ${f.maxCount}, ${position})`;
    }
  });
  return getShape(target);
}

type ChainRow = NodeClassRow & { start_id: string; distance: number; overview_slug: string | null; overview_space_slug: string | null };

/**
 * The fields a node is offered, in order: those of each class it states (in
 * the order of their names), each class's own shape before its ancestors',
 * nearest first, and then its kind of body's. A field several shapes name is
 * offered once, where it is first met, with the strictest of them: required if
 * one requires it, the lowest maximum. A relationship field comes with the
 * nodes it leads to and a property field with the values other bodies state,
 * as `user` may read them. Null for a node with no class and no field.
 */
export async function getNodeFields(nodeId: string, user: SessionUser | null): Promise<NodeFields | null> {
  const [node] = await db<{ body: BodyKind | null }[]>`select body from nodes where id = ${isUuid(nodeId) ? nodeId : null}`;
  if (!node) return null;
  const chain = await db<ChainRow[]>`
    with recursive up as (
      select s.class_id as start_id, c.id, c.parent_id, 0 as distance
      from (select distinct class_id from node_class_statements where node_id = ${nodeId}) s join node_classes c on c.id = s.class_id
      union all
      select up.start_id, c.id, c.parent_id, up.distance + 1 from node_classes c join up on c.id = up.parent_id
    )
    select c.id, c.slug, c.vocabulary, c.label, c.description, c.overview_node_id, c.parent_id,
      up.start_id, up.distance, o.slug as overview_slug, ons.slug as overview_space_slug
    from up
    join node_classes c on c.id = up.id
    left join nodes o on o.id = c.overview_node_id
    left join spaces ons on ons.id = o.space_id
    order by up.distance`;
  const label = labelCache();
  const classes = chain
    .filter((c) => c.distance === 0)
    .map((c) => ({
      // A chain runs own class -> top, so its length - 1 is the depth.
      ...toNodeClassOption(c, chain.filter((r) => r.start_id === c.id).length - 1),
      overviewPath: c.overview_slug ? nodePath(c.overview_space_slug, c.overview_slug) : null,
    }))
    .sort((a, b) => compareLabels(a.label, b.label) || a.slug.localeCompare(b.slug));

  // Inference by subclass: every ancestor of a stated class it does not state.
  const inferredClasses = [...new Map(chain.filter((c) => c.distance > 0 && !classes.some((own) => own.id === c.id)).map((c) => [c.id, c])).values()]
    .map((c) => ({
      ...toNodeClassOption(c, 0),
      overviewPath: c.overview_slug ? nodePath(c.overview_space_slug, c.overview_slug) : null,
      from: classes.filter((own) => chain.some((r) => r.start_id === own.id && r.id === c.id)).map((own) => ({ id: own.id, label: own.label })),
    }))
    .sort((a, b) => compareLabels(a.label, b.label) || a.slug.localeCompare(b.slug));

  const sources: (NodeFieldSource & { body: BodyKind | null })[] = [];
  for (const cls of classes) {
    for (const c of chain.filter((r) => r.start_id === cls.id)) {
      if (!sources.some((s) => s.classId === c.id)) sources.push({ classId: c.id, body: null, label: label(c.slug, c.label) });
    }
  }
  if (node.body) sources.push({ classId: null, body: node.body, label: bodyLabel(node.body) });

  const classIds = sources.flatMap((s) => (s.classId ? [s.classId] : []));
  const stored = await db<StoredField[]>`
    select ${db.unsafe(FIELD_COLUMNS)} from shape_fields f ${db.unsafe(FIELD_JOINS)}
    where f.class_id = any(${classIds}::uuid[]) or f.body = ${node.body}
    order by f.position`;
  const fields: NodeField[] = [];
  for (const source of sources) {
    for (const f of stored.filter((s) => (source.classId ? s.class_id === source.classId : s.body === source.body))) {
      const name = (f.property_name ?? f.relationship_type)!;
      const seen = fields.find((x) => x.name === name);
      if (seen) {
        seen.required ||= f.required;
        if (f.max_count !== null) seen.maxCount = seen.maxCount === null ? f.max_count : Math.min(seen.maxCount, f.max_count);
        continue;
      }
      fields.push({
        name,
        kind: f.property_name ? 'property' : 'relationship',
        label: localize((f.property_name ? f.property_label : f.relationship_label) ?? {}, name),
        datatype: f.property_name ? (f.datatype ?? 'text') : '',
        description: localize((f.property_name ? f.property_description : f.relationship_description) ?? {}, ''),
        required: f.required,
        maxCount: f.max_count,
        from: { classId: source.classId, label: source.label },
        related: [],
        elsewhere: [],
      });
    }
  }
  if (classes.length === 0 && fields.length === 0) return null;
  // Inference by a term's parent: a field counts what is stated with a term below it.
  const [propertyNames, typeNames] = await Promise.all([
    propertiesBelow(fields.filter((f) => f.kind === 'property').map((f) => f.name)),
    relationshipTypesBelow(fields.filter((f) => f.kind === 'relationship').map((f) => f.name)),
  ]);
  for (const f of fields) f.names = (f.kind === 'property' ? propertyNames : typeNames).get(f.name) ?? [f.name];
  await fillValues(nodeId, user, fields);
  return { classes, inferredClasses, fields };
}

// A relationship field's readable nodes, from the node; a property field's
// readable values stated by another node's body, which the editor's own
// lists (page-wide values, the page's content) leave out. Each over the
// field's names: itself and the terms below it.
async function fillValues(nodeId: string, user: SessionUser | null, fields: NodeField[]): Promise<void> {
  const namesOf = (f: NodeField) => f.names ?? [f.name];
  const types = [...new Set(fields.filter((f) => f.kind === 'relationship').flatMap(namesOf))];
  const names = [...new Set(fields.filter((f) => f.kind === 'property').flatMap(namesOf))];
  const [related, elsewhere] = await Promise.all([
    types.length
      ? db<{ relationship_type: string; id: string; title: string; slug: string; space_slug: string | null }[]>`
          select distinct l.relationship_type, t.id, t.title, t.slug, ${db.unsafe(spaceSlugColumn())}
          from edges l join nodes t on t.id = l.target_id ${db.unsafe(spaceJoin('t'))}
          where l.source_id = ${nodeId} and l.relationship_type = any(${types}::text[])
            and ${readableNodes(user, 't')} and ${readableOrigin(user, 'l')}`
      : Promise.resolve([]),
    names.length
      ? db<{ name: string; value: string }[]>`
          select distinct pp.name, pp.value from node_properties pp
          where pp.node_id = ${nodeId} and pp.name = any(${names}::text[])
            and pp.origin_node_id is not null and pp.origin_node_id <> ${nodeId} and ${readableOrigin(user, 'pp')}`
      : Promise.resolve([]),
  ]);
  for (const f of fields) {
    const own = namesOf(f);
    f.related = [...new Map(related.filter((r) => own.includes(r.relationship_type)).map((r) => [r.id, { id: r.id, title: r.title, url: nodePath(r.space_slug, r.slug) }])).values()]
      .sort((a, b) => compareLabels(a.title, b.title));
    f.elsewhere = [...new Set(elsewhere.filter((v) => own.includes(v.name)).map((v) => v.value))];
  }
}

/**
 * What the node lacks or holds too much of, for one who may change it, from
 * the values and relationships they may read; null for anyone else, and for
 * a node they may not read.
 */
export async function getNodeFieldReport(nodeId: string, user: SessionUser | null): Promise<FieldShortfall[] | null> {
  const node = isUuid(nodeId) ? await getNode(nodeId) : null;
  if (!node || !(await userCanReadNode(user, node)) || !(await userCanWriteNode(user, node))) return null;
  const fields = await getNodeFields(nodeId, user);
  if (!fields) return [];
  return fieldShortfalls(fields.fields, await getNodeProperties(nodeId, user));
}
