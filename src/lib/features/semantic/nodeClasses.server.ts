// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The class hierarchy (docs/architecture/semantic-layer.md): admin-defined
// classes, each with one parent or none, to any depth. A class is a term of a
// vocabulary: its slug is its full name, `prefix:name` or bare in the
// instance's own. A class says what a node is, never what it holds: a node
// states any number of classes, or none (node_class_statements), whatever its
// kind of body. A class statement has an origin like every statement; no body
// states a class, so each is direct (docs/features/006-semantic-layer.md,
// "Non-goals").
import { db, type TxSql } from '#lib/platform/db.server.ts';
import { isUuid } from '#lib/features/nodes/index.ts';
import { readableNodes, type BodyKind } from '#lib/features/nodes/server.ts';
import { bodyLabel, distinctOrigins, originOf, type OriginColumns } from '#lib/features/nodes/index.ts';
import { labelCache, localize, compareLabels, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
import { localizedJson, parseLocalizedText } from '#lib/platform/i18n/localizedText.server.ts';
import { PARAMETER_PREFIX, TERM_NAME_RE, prefixOf } from './vocabulary';
import { mergeChainDefinitions } from './classFields';
import { orderClassTree } from './nodeClassTree';
import { localizeDefinition } from './localizeSchema';
import { nodePath } from '#lib/features/nodes/index.ts';
import type { ClassFields, ClassFieldGroup, NodeClassOption, NodeClassRef } from './nodeClass';
import { CodedError } from '#lib/platform/codedError.ts';

// label and description are stored LocalizedText; each channel resolves them (docs/architecture/languages.md).
export interface NodeClassRow {
  id: string;
  slug: string;
  /** The prefix of its vocabulary; '' for the instance's own. */
  vocabulary: string;
  label: LocalizedText;
  description: LocalizedText;
  /** The vocabulary whose properties are its nodes' fields, null for none; '' is the instance's own. */
  fields_vocabulary: string | null;
  overview_node_id: string | null;
  parent_id: string | null; // null for a class at the top
}

export interface NodeClassListRow extends NodeClassRow {
  node_count: number;
  overview_title: string | null;
  overview_path: string | null;
  parent_slug: string | null;
  depth: number; // a class at the top 0, its subclasses 1, …
}

const CLASS_COLUMNS = 'c.id, c.slug, c.vocabulary, c.label, c.description, c.fields_vocabulary, c.overview_node_id, c.parent_id';
// Same list without the alias — for an INSERT's `returning`, which has none.
const CLASS_COLUMNS_BARE = CLASS_COLUMNS.replaceAll('c.', '');

// Resolved for the request's locale; the label falls back to the slug.
export function toNodeClassOption(row: NodeClassRow, depth: number): NodeClassOption {
  return {
    id: row.id,
    slug: row.slug,
    label: localize(row.label, row.slug),
    description: localize(row.description, ''),
    parentId: row.parent_id,
    depth,
  };
}

// Depth-first, so the table and every picker read as a tree. SQL only measures
// `depth`: siblings are ordered in TS by their resolved label, which SQL can't
// do over a LocalizedText.
export async function listNodeClasses(): Promise<NodeClassListRow[]> {
  const rows = await db<(NodeClassRow & { depth: number; node_count: number; overview_title: string | null; overview_slug: string | null; overview_space_slug: string | null; parent_slug: string | null })[]>`
    with recursive tree as (
      select c.id, 0 as depth
      from node_classes c where c.parent_id is null
      union all
      select c.id, tree.depth + 1
      from node_classes c join tree on c.parent_id = tree.id
    )
    select ${db.unsafe(CLASS_COLUMNS)}, tree.depth,
           (select count(distinct s.node_id)::int from node_class_statements s where s.class_id = c.id) as node_count,
           o.title as overview_title, o.slug as overview_slug, ons.slug as overview_space_slug,
           p.slug as parent_slug
    from node_classes c
    join tree on tree.id = c.id
    left join node_classes p on p.id = c.parent_id
    left join nodes o on o.id = c.overview_node_id
    left join spaces ons on ons.id = o.space_id`;
  const ordered = orderClassTree(rows, (a, b) => compareLabels(localize(a.label, a.slug), localize(b.label, b.slug)) || a.slug.localeCompare(b.slug));
  return ordered.map(({ overview_slug, overview_space_slug, ...r }) => ({
    ...r,
    overview_path: overview_slug ? nodePath(overview_space_slug, overview_slug) : null,
  }));
}

// Every class, in tree order: the one list every picker and catalogue reads.
export async function listNodeClassOptions(): Promise<NodeClassOption[]> {
  return (await listNodeClasses()).map((c) => toNodeClassOption(c, c.depth));
}

export async function getNodeClass(id: string, sql: TxSql = db): Promise<NodeClassRow | null> {
  const [row] = await sql<NodeClassRow[]>`select ${sql.unsafe(CLASS_COLUMNS)} from node_classes c where c.id = ${id}`;
  return row ?? null;
}

export async function getNodeClassBySlug(slug: string): Promise<NodeClassRow | null> {
  const [row] = await db<NodeClassRow[]>`select ${db.unsafe(CLASS_COLUMNS)} from node_classes c where c.slug = ${slug}`;
  return row ?? null;
}

// The classes of readable nodes and every class above them. Never the whole
// catalogue, so a picker shows no class that only hidden content carries.
export async function listClassIdsInUse(user: { id: string; role: string } | null): Promise<Set<string>> {
  const rows = await db<{ id: string }[]>`
    with recursive used as (
      select distinct s.class_id as id from node_class_statements s join nodes n on n.id = s.node_id where ${readableNodes(user, 'n')}
      union
      select c.parent_id from node_classes c join used on used.id = c.id where c.parent_id is not null
    )
    select id from used`;
  return new Set(rows.map((r) => r.id));
}

// `union`, not `union all`, terminates even on a cycle.
async function subtreeIds(sql: TxSql, rootId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    with recursive down as (
      select id from node_classes where id = ${rootId}
      union
      select c.id from node_classes c join down on c.parent_id = down.id
    )
    select id from down`;
  return rows.map((r) => r.id);
}

function isFkViolationOn(err: { code?: string; constraint_name?: string }, ...constraints: string[]): boolean {
  return err.code === '23503' && !!err.constraint_name && constraints.includes(err.constraint_name);
}

async function validateClassRefs(sql: TxSql, fieldsVocabulary: string | null, overviewNodeId: string | null, parentId: string | null): Promise<void> {
  if (fieldsVocabulary !== null) {
    const [v] = await sql`select 1 from vocabularies where prefix = ${fieldsVocabulary}`;
    if (!v) throw new CodedError('vocabulary_not_found', 'Unknown vocabulary');
  }
  if (overviewNodeId) {
    const [n] = await sql`select 1 from nodes where id = ${overviewNodeId}`;
    if (!n) throw new CodedError('node_not_found', 'Unknown overview page');
  }
  if (parentId) {
    const [p] = await sql`select 1 from node_classes where id = ${isUuid(parentId) ? parentId : null}`;
    if (!p) throw new CodedError('parent_invalid', 'Unknown parent class');
  }
}

// Creates a class, or changes one. `parentId` places it: under that class, or
// at the top when empty. Left out on a change, the class stays where it is.
// Its vocabulary is its slug's prefix and never changes; its name may.
// `fieldsVocabulary` null gives its nodes no fields of it.
export async function upsertNodeClass(def: {
  id?: string | null;
  slug: string;
  label?: LocalizedText;
  description?: LocalizedText;
  fieldsVocabulary?: string | null;
  overviewNodeId?: string | null;
  parentId?: string | null;
}): Promise<NodeClassRow> {
  const slug = String(def.slug ?? '').trim();
  if (!TERM_NAME_RE.test(slug)) {
    throw new CodedError('invalid_key', 'A name may only contain letters, numbers, underscores and hyphens (no spaces), after a prefix and a colon.');
  }
  const vocabulary = prefixOf(slug);
  if (vocabulary === PARAMETER_PREFIX) {
    throw new CodedError('reserved_vocabulary', `"${PARAMETER_PREFIX}" is reserved for query-template parameters; classes cannot be defined in it.`);
  }
  const label = localizedJson(db, parseLocalizedText(def.label));
  const description = localizedJson(db, parseLocalizedText(def.description));
  const fieldsVocabulary = def.fieldsVocabulary === undefined || def.fieldsVocabulary === null ? null : String(def.fieldsVocabulary).trim();
  const overviewNodeId = String(def.overviewNodeId ?? '').trim() || null;
  const parentId = def.parentId === undefined ? undefined : String(def.parentId ?? '').trim() || null;

  try {
    return await db.begin(async (sql) => {
      await validateClassRefs(sql, fieldsVocabulary, overviewNodeId, parentId ?? null);

      if (def.id) {
        const [existing] = await sql<NodeClassRow[]>`select ${sql.unsafe(CLASS_COLUMNS)} from node_classes c where c.id = ${def.id} for update`;
        if (!existing) throw new CodedError('not_found', 'Class not found');
        if (existing.vocabulary !== vocabulary) throw new CodedError('vocabulary_fixed', "A term's vocabulary never changes.");
        const parent = parentId === undefined ? existing.parent_id : parentId;
        if (parent && parent !== existing.parent_id && (await subtreeIds(sql, existing.id)).includes(parent)) {
          throw new CodedError('class_cycle', 'A class cannot be moved under itself or one of its subclasses.');
        }
        const [row] = await sql<NodeClassRow[]>`
          update node_classes c set slug = ${slug}, label = ${label}, description = ${description},
            fields_vocabulary = ${fieldsVocabulary}, overview_node_id = ${overviewNodeId}, parent_id = ${parent}, updated_at = now()
          where c.id = ${def.id}
          returning ${sql.unsafe(CLASS_COLUMNS)}`;
        return row;
      }

      const [v] = await sql`select 1 from vocabularies where prefix = ${vocabulary}`;
      if (!v) throw new CodedError('vocabulary_not_found', 'That vocabulary does not exist.');
      const [row] = await sql<NodeClassRow[]>`
        insert into node_classes (slug, vocabulary, label, description, fields_vocabulary, overview_node_id, parent_id)
        values (${slug}, ${vocabulary}, ${label}, ${description}, ${fieldsVocabulary}, ${overviewNodeId}, ${parentId ?? null})
        returning ${sql.unsafe(CLASS_COLUMNS_BARE)}`;
      return row;
    });
  } catch (e) {
    const err = e as Error & { code?: string; constraint_name?: string };
    if (err.code === '23505') throw new CodedError('class_slug_taken', 'A class with that key already exists.');
    throw e;
  }
}

export async function deleteNodeClass(id: string): Promise<void> {
  try {
    const rows = await db`delete from node_classes where id = ${isUuid(id) ? id : null} returning id`;
    if (rows.length === 0) throw new CodedError('not_found', 'Class not found');
  } catch (e) {
    const err = e as Error & { code?: string; constraint_name?: string };
    if (isFkViolationOn(err, 'node_class_statements_class_fkey')) {
      throw new CodedError('class_in_use', 'Cannot delete a class that is still assigned to nodes.');
    }
    if (isFkViolationOn(err, 'node_classes_parent_id_fkey')) {
      throw new CodedError('class_has_children', 'Cannot delete a class that still has subclasses.');
    }
    throw e;
  }
}

// Replaces the node's direct classes with `classIds`, each once: any class,
// whatever the node's body, and an empty list leaves it none. An ordinary node write,
// gated by the caller, not by class:manage. Property values and relationships
// stay: a class only changes which fields are offered
// (docs/features/006-semantic-layer.md, criteria 6 and 7).
export async function setNodeClasses(id: string, classIds: readonly string[]): Promise<NodeClassRow[]> {
  const ids = [...new Set(classIds)];
  if (!ids.every(isUuid)) throw new CodedError('class_not_found', 'Unknown class');
  return db.begin(async (sql) => {
    const [node] = await sql`select 1 from nodes where id = ${id} for update`;
    if (!node) throw new CodedError('not_found', 'Not found');
    const found: NodeClassRow[] = ids.length ? [...(await sql<NodeClassRow[]>`select ${sql.unsafe(CLASS_COLUMNS)} from node_classes c where c.id = any(${ids}::uuid[])`)] : [];
    if (found.length !== ids.length) throw new CodedError('class_not_found', 'Unknown class');
    await sql`delete from node_class_statements where node_id = ${id} and origin_node_id is null`;
    for (const c of found) await sql`insert into node_class_statements (node_id, class_id) values (${id}, ${c.id})`;
    await sql`update nodes set updated_at = now() where id = ${id}`;
    return found;
  });
}

// A node's classes as a list query selects them, `as classes`, for the node
// under `alias`, each once with the origins it is stated from: read with
// toClassRefs. A node with none selects an empty list. Every class statement
// is direct, so none rests on a node the reader may not read.
const ALIAS_RE = /^[a-z_][a-z0-9_]*$/i;
export function nodeClassesColumn(alias = 'n'): string {
  if (!ALIAS_RE.test(alias)) throw new Error('nodeClassesColumn: invalid alias');
  return `coalesce((select json_agg(json_build_object('id', c.id, 'slug', c.slug, 'label', c.label, 'origins', o.origins) order by c.slug)
    from (select s.class_id, json_agg(json_build_object('origin_node_id', s.origin_node_id, 'origin_plugin', s.origin_plugin)) as origins
          from node_class_statements s where s.node_id = ${alias}.id group by s.class_id) o
    join node_classes c on c.id = o.class_id), '[]'::json) as classes`;
}

// The ids of a node's classes, `as class_ids`, for the node under `alias`: what
// the graph filters and colours by.
export function nodeClassIdsColumn(alias = 'n'): string {
  if (!ALIAS_RE.test(alias)) throw new Error('nodeClassIdsColumn: invalid alias');
  return `array(select distinct s.class_id from node_class_statements s where s.node_id = ${alias}.id order by s.class_id) as class_ids`;
}

/** A class as nodeClassesColumn selects it. */
export interface StoredClassRef {
  id: string;
  slug: string;
  label: LocalizedText;
  origins: OriginColumns[];
}

/** Named in the request's language, in the order of their names. */
export function toClassRefs(stored: readonly StoredClassRef[], label = labelCache()): NodeClassRef[] {
  return stored
    .map((c) => ({ id: c.id, slug: c.slug, name: label(c.slug, c.label), origins: distinctOrigins((c.origins ?? []).map(originOf)) }))
    .sort((a, b) => compareLabels(a.name, b.name) || a.slug.localeCompare(b.slug));
}

/** Every class a node has, named in the request's language. */
export async function getNodeClassRefs(nodeId: string): Promise<NodeClassRef[]> {
  const [row] = await db<{ classes: StoredClassRef[] }[]>`select ${db.unsafe(nodeClassesColumn())} from nodes n where n.id = ${nodeId}`;
  return toClassRefs(row?.classes ?? []);
}

// The vocabularies a kind of body gives its nodes fields from, nearest first
// (body_field_vocabularies), which no setting changes.
async function bodyFieldVocabularies(body: BodyKind | null): Promise<{ slug: string; label: LocalizedText | null }[]> {
  if (!body) return [];
  return db<{ slug: string; label: LocalizedText | null }[]>`
    select b.vocabulary as slug, v.label from body_field_vocabularies b
    left join vocabularies v on v.prefix = b.vocabulary
    where b.body = ${body} order by b.position, b.vocabulary`;
}

// The union of the fields of every vocabulary on the chains of the node's
// classes, each class's own first and then its ancestors', and then its kind
// of body's, a vocabulary once, the nearer winning
// (docs/architecture/semantic-layer.md). Null for a node that gets fields
// from neither. Labels are resolved here, for the request's locale.
export async function getNodeClassFields(nodeId: string): Promise<ClassFields | null> {
  const [node] = await db<{ body: BodyKind | null }[]>`select body from nodes where id = ${nodeId}`;
  if (!node) return null;
  const chain = await db<(NodeClassRow & { start_id: string; distance: number; group_label: LocalizedText | null; overview_slug: string | null; overview_space_slug: string | null })[]>`
    with recursive up as (
      select s.class_id as start_id, c.id, c.parent_id, 0 as distance
      from (select distinct class_id from node_class_statements where node_id = ${nodeId}) s join node_classes c on c.id = s.class_id
      union all
      select up.start_id, c.id, c.parent_id, up.distance + 1 from node_classes c join up on c.id = up.parent_id
    )
    select ${db.unsafe(CLASS_COLUMNS)}, up.start_id, up.distance, v.label as group_label, o.slug as overview_slug, ons.slug as overview_space_slug
    from up
    join node_classes c on c.id = up.id
    left join vocabularies v on v.prefix = c.fields_vocabulary
    left join nodes o on o.id = c.overview_node_id
    left join spaces ons on ons.id = o.space_id
    order by up.distance`;
  const fromBody = await bodyFieldVocabularies(node.body);
  const own = chain.filter((c) => c.distance === 0);
  if (own.length === 0 && fromBody.length === 0) return null;
  const classes = own
    .map((c) => ({
      // A chain runs own class -> top, so its length - 1 is the depth.
      ...toNodeClassOption(c, chain.filter((r) => r.start_id === c.id).length - 1),
      overviewPath: c.overview_slug ? nodePath(c.overview_space_slug, c.overview_slug) : null,
    }))
    .sort((a, b) => compareLabels(a.label, b.label) || a.slug.localeCompare(b.slug));
  const groups: ClassFieldGroup[] = [];
  for (const cls of classes) {
    for (const c of chain.filter((r) => r.start_id === cls.id && r.fields_vocabulary !== null)) {
      if (groups.some((g) => g.slug === c.fields_vocabulary)) continue;
      groups.push({ slug: c.fields_vocabulary!, label: localize(c.group_label, c.fields_vocabulary!), from: { classId: c.id, label: localize(c.label, c.slug) } });
    }
  }
  for (const g of fromBody) {
    if (groups.some((x) => x.slug === g.slug)) continue;
    groups.push({ slug: g.slug, label: localize(g.label, g.slug), from: { classId: null, label: bodyLabel(node.body) } });
  }
  const rows = groups.length
    ? await db<{ name: string; label: LocalizedText; datatype: string; description: LocalizedText; group: string }[]>`
        select name, label, datatype, description, vocabulary as "group" from property_definitions
        where vocabulary = any(${groups.map((g) => g.slug)}) order by name`
    : [];
  const defs = rows.map((d) => localizeDefinition(d));
  const definitions = mergeChainDefinitions(groups.map((g) => ({ slug: g.slug, definitions: defs.filter((d) => d.group === g.slug) })));
  return { classes, groups, definitions };
}
