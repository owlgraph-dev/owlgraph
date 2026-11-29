// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// A relationship type is a term of a vocabulary (vocabularies.server.ts): its
// slug is its full name, `prefix:name` or bare in the instance's own. The
// properties an edge of a type carries are an explicit mapping to property
// definitions: a type may want properties from several vocabularies. A type
// may sit below a parent, name its inverse — a name of its vocabulary that
// reads its edges from their other end — and declare a domain and a range.
// The edges and their values live in features/graph/edges.server.ts.
import { db } from '#lib/platform/db.server.ts';
import { hasText, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
import { localizedJson, parseLocalizedText } from '#lib/platform/i18n/localizedText.server.ts';
import { PARAMETER_PREFIX, TERM_NAME_RE, prefixOf } from './vocabulary';
import { lockVocabulary } from './vocabularies.server';
import { assertClass } from './properties.server';
import { existingRelationshipNames } from './inference.server';
import { CodedError } from '#lib/platform/codedError.ts';

// Stored LocalizedText, resolved by each channel (docs/architecture/languages.md). A null
// inverse_label means none, never an empty map.
export interface RelationshipType {
  slug: string;
  /** The prefix of its vocabulary; '' for the instance's own. */
  vocabulary: string;
  label: LocalizedText;
  description: LocalizedText;
  inverse_label: LocalizedText | null;
  /** The type it sits below; a relationship stated with it holds for the parent too. */
  parent_slug: string | null;
  /** The name its edges read under from their other end, in its vocabulary; null for none. */
  inverse_name: string | null;
  /** The classes it suggests, or with *_infers infers, for its source and its target. */
  domain_class_id: string | null;
  domain_infers: boolean;
  range_class_id: string | null;
  range_infers: boolean;
}

const TYPE_COLUMNS = 'slug, vocabulary, label, description, inverse_label, parent_slug, inverse_name, domain_class_id, domain_infers, range_class_id, range_infers';

// A property mapped onto a relationship type, its label still stored.
export interface RelationshipTypeProperty {
  name: string;
  label: LocalizedText;
  datatype: string;
}

export async function listRelationshipTypes(): Promise<RelationshipType[]> {
  return db<RelationshipType[]>`select ${db.unsafe(TYPE_COLUMNS)} from relationship_types order by slug`;
}

// One round trip for every slug: what a relationship is stated with.
export async function getExistingRelationshipTypeSlugs(slugs: string[]): Promise<Set<string>> {
  if (slugs.length === 0) return new Set();
  const rows = await db<{ slug: string }[]>`select slug from relationship_types where slug in ${db(slugs)}`;
  return new Set(rows.map((r) => r.slug));
}

// One round trip for every name a query asks a relationship by: a type's slug,
// or an inverse name, which asks for the type from the other end — and without
// inference finds nothing, since nothing is stated that way round.
export async function getExistingRelationshipNames(names: string[]): Promise<Set<string>> {
  return existingRelationshipNames(names);
}

// Within a vocabulary a relationship type, a property and an inverse never
// share a name: the vocabulary's row is locked while one is made. A parent is
// another type, never one below it; domain and range are classes. Left out
// on a change, the parent, the inverse name, the domain and the range stay.
export async function upsertRelationshipType(def: {
  slug: string;
  label?: LocalizedText;
  description?: LocalizedText;
  inverseLabel?: LocalizedText | null;
  parent?: string | null;
  inverseName?: string | null;
  domainClassId?: string | null;
  domainInfers?: boolean;
  rangeClassId?: string | null;
  rangeInfers?: boolean;
}): Promise<RelationshipType> {
  const slug = String(def.slug ?? '').trim();
  if (!TERM_NAME_RE.test(slug)) {
    throw new CodedError('invalid_key', 'A name may only contain letters, numbers, underscores and hyphens (no spaces), after a prefix and a colon.');
  }
  const vocabulary = prefixOf(slug);
  if (vocabulary === PARAMETER_PREFIX) {
    throw new CodedError('reserved_vocabulary', `"${PARAMETER_PREFIX}" is reserved for query-template parameters; relationship types cannot be defined in it.`);
  }
  const label = parseLocalizedText(def.label);
  const description = parseLocalizedText(def.description);
  const inverseLabel = parseLocalizedText(def.inverseLabel);
  return db.begin(async (sql) => {
    await lockVocabulary(sql, vocabulary);
    const [property] = await sql`select 1 from property_definitions where name = ${slug}`;
    const [inverse] = await sql`select 1 from relationship_types where inverse_name = ${slug}`;
    if (property || inverse) throw new CodedError('term_name_taken', 'A property of that vocabulary has that name.');
    const [existing] = await sql<RelationshipType[]>`select ${sql.unsafe(TYPE_COLUMNS)} from relationship_types where slug = ${slug}`;
    const keep = <T>(given: T | undefined, stored: T): T => (given === undefined ? stored : given);
    const clean = (v: string | null | undefined) => (v === undefined ? undefined : String(v ?? '').trim() || null);
    const parent = keep(clean(def.parent), existing?.parent_slug ?? null);
    const inverseName = keep(clean(def.inverseName), existing?.inverse_name ?? null);
    const domain = keep(clean(def.domainClassId), existing?.domain_class_id ?? null);
    const range = keep(clean(def.rangeClassId), existing?.range_class_id ?? null);
    const domainInfers = domain !== null && keep(def.domainInfers, existing?.domain_infers ?? false) === true;
    const rangeInfers = range !== null && keep(def.rangeInfers, existing?.range_infers ?? false) === true;

    if (parent !== null) {
      const [ok] = await sql`select 1 from relationship_types where slug = ${parent}`;
      const [cycle] = await sql`
        with recursive down(slug) as (
          select ${slug}::text
          union
          select r.slug from relationship_types r join down on r.parent_slug = down.slug
        )
        select 1 from down where slug = ${parent}`;
      if (!ok || cycle) throw new CodedError('term_parent_invalid', 'A parent is another relationship type, never itself or one below it.');
    }
    if (inverseName !== null) {
      const taken = async () => {
        const [term] = await sql`
          select 1 from property_definitions where name = ${inverseName}
          union all select 1 from relationship_types where slug = ${inverseName} or (inverse_name = ${inverseName} and slug <> ${slug})`;
        return !!term;
      };
      if (!TERM_NAME_RE.test(inverseName) || prefixOf(inverseName) !== vocabulary || inverseName === slug || (await taken())) {
        throw new CodedError('inverse_invalid', "An inverse is a name of the type's vocabulary that no other term has.");
      }
    }
    if (domain !== null) await assertClass(sql, domain);
    if (range !== null) await assertClass(sql, range);

    const [row] = await sql<RelationshipType[]>`
      insert into relationship_types (slug, vocabulary, label, description, inverse_label,
        parent_slug, inverse_name, domain_class_id, domain_infers, range_class_id, range_infers)
      values (${slug}, ${vocabulary}, ${localizedJson(sql, label)}, ${localizedJson(sql, description)},
              ${hasText(inverseLabel) ? localizedJson(sql, inverseLabel) : null},
              ${parent}, ${inverseName}, ${domain}, ${domainInfers}, ${range}, ${rangeInfers})
      on conflict (slug) do update
        set label = excluded.label, description = excluded.description,
            inverse_label = excluded.inverse_label,
            parent_slug = excluded.parent_slug, inverse_name = excluded.inverse_name,
            domain_class_id = excluded.domain_class_id, domain_infers = excluded.domain_infers,
            range_class_id = excluded.range_class_id, range_infers = excluded.range_infers,
            updated_at = now()
      returning ${sql.unsafe(TYPE_COLUMNS)}`;
    return row;
  });
}

// on delete restrict raises a foreign-key violation while edges use the type,
// and while another type sits below it.
export async function deleteRelationshipType(slug: string) {
  try {
    await db`delete from relationship_types where slug = ${slug}`;
  } catch (e) {
    const err = e as Error & { code?: string; constraint_name?: string };
    if (err.code === '23503' && err.constraint_name === 'relationship_types_parent_fkey') {
      throw new CodedError('term_has_children', 'Cannot delete a term other terms sit below.');
    }
    if (err.code === '23503') {
      throw new CodedError('relationship_type_in_use', 'Cannot delete a relationship type that is still used by existing edges.');
    }
    throw e;
  }
}

// Every type's mapping in one round trip.
export async function getAllRelationshipTypeProperties(): Promise<Map<string, RelationshipTypeProperty[]>> {
  const rows = await db<(RelationshipTypeProperty & { slug: string })[]>`
    select rtp.relationship_type_slug as slug, pd.name, pd.label, pd.datatype
    from relationship_type_properties rtp
    join property_definitions pd on pd.name = rtp.property_name
    order by rtp.relationship_type_slug, pd.name`;
  const map = new Map<string, RelationshipTypeProperty[]>();
  for (const r of rows) {
    const list = map.get(r.slug) ?? [];
    list.push({ name: r.name, label: r.label, datatype: r.datatype });
    map.set(r.slug, list);
  }
  return map;
}

// Replaced wholesale: mapping rows have no identity worth keeping. Both FKs are
// real here, unlike edge_properties.name, so an unknown name fails, never no-ops.
export async function setRelationshipTypeProperties(slug: string, propertyNames: string[]): Promise<void> {
  await db.begin(async (sql) => {
    await sql`delete from relationship_type_properties where relationship_type_slug = ${slug}`;
    for (const name of propertyNames) {
      await sql`insert into relationship_type_properties (relationship_type_slug, property_name) values (${slug}, ${name})`;
    }
  });
}

