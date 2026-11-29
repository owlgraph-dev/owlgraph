// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Inference when a query runs (docs/architecture/semantic-layer.md,
// "Inference"): a statement made with a term also holds for each of the
// term's ancestors, a relationship reads from its other end under its type's
// inverse, and a domain or a range declared as an inference gives a class.
// Nothing inferred is stored. Each helper rewrites a condition
// with the schema's terms — a walk over two small tables, bounded by the
// schema's size, never by the number of nodes — and every read built on them
// stays the viewer's: what follows from a statement they may not read is
// absent for them, since the statement is. Without inference a name means
// itself alone. `union`, not `union all`, ends every walk, a cycle included.
import type postgres from 'postgres';
import { db } from '#lib/platform/db.server.ts';
import { isUuid } from '#lib/features/nodes/index.ts';
import { readableNodes, readableOrigin } from '#lib/features/nodes/server.ts';
import type { ClassGround } from './nodeClass';

type Viewer = { id: string; role: string } | null;

/** Which end of a relationship the asking node is at. */
export type RelationshipDirection = 'outgoing' | 'incoming' | 'either';

/** `column` is the property `name`, and with inference one of the properties below it. */
export function propertyNameMatches(column: postgres.Fragment, name: string, inference: boolean): postgres.Fragment {
  if (!inference) return db`${column} = ${name}`;
  return db`${column} in (
    with recursive down(name) as (
      select ${name}::text
      union
      select d.name from property_definitions d join down on d.parent_name = down.name
    )
    select name from down)`;
}

/** `column` is the relationship type `slug`, and with inference one of the types below it. */
export function relationshipTypeMatches(column: postgres.Fragment, slug: string, inference: boolean): postgres.Fragment {
  if (!inference) return db`${column} = ${slug}`;
  return db`${column} in (
    with recursive down(slug) as (
      select ${slug}::text
      union
      select r.slug from relationship_types r join down on r.parent_slug = down.slug
    )
    select slug from down)`;
}

/** With inference, `column` is a type the inverse `name` reads backwards: its type, or a type below it. False without. */
function inverseTypeMatches(column: postgres.Fragment, name: string, inference: boolean): postgres.Fragment {
  if (!inference) return db`false`;
  return db`${column} in (
    with recursive down(slug) as (
      select slug from relationship_types where inverse_name = ${name}
      union
      select r.slug from relationship_types r join down on r.parent_slug = down.slug
    )
    select slug from down)`;
}

const FLIPPED: Record<RelationshipDirection, RelationshipDirection> = { outgoing: 'incoming', incoming: 'outgoing', either: 'either' };

/**
 * An edge `l` answering a relationship asked by `name` in `direction`, the
 * asking node at `atSource` (it starts the edge) or `atTarget` (the edge ends
 * there): stated with the type, or with inference a type below it, as asked;
 * or, when `name` is an inverse, its type's edge read backwards.
 */
export function relationshipNameMatches(
  name: string,
  direction: RelationshipDirection,
  inference: boolean,
  atSource: postgres.Fragment,
  atTarget: postgres.Fragment
): postgres.Fragment {
  const at = (d: RelationshipDirection) => (d === 'outgoing' ? atSource : d === 'incoming' ? atTarget : db`(${atSource} or ${atTarget})`);
  return db`((${relationshipTypeMatches(db`l.relationship_type`, name, inference)} and ${at(direction)})
    or (${inverseTypeMatches(db`l.relationship_type`, name, inference)} and ${at(FLIPPED[direction])}))`;
}

/**
 * The names a stored edge reads under, for a `with recursive` list:
 * `type_up(name, via)` pairs a type `via` with itself and, with inference,
 * each of its ancestors; `edge_reading(name, via, flipped)` adds, with
 * inference, the inverse of each, read backwards. A reading is inferred
 * unless it is the type itself, forwards.
 */
export function edgeReadingsCte(inference: boolean): postgres.Fragment {
  return db`type_up(name, via) as (
      select slug, slug from relationship_types
      union
      select rt.parent_slug, u.via from type_up u join relationship_types rt on rt.slug = u.name
      where rt.parent_slug is not null and ${inference}
    ),
    edge_reading(name, via, flipped) as (
      select name, via, false from type_up
      union all
      select rt.inverse_name, u.via, true from type_up u join relationship_types rt on rt.slug = u.name
      where rt.inverse_name is not null and ${inference}
    )`;
}

/** The properties below each of `names`, each name with itself first; a name with no definition is itself alone. */
export async function propertiesBelow(names: readonly string[], inference = true): Promise<Map<string, string[]>> {
  const out = new Map(names.map((n) => [n, [n]]));
  if (!inference || names.length === 0) return out;
  const rows = await db<{ root: string; name: string }[]>`
    with recursive down(root, name) as (
      select d.name, d.name from property_definitions d where d.name = any(${[...names]}::text[])
      union
      select down.root, d.name from property_definitions d join down on d.parent_name = down.name
    )
    select root, name from down where root <> name order by name`;
  for (const r of rows) out.get(r.root)?.push(r.name);
  return out;
}

/** The relationship types below each of `slugs`, each with itself first. */
export async function relationshipTypesBelow(slugs: readonly string[], inference = true): Promise<Map<string, string[]>> {
  const out = new Map(slugs.map((s) => [s, [s]]));
  if (!inference || slugs.length === 0) return out;
  const rows = await db<{ root: string; slug: string }[]>`
    with recursive down(root, slug) as (
      select r.slug, r.slug from relationship_types r where r.slug = any(${[...slugs]}::text[])
      union
      select down.root, r.slug from relationship_types r join down on r.parent_slug = down.slug
    )
    select root, slug from down where root <> slug order by slug`;
  for (const r of rows) out.get(r.root)?.push(r.slug);
  return out;
}

/** The names a relationship can be asked by — a type's slug, or an inverse name: of `names`, those that are one. */
export async function existingRelationshipNames(names: readonly string[]): Promise<Set<string>> {
  if (names.length === 0) return new Set();
  const rows = await db<{ name: string }[]>`
    select slug as name from relationship_types where slug = any(${[...names]}::text[])
    union
    select inverse_name from relationship_types where inverse_name = any(${[...names]}::text[])`;
  return new Set(rows.map((r) => r.name));
}

// ---------------------------------------------------------------------------
// Classes from domains and ranges (docs/features/006-semantic-layer.md,
// criteria 21 and 25). A node is of a class when it has a value of a property
// whose domain infers the class, or of a property below one; when it starts a
// relationship whose type's domain infers it, or ends one whose type's range
// does, a type below one included. A statement counts only if the viewer may
// read every node it rests on: the node itself (the caller's check), the node
// at a relationship's other end and the body that stated it. A suggestion
// infers nothing, and neither does a property on an edge.

/** Which classes a condition asks for, as a predicate on a class id column. */
export type ClassPredicate = (column: postgres.Fragment) => postgres.Fragment;

/** The property names whose domain, or an ancestor's, infers a class `classIn` admits: an uncorrelated subquery. */
function inferringProperties(classIn: ClassPredicate): postgres.Fragment {
  return db`(
    with recursive down(name) as (
      select d.name from property_definitions d where d.domain_infers and ${classIn(db`d.domain_class_id`)}
      union
      select c.name from property_definitions c join down on c.parent_name = down.name
    )
    select name from down)`;
}

/** The relationship types whose domain (or range), or an ancestor's, infers a class `classIn` admits. */
function inferringTypes(end: 'domain' | 'range', classIn: ClassPredicate): postgres.Fragment {
  const infers = db.unsafe(end === 'domain' ? 'r.domain_infers' : 'r.range_infers');
  const classColumn = db.unsafe(end === 'domain' ? 'r.domain_class_id' : 'r.range_class_id');
  return db`(
    with recursive down(slug) as (
      select r.slug from relationship_types r where ${infers} and ${classIn(classColumn)}
      union
      select c.slug from relationship_types c join down on c.parent_slug = down.slug
    )
    select slug from down)`;
}

/**
 * The nodes that are, for `viewer`, of a class `classIn` admits by a domain or
 * a range: a whole `select` of node ids, uncorrelated, so a condition asks
 * "is this node among them" — one set built from the matching statements,
 * not a check per node. The term walks are evaluated once, as arrays; each
 * part is skipped outright while no term infers that way, and a
 * relationship's other end is checked only for the edges that match.
 */
export function inferredClassMembers(viewer: Viewer, classIn: ClassPredicate): postgres.Fragment {
  return db`
    select ip.node_id from node_properties ip
    where (select exists (select 1 from property_definitions where domain_infers))
      and ip.name = any(array${inferringProperties(classIn)}) and ${readableOrigin(viewer, 'ip')}
    union all
    select ie.source_id from edges ie
    where (select exists (select 1 from relationship_types where domain_infers))
      and ie.relationship_type = any(array${inferringTypes('domain', classIn)})
      and exists (select 1 from nodes iother where iother.id = ie.target_id and ${readableNodes(viewer, 'iother')})
      and ${readableOrigin(viewer, 'ie')}
    union all
    select ie.target_id from edges ie
    where (select exists (select 1 from relationship_types where range_infers))
      and ie.relationship_type = any(array${inferringTypes('range', classIn)})
      and exists (select 1 from nodes iother where iother.id = ie.source_id and ${readableNodes(viewer, 'iother')})
      and ${readableOrigin(viewer, 'ie')}`;
}

/**
 * Every class a node has by a domain or a range, with what it follows from: a
 * whole statement (`node_id, class_id, kind, term`, kind being `property`,
 * `source` or `target`), over the nodes `node` admits — a predicate on the
 * node under the alias it is given.
 */
export function domainRangeClassRows(viewer: Viewer, node: (alias: string) => postgres.Fragment): postgres.Fragment {
  return db`
    with recursive prop_infers(name, class_id) as (
      select d.name, d.domain_class_id from property_definitions d where d.domain_infers
      union
      select c.name, pi.class_id from property_definitions c join prop_infers pi on c.parent_name = pi.name
    ),
    domain_infers(slug, class_id) as (
      select r.slug, r.domain_class_id from relationship_types r where r.domain_infers
      union
      select c.slug, di.class_id from relationship_types c join domain_infers di on c.parent_slug = di.slug
    ),
    range_infers(slug, class_id) as (
      select r.slug, r.range_class_id from relationship_types r where r.range_infers
      union
      select c.slug, ri.class_id from relationship_types c join range_infers ri on c.parent_slug = ri.slug
    )
    select p.node_id, pi.class_id, 'property' as kind, p.name as term
    from node_properties p join prop_infers pi on pi.name = p.name join nodes pn on pn.id = p.node_id
    where ${node('pn')} and ${readableOrigin(viewer, 'p')}
    union
    select e.source_id, di.class_id, 'source', e.relationship_type
    from edges e join domain_infers di on di.slug = e.relationship_type
      join nodes es on es.id = e.source_id join nodes et on et.id = e.target_id
    where ${node('es')} and ${readableNodes(viewer, 'et')} and ${readableOrigin(viewer, 'e')}
    union
    select e.target_id, ri.class_id, 'target', e.relationship_type
    from edges e join range_infers ri on ri.slug = e.relationship_type
      join nodes es on es.id = e.source_id join nodes et on et.id = e.target_id
    where ${node('et')} and ${readableNodes(viewer, 'es')} and ${readableOrigin(viewer, 'e')}`;
}

/**
 * The classes each of `nodeIds` has by a domain or a range for `viewer`, each
 * with what it follows from. The caller has checked that the viewer may read
 * the nodes themselves.
 */
export async function domainRangeClasses(viewer: Viewer, nodeIds: readonly string[]): Promise<Map<string, Map<string, ClassGround[]>>> {
  const out = new Map<string, Map<string, ClassGround[]>>();
  const ids = [...new Set(nodeIds.filter((id) => isUuid(id)))];
  if (ids.length === 0) return out;
  const rows = await db<{ node_id: string; class_id: string; kind: 'property' | 'source' | 'target'; term: string }[]>`
    select * from (${domainRangeClassRows(viewer, (alias) => db`${db.unsafe(`${alias}.id`)} = any(${ids}::uuid[])`)}) r
    order by r.node_id, r.class_id, r.kind, r.term`;
  for (const r of rows) {
    const classes = out.get(r.node_id) ?? new Map<string, ClassGround[]>();
    const ground: ClassGround = r.kind === 'property' ? { kind: 'property', name: r.term } : { kind: 'relationship', type: r.term, end: r.kind };
    classes.set(r.class_id, [...(classes.get(r.class_id) ?? []), ground]);
    out.set(r.node_id, classes);
  }
  return out;
}
