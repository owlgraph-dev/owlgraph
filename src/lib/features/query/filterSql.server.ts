// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Compiles a NodeFilter tree into a boolean SQL fragment, and the list query
// built on it. Callers must have run validateFilterShape and
// validateFilterOperators (nodeFilter.ts): the tree is assumed valid here.
// Every condition on a statement — a value, a relationship, a class — counts
// only statements the viewer may read: a relationship's other end and the
// body that stated a statement included (docs/adr/0024-a-statement-records-its-origin.md).
// With inference, the default, a condition on a term also finds what is
// stated with a term below it, a class condition a subclass's nodes, and a
// relationship asked by its inverse name its edges read backwards
// (semantic/inference.server.ts); without, a name means itself alone.
import type postgres from 'postgres';
import { timed } from '#lib/platform/logger.server.ts';
import { db } from '#lib/platform/db.server.ts';
import { labelCache } from '#lib/platform/i18n/localizedText.ts';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { readableNodes, readableOrigin, spaceJoin, spaceSlugColumn } from '#lib/features/nodes/server.ts';
import { collectionHeadline, containsSnippet, documentHeadline, ftsMatches, ftsMatchingIds, ftsRank, memberTitleHeadline, memberTitleMatches, pageHeadline } from '#lib/features/search/server.ts';
import {
  INTRINSIC_FIELD_CATEGORY,
  type NodeFilterInput,
  type PropertyConditionInput,
  type EdgeConditionInput,
  type OrderByInput,
  type IntrinsicConditionInput,
  type IntrinsicField,
  type TagConditionInput,
} from './nodeFilter';
import type { BodyKind } from '#lib/features/nodes/index.ts';
import {
  inferredClassMembers,
  nodeClassesColumn,
  propertyNameMatches,
  relationshipNameMatches,
  toClassRefs,
  type ClassPredicate,
  type StoredClassRef,
} from '#lib/features/semantic/server.ts';
import type { NodeClassRef } from '#lib/features/semantic/index.ts';

function castLiteral(v: string, datatype: string): string | number | Date {
  if (datatype === 'number') return Number(v); // format validated in nodeFilter.ts
  if (datatype === 'date') return new Date(v);
  return v;
}

/** Who the filter runs for: every statement it counts must be theirs to read. */
type Viewer = SessionUser | null;

// A correlated EXISTS per leaf, so several conditions on one property combine,
// which a JOIN can't. prop_safe_numeric/prop_safe_date drop a non-conforming
// stored value from the comparison instead of failing the query.
// `alias` goes into SQL unguarded: a literal in the calling code, never request
// input. Required, not defaulted: a forgotten alias would compile and silently
// match nothing.
function leafFragment(cond: PropertyConditionInput, datatype: string, alias: string, viewer: Viewer, inference: boolean): postgres.Fragment {
  const row = db.unsafe(`${alias}.id`);
  const readable = readableOrigin(viewer, 'pp');
  // A name prefix ("core:" selects a whole group), never a value comparison.
  if (cond.operator === 'startsWith') {
    return db`exists (select 1 from node_properties pp where pp.node_id = ${row} and position(${cond.name} in pp.name) = 1 and ${readable})`;
  }

  const col =
    datatype === 'number'
      ? db`prop_safe_numeric(pp.value)`
      : datatype === 'date'
        ? db`prop_safe_date(pp.value)`
        : db`pp.value`;

  let pred = db``;
  switch (cond.operator) {
    case 'exists':
    case 'notExists':
      break;
    case 'eq':
      pred = db`and ${col} = ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'neq':
      pred = db`and ${col} <> ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'gt':
      pred = db`and ${col} > ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'gte':
      pred = db`and ${col} >= ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'lt':
      pred = db`and ${col} < ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'lte':
      pred = db`and ${col} <= ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'contains':
      // position() needs no escaping of LIKE's % and _.
      pred = db`and position(lower(${cond.value!}) in lower(pp.value)) > 0`;
      break;
    case 'in':
      pred = db`and ${col} in ${db(cond.values!.map((v) => castLiteral(v, datatype)))}`;
      break;
  }

  const exists = db`exists (select 1 from node_properties pp where pp.node_id = ${row} and ${propertyNameMatches(db`pp.name`, cond.name, inference)} ${pred} and ${readable})`;
  return cond.operator === 'notExists' ? db`not ${exists}` : exists;
}

// leafFragment against edge_properties. Always on the edge alias `l`, which
// every caller (edgeLeafFragment, traversal.server.ts's hop) joins edges as.
export function edgePropertyPredicate(cond: PropertyConditionInput, datatype: string, inference = true): postgres.Fragment {
  if (cond.operator === 'startsWith') {
    return db`exists (select 1 from edge_properties lp where lp.edge_id = l.id and position(${cond.name} in lp.name) = 1)`;
  }

  const col =
    datatype === 'number'
      ? db`prop_safe_numeric(lp.value)`
      : datatype === 'date'
        ? db`prop_safe_date(lp.value)`
        : db`lp.value`;

  let pred = db``;
  switch (cond.operator) {
    case 'exists':
    case 'notExists':
      break;
    case 'eq':
      pred = db`and ${col} = ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'neq':
      pred = db`and ${col} <> ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'gt':
      pred = db`and ${col} > ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'gte':
      pred = db`and ${col} >= ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'lt':
      pred = db`and ${col} < ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'lte':
      pred = db`and ${col} <= ${castLiteral(cond.value!, datatype)}`;
      break;
    case 'contains':
      pred = db`and position(lower(${cond.value!}) in lower(lp.value)) > 0`;
      break;
    case 'in':
      pred = db`and ${col} in ${db(cond.values!.map((v) => castLiteral(v, datatype)))}`;
      break;
  }

  const exists = db`exists (select 1 from edge_properties lp where lp.edge_id = l.id and ${propertyNameMatches(db`lp.name`, cond.name, inference)} ${pred})`;
  return cond.operator === 'notExists' ? db`not ${exists}` : exists;
}

// A relationship counts when the viewer may read the node at its other end and
// the body that stated it, as everywhere a relationship is read. Asked by a
// type, it is stated with the type or (inference) a type below it; asked by an
// inverse name, it is its type's edge read from the other end.
function edgeLeafFragment(cond: EdgeConditionInput, datatypes: Map<string, string>, alias: string, viewer: Viewer, inference: boolean): postgres.Fragment {
  const row = db.unsafe(`${alias}.id`);
  const matches = relationshipNameMatches(cond.type, cond.direction, inference, db`l.source_id = ${row}`, db`l.target_id = ${row}`);
  const propertyPred = cond.property ? db`and (${edgePropertyPredicate(cond.property, datatypes.get(cond.property.name) ?? 'text', inference)})` : db``;
  return db`exists (
    select 1 from edges l join nodes other_end on other_end.id = (case when l.source_id = ${row} then l.target_id else l.source_id end)
    where ${matches} ${propertyPred}
      and ${readableNodes(viewer, 'other_end')} and ${readableOrigin(viewer, 'l')})`;
}

// A fixed whitelist, read into SQL unquoted; values are always parameters. A
// node's classes are a set, no column: classLeafFragment reads them.
const INTRINSIC_EXPR: Record<Exclude<IntrinsicField, 'classId'>, string> = {
  slug: 'n.slug',
  title: 'n.title',
  createdAt: 'n.created_at',
  updatedAt: 'n.updated_at',
  body: 'n.body',
  spaceId: 'n.space_id',
  createdBy: 'n.created_by',
  externalUrl: '(select d.external_url from documents d where d.id = n.id)',
  locale: 'n.locale',
};

function castIntrinsicLiteral(field: IntrinsicField, v: string): string | Date {
  return INTRINSIC_FIELD_CATEGORY[field] === 'date' ? new Date(v) : v;
}

// Each class and all its subclasses. node_classes is tiny and indexed on
// parent_id, so walking it is cheap and always exact, with no cache to go stale;
// `union`, not `union all`, terminates even on a cycle.
function classSubtreeFragment(ids: string[]): postgres.Fragment {
  return db`(
    with recursive down as (
      select id from node_classes where id = any(${ids}::uuid[])
      union
      select c.id from node_classes c join down on c.parent_id = down.id
    )
    select id from down
  )`;
}

// A node's classes are a set (node_class_statements), which may be empty: "is a
// X" asks whether one of them is X or a class below it, "exactly" — and every
// condition without inference — whether one is X itself, "is not" whether none
// is, and exists whether it has one at all (docs/architecture/semantic-layer.md,
// "Querying by class").
// A node has a class it states and, with inference, one it gets from a domain
// or a range, for the viewer (docs/features/006-semantic-layer.md, criteria
// 21, 22 and 25); every operator counts both, so "is not a" and "has no
// class" leave out a node inferred to have one. IS_A reaches the classes
// below the one asked for; EXACT and inference off do not. With inference
// the condition asks whether the node is among one set of the class's
// nodes, built once from the matching statements: a check per node would
// have the planner charge every node for every way a class can follow.
function classLeafFragment(cond: IntrinsicConditionInput, viewer: Viewer, inference: boolean): postgres.Fragment {
  const has = (classIn: ClassPredicate) =>
    inference
      ? db`n.id in (
          select s.node_id from node_class_statements s where ${classIn(db`s.class_id`)} and ${readableOrigin(viewer, 's')}
          union all
          ${inferredClassMembers(viewer, classIn)})`
      : db`exists (select 1 from node_class_statements s where s.node_id = n.id and ${classIn(db`s.class_id`)} and ${readableOrigin(viewer, 's')})`;
  if (cond.operator === 'exists' || cond.operator === 'notExists') {
    const any = has(() => db`true`);
    return cond.operator === 'notExists' ? db`not ${any}` : any;
  }
  const ids = cond.operator === 'in' ? cond.values! : [cond.value!];
  const classIn: ClassPredicate =
    cond.classMatch === 'exact' || !inference ? (column) => db`${column} = any(${ids}::uuid[])` : (column) => db`${column} in ${classSubtreeFragment(ids)}`;
  const matches = has(classIn);
  return cond.operator === 'neq' ? db`not ${matches}` : matches;
}

// Reads the alias `n` whatever filterFragment's alias: every caller selects
// `from nodes n`. body and externalUrl may be null, so neq is null-safe: a node
// without one is different.
function intrinsicLeafFragment(cond: IntrinsicConditionInput, viewer: Viewer, inference: boolean): postgres.Fragment {
  if (cond.field === 'classId') return classLeafFragment(cond, viewer, inference);
  const col = db.unsafe(INTRINSIC_EXPR[cond.field]);
  switch (cond.operator) {
    case 'exists':
      return db`${col} is not null`;
    case 'notExists':
      return db`${col} is null`;
    case 'eq':
      return db`${col} = ${castIntrinsicLiteral(cond.field, cond.value!)}`;
    case 'neq':
      return db`${col} is distinct from ${castIntrinsicLiteral(cond.field, cond.value!)}`;
    case 'gt':
      return db`${col} > ${castIntrinsicLiteral(cond.field, cond.value!)}`;
    case 'gte':
      return db`${col} >= ${castIntrinsicLiteral(cond.field, cond.value!)}`;
    case 'lt':
      return db`${col} < ${castIntrinsicLiteral(cond.field, cond.value!)}`;
    case 'lte':
      return db`${col} <= ${castIntrinsicLiteral(cond.field, cond.value!)}`;
    case 'contains':
      return db`position(lower(${cond.value!}) in lower(${col})) > 0`;
    case 'startsWith':
      // A value prefix, unlike a property's name-prefix startsWith.
      return db`position(lower(${cond.value!}) in lower(${col})) = 1`;
    case 'in':
      return db`${col} in ${db(cond.values!.map((v) => castIntrinsicLiteral(cond.field, v)))}`;
    default:
      // Unreachable after validateIntrinsicCondition (nodeFilter.ts).
      throw new Error(`unsupported intrinsic operator "${cond.operator}"`);
  }
}

// Correlated on node_id first, the primary key's lead, so lower() runs over one
// node's rows and needs no expression index. Values are deduplicated lowercased,
// so `hasAll` counts distinct requirements (['Foo','foo'] is one).
function tagLeafFragment(cond: TagConditionInput, alias: string): postgres.Fragment {
  const row = db.unsafe(`${alias}.id`);
  if (cond.operator === 'has') {
    return db`exists (select 1 from node_tags t where t.node_id = ${row} and lower(t.tag) = lower(${cond.value!.trim()}))`;
  }
  const lowered = [...new Set(cond.values!.map((v) => v.trim().toLowerCase()))];
  const any = db`exists (select 1 from node_tags t where t.node_id = ${row} and lower(t.tag) = any(${lowered}::text[]))`;
  switch (cond.operator) {
    case 'hasAny':
      return any;
    case 'hasNone':
      return db`not ${any}`;
    case 'hasAll':
      return db`(select count(distinct lower(t.tag)) from node_tags t where t.node_id = ${row} and lower(t.tag) = any(${lowered}::text[])) = ${lowered.length}`;
    default:
      // Unreachable after validateTagCondition (nodeFilter.ts).
      throw new Error(`unsupported tag operator "${cond.operator}"`);
  }
}

// Every child is wrapped in parens, the first included: AND binds tighter than
// OR and would silently change what a nested tree matches.
export function filterFragment(node: NodeFilterInput, datatypes: Map<string, string>, alias: string, viewer: Viewer, inference = true): postgres.Fragment {
  if (node.property) return leafFragment(node.property, datatypes.get(node.property.name) ?? 'text', alias, viewer, inference);
  if (node.edge) return edgeLeafFragment(node.edge, datatypes, alias, viewer, inference);
  if (node.intrinsic) return intrinsicLeafFragment(node.intrinsic, viewer, inference);
  if (node.tag) return tagLeafFragment(node.tag, alias);
  const glue = node.and ? db`and` : db`or`;
  const kids = (node.and ?? node.or)!.map((c) => db`(${filterFragment(c, datatypes, alias, viewer, inference)})`);
  return kids.reduce((acc, frag) => db`${acc} ${glue} ${frag}`);
}

// A property sorts by its safe-cast value, NULLs last either way, so unset
// values don't crowd either end. updated_at desc, then the id, break every
// tie, so offset paging neither skips nor repeats a row.
function orderByFragment(orderBy: ListOrder, datatype: string, viewer: Viewer): postgres.Fragment {
  const ties = db`n.updated_at desc, n.id`;
  if (!orderBy) return ties;
  if (orderBy === 'relevance') return db`rank desc, ${ties}`;
  const dir = orderBy.direction === 'asc' ? db`asc` : db`desc`;
  if (orderBy.kind === 'intrinsic') {
    // No order by a set of classes: fromWireOrderBy refuses it.
    const expr = INTRINSIC_EXPR[orderBy.name as keyof typeof INTRINSIC_EXPR];
    return expr ? db`${db.unsafe(expr)} ${dir}, ${ties}` : ties;
  }
  const valueExpr =
    datatype === 'number'
      ? db`prop_safe_numeric(pp.value)`
      : datatype === 'date'
        ? db`prop_safe_date(pp.value)`
        : db`pp.value`;
  return db`(select ${valueExpr} from node_properties pp where pp.node_id = n.id and pp.name = ${orderBy.name} and ${readableOrigin(viewer, 'pp')} limit 1) ${dir} nulls last, ${ties}`;
}

/** How a list is ordered: a field or property, by relevance to the
 * full-text term, or (null) most recently updated first. */
export type ListOrder = OrderByInput | 'relevance' | null | undefined;

/** Which nodes a list covers: pages only (the GraphQL `nodes` query and
 * query blocks), or every node (the /search page). */
export type NodeScope = 'page' | 'node';

export interface NodeFilterRow {
  id: string;
  slug: string;
  space_slug: string | null;
  title: string;
  // A Date, as postgres.js returns it: convert to an ISO string before it
  // reaches a hit type, never pass one to esc() or templateBinding.ts.
  created_at: Date;
  updated_at: Date;
  body: BodyKind | null;
  space_id: string;
  created_by: string | null;
  // Every class it has, named in the request's locale, in the order of their names.
  classes: NodeClassRef[];
  locale: string; // the content language (nodes.locale)
  external_url: string | null; // a link document's address; null otherwise
  // HL_START/HL_STOP-highlighted excerpt around the term's match; '' without one.
  snippet: string;
}

export interface FindNodesOpts {
  first: number;
  offset: number;
  orderBy?: ListOrder;
  scope: NodeScope;
  /** A full-text term the nodes must match (the search overlay's matching,
   * ftsSql.server.ts); it also yields each row's rank and excerpt. */
  text?: string | null;
  /** False: every condition finds what is stated alone. */
  inference?: boolean;
}

// Shared by the rows and their count, so the two always agree. The visibility
// predicate is ANDed at the outermost level and built from `user` alone; the
// filter tree sits in its own parens, so no filter shape or term can bypass it.
function listFromWhere(
  user: SessionUser | null,
  filter: NodeFilterInput | null,
  datatypes: Map<string, string>,
  opts: Pick<FindNodesOpts, 'scope' | 'text' | 'inference'>
): postgres.Fragment {
  const tree = filter ? filterFragment(filter, datatypes, 'n', user, opts.inference ?? true) : db`true`;
  const scope = opts.scope === 'page' ? db`p.id is not null` : db`true`;
  // Over every node, a collection is found by a member's title too, for this viewer (memberTitleMatches).
  const text = !opts.text
    ? db`true`
    : opts.scope === 'node'
      ? db`(n.id in ${ftsMatchingIds(opts.text)} or n.id in ${memberTitleMatches(user, opts.text)})`
      : db`n.id in ${ftsMatchingIds(opts.text)}`;
  const documents = opts.scope === 'node' ? db`left join documents d on d.id = n.id left join collections cl on cl.id = n.id` : db``;
  return db`
    from nodes n left join pages p on p.id = n.id ${documents} ${db.unsafe(spaceJoin('n'))}
    where ${scope} and (${tree}) and ${text} and ${readableNodes(user, 'n')}`;
}

// ts_headline sits in the select list: Postgres evaluates a costly output column
// after the sort and the limit, so only the returned rows are excerpted.
function textColumns(user: SessionUser | null, scope: NodeScope, text: string | null | undefined): postgres.Fragment {
  if (!text) return db`0::real as rank, ''::text as snippet, ''::text as member_snippet`;
  if (scope === 'page') return db`${ftsRank('p', text)} as rank, ${pageHeadline('p', text)} as snippet, ''::text as member_snippet`;
  // A collection that does not match itself was found by a member's title: that title is its excerpt.
  return db`coalesce(${ftsRank('p', text)}, ${ftsRank('d', text)}, ${ftsRank('cl', text)}) as rank,
    case when p.id is not null then ${pageHeadline('p', text)} when d.id is not null then ${documentHeadline('d', text)}
      when ${ftsMatches('cl', text)} then ${collectionHeadline('cl', text)} else '' end as snippet,
    case when cl.id is not null and not (${ftsMatches('cl', text)}) then ${memberTitleHeadline('n', user, text)} else '' end as member_snippet`;
}

// Timed under a label (docs/architecture/logging.md, "Performance and limits"), never SQL
// text or parameters: those carry token hashes and whole documents.
export function findNodesByFilter(...args: Parameters<typeof findNodesByFilterImpl>): ReturnType<typeof findNodesByFilterImpl> {
  const label = args[3].scope === 'page' ? 'query.filter' : 'query.list';
  return timed(label, () => findNodesByFilterImpl(...args)) as ReturnType<typeof findNodesByFilterImpl>;
}

async function findNodesByFilterImpl(
  user: SessionUser | null,
  filter: NodeFilterInput | null,
  datatypes: Map<string, string>,
  opts: FindNodesOpts
): Promise<NodeFilterRow[]> {
  const orderBy = opts.orderBy === 'relevance' && !opts.text ? null : opts.orderBy;
  const sortDatatype = orderBy && orderBy !== 'relevance' && orderBy.kind !== 'intrinsic' ? (datatypes.get(orderBy.name) ?? 'text') : 'text';
  const externalUrl = opts.scope === 'node' ? db`d.external_url` : db`null::text as external_url`;
  const rows = await db<(Omit<NodeFilterRow, 'classes'> & { classes: StoredClassRef[]; member_snippet: string })[]>`
    select n.id, n.slug, ${db.unsafe(spaceSlugColumn())}, n.title, n.created_at, n.updated_at, n.body, n.space_id, n.created_by,
           ${db.unsafe(nodeClassesColumn())}, n.locale, ${externalUrl}, ${textColumns(user, opts.scope, opts.text)}
    ${listFromWhere(user, filter, datatypes, opts)}
    order by ${orderByFragment(orderBy, sortDatatype, user)} limit ${opts.first} offset ${opts.offset}`;
  const label = labelCache();
  return rows.map(({ classes, member_snippet, ...r }) => ({
    ...r,
    snippet: r.snippet || containsSnippet(member_snippet),
    classes: toClassRefs(classes, label),
  }));
}

// The total behind a paged list, under the same visibility predicate as the rows.
export function countNodesByFilter(...args: Parameters<typeof countNodesByFilterImpl>): ReturnType<typeof countNodesByFilterImpl> {
  return timed('query.count', () => countNodesByFilterImpl(...args)) as ReturnType<typeof countNodesByFilterImpl>;
}

async function countNodesByFilterImpl(
  user: SessionUser | null,
  filter: NodeFilterInput | null,
  datatypes: Map<string, string>,
  opts: Pick<FindNodesOpts, 'scope' | 'text' | 'inference'>
): Promise<number> {
  const [row] = await db<{ total: number }[]>`select count(*)::int as total ${listFromWhere(user, filter, datatypes, opts)}`;
  return row.total;
}

// What the GraphQL `nodes` query and query blocks list.
export function findPagesByFilter(
  user: SessionUser | null,
  filter: NodeFilterInput,
  datatypes: Map<string, string>,
  opts: { first: number; offset: number; orderBy?: OrderByInput | null; inference?: boolean }
): Promise<NodeFilterRow[]> {
  return findNodesByFilter(user, filter, datatypes, { ...opts, scope: 'page' });
}
