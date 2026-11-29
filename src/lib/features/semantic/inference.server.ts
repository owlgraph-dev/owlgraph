// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Inference when a query runs (docs/architecture/semantic-layer.md,
// "Inference"): a statement made with a term also holds for each of the
// term's ancestors, and a relationship reads from its other end under its
// type's inverse. Nothing inferred is stored. Each helper rewrites a condition
// with the schema's terms — a walk over two small tables, bounded by the
// schema's size, never by the number of nodes — and every read built on them
// stays the viewer's: what follows from a statement they may not read is
// absent for them, since the statement is. Without inference a name means
// itself alone. `union`, not `union all`, ends every walk, a cycle included.
import type postgres from 'postgres';
import { db } from '#lib/platform/db.server.ts';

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
