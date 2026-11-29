// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// A relationship type is a term of a vocabulary (vocabularies.server.ts): its
// slug is its full name, `prefix:name` or bare in the instance's own. The
// properties an edge of a type carries are an explicit mapping to property
// definitions: a type may want properties from several vocabularies. The edges
// and their values live in features/graph/edges.server.ts.
import { db } from '#lib/platform/db.server.ts';
import { hasText, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
import { localizedJson, parseLocalizedText } from '#lib/platform/i18n/localizedText.server.ts';
import { PARAMETER_PREFIX, TERM_NAME_RE, prefixOf } from './vocabulary';
import { lockVocabulary } from './vocabularies.server';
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
}

// A property mapped onto a relationship type, its label still stored.
export interface RelationshipTypeProperty {
  name: string;
  label: LocalizedText;
  datatype: string;
}

export async function listRelationshipTypes(): Promise<RelationshipType[]> {
  return db<RelationshipType[]>`
    select slug, vocabulary, label, description, inverse_label
    from relationship_types order by slug`;
}

// One round trip for every slug a filter references.
export async function getExistingRelationshipTypeSlugs(slugs: string[]): Promise<Set<string>> {
  if (slugs.length === 0) return new Set();
  const rows = await db<{ slug: string }[]>`select slug from relationship_types where slug in ${db(slugs)}`;
  return new Set(rows.map((r) => r.slug));
}

// Within a vocabulary a relationship type and a property never share a name:
// the vocabulary's row is locked while one is made.
export async function upsertRelationshipType(def: {
  slug: string;
  label?: LocalizedText;
  description?: LocalizedText;
  inverseLabel?: LocalizedText | null;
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
    if (property) throw new CodedError('term_name_taken', 'A property of that vocabulary has that name.');
    const [row] = await sql<RelationshipType[]>`
      insert into relationship_types (slug, vocabulary, label, description, inverse_label)
      values (${slug}, ${vocabulary}, ${localizedJson(sql, label)}, ${localizedJson(sql, description)},
              ${hasText(inverseLabel) ? localizedJson(sql, inverseLabel) : null})
      on conflict (slug) do update
        set label = excluded.label, description = excluded.description,
            inverse_label = excluded.inverse_label,
            updated_at = now()
      returning slug, vocabulary, label, description, inverse_label`;
    return row;
  });
}

// on delete restrict raises a foreign-key violation while edges use the type.
export async function deleteRelationshipType(slug: string) {
  try {
    await db`delete from relationship_types where slug = ${slug}`;
  } catch (e) {
    const err = e as Error & { code?: string };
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

