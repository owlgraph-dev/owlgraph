// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Vocabularies (docs/architecture/semantic-layer.md, "Vocabularies"): a prefix
// and a namespace IRI, under which properties, relationship types and classes
// are named. A prefix never changes; the instance's own vocabulary has none and
// is never deleted. A namespace IRI not set is under the instance's base IRI
// (docs/adr/0028-a-nodes-iri-is-built-on-its-id.md).
import { db, type TxSql } from '#lib/platform/db.server.ts';
import { baseIri } from '#lib/platform/baseIri.server.ts';
import { CodedError } from '#lib/platform/codedError.ts';
import type { LocalizedText } from '#lib/platform/i18n/localizedText.ts';
import { localizedJson, parseLocalizedText } from '#lib/platform/i18n/localizedText.server.ts';
import { localizeVocabulary, type VocabularyOption } from './localizeSchema';
import { NAME_RE, OWN_VOCABULARY, PARAMETER_PREFIX, localNameOf } from './vocabulary';

// Stored LocalizedText; only the settings pages receive the maps (docs/architecture/languages.md).
export interface VocabularyRow {
  prefix: string;
  /** The namespace IRI set for it; null when it is under the base IRI. */
  iri: string | null;
  label: LocalizedText;
  description: LocalizedText;
  /** The namespace its terms' IRIs are built on: the one set, else the base IRI's. */
  namespace: string;
  /** How many properties, relationship types and classes it holds. */
  term_count: number;
}

/** The namespace of a vocabulary with no IRI of its own: one address per vocabulary, its terms after the hash. */
export function defaultNamespace(prefix: string, base = baseIri()): string {
  return prefix === OWN_VOCABULARY ? `${base}/-/vocabulary#` : `${base}/-/vocabulary/${prefix}#`;
}

/** A term's IRI: its vocabulary's namespace and its own name. */
export function termIri(namespace: string, name: string): string {
  return `${namespace}${localNameOf(name)}`;
}

/** An http(s) IRI ending in `/` or `#`, as a published vocabulary's namespace does; null when none is given. */
function namespaceIri(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  let url: URL | null = null;
  try {
    url = new URL(raw);
  } catch {
    url = null;
  }
  if (!url || !/^https?:\/\/[^\s#]+[/#]$/.test(raw) || url.username || url.password) {
    throw new CodedError('invalid_iri', 'A namespace IRI is an http(s) address ending in / or #.');
  }
  return raw;
}

type StoredVocabulary = Omit<VocabularyRow, 'namespace'>;

function withNamespace(row: StoredVocabulary): VocabularyRow {
  return { ...row, namespace: row.iri ?? defaultNamespace(row.prefix) };
}

const VOCABULARY_COLUMNS = `v.prefix, v.iri, v.label, v.description,
  ((select count(*) from property_definitions d where d.vocabulary = v.prefix)
   + (select count(*) from relationship_types r where r.vocabulary = v.prefix)
   + (select count(*) from node_classes c where c.vocabulary = v.prefix))::int as term_count`;

/** The instance's own first, then by prefix. */
export async function listVocabularies(sql: TxSql = db): Promise<VocabularyRow[]> {
  const rows = await sql<StoredVocabulary[]>`
    select ${sql.unsafe(VOCABULARY_COLUMNS)} from vocabularies v order by v.prefix <> '', v.prefix`;
  return rows.map(withNamespace);
}

/** What the editor's pickers offer, labels resolved for the request. */
export async function listVocabularyOptions(): Promise<VocabularyOption[]> {
  return (await listVocabularies()).map(localizeVocabulary);
}

export async function getVocabulary(prefix: string, sql: TxSql = db): Promise<VocabularyRow | null> {
  const [row] = await sql<StoredVocabulary[]>`select ${sql.unsafe(VOCABULARY_COLUMNS)} from vocabularies v where v.prefix = ${prefix}`;
  return row ? withNamespace(row) : null;
}

function iriTaken(e: unknown): boolean {
  const err = e as { code?: string; constraint_name?: string };
  return err.code === '23505' && err.constraint_name === 'vocabularies_iri_key';
}

/** Refuses a prefix that is taken, reserved or no fit for an IRI. */
export async function createVocabulary(def: { prefix: string; iri?: string | null; label?: LocalizedText; description?: LocalizedText }): Promise<VocabularyRow> {
  const prefix = String(def.prefix ?? '').trim();
  if (!NAME_RE.test(prefix)) {
    throw new CodedError('invalid_key', 'A prefix may only contain letters, numbers, underscores and hyphens (no spaces).');
  }
  if (prefix === PARAMETER_PREFIX) {
    throw new CodedError('reserved_key', `"${PARAMETER_PREFIX}" is reserved for query-template parameters and cannot be a vocabulary.`);
  }
  const iri = namespaceIri(def.iri);
  const label = parseLocalizedText(def.label);
  const description = parseLocalizedText(def.description);
  try {
    const [row] = await db<{ prefix: string }[]>`
      insert into vocabularies (prefix, iri, label, description)
      values (${prefix}, ${iri}, ${localizedJson(db, label)}, ${localizedJson(db, description)})
      on conflict (prefix) do nothing
      returning prefix`;
    if (!row) throw new CodedError('prefix_taken', 'A vocabulary with that prefix already exists.');
  } catch (e) {
    if (iriTaken(e)) throw new CodedError('iri_taken', 'Another vocabulary has that namespace IRI.');
    throw e;
  }
  return (await getVocabulary(prefix))!;
}

/** Its label, description and IRI; a prefix never changes. */
export async function updateVocabulary(prefix: string, def: { iri?: string | null; label?: LocalizedText; description?: LocalizedText }): Promise<VocabularyRow> {
  const iri = namespaceIri(def.iri);
  const label = parseLocalizedText(def.label);
  const description = parseLocalizedText(def.description);
  try {
    const [row] = await db<{ prefix: string }[]>`
      update vocabularies set iri = ${iri}, label = ${localizedJson(db, label)}, description = ${localizedJson(db, description)}
      where prefix = ${prefix}
      returning prefix`;
    if (!row) throw new CodedError('not_found', 'Vocabulary not found');
  } catch (e) {
    if (iriTaken(e)) throw new CodedError('iri_taken', 'Another vocabulary has that namespace IRI.');
    throw e;
  }
  return (await getVocabulary(prefix))!;
}

/**
 * Refused for the instance's own, for one that holds a term or gives a class
 * or a kind of body its fields, and for one whose prefix a stored value's name
 * on a node or an edge still uses.
 */
export async function deleteVocabulary(prefix: string): Promise<void> {
  if (prefix === OWN_VOCABULARY) throw new CodedError('own_vocabulary', "The instance's own vocabulary cannot be deleted.");
  const inUse = () => new CodedError('vocabulary_in_use', 'This vocabulary still holds terms, or a stored name uses its prefix.');
  await db.begin(async (sql) => {
    const [row] = await sql`select 1 from vocabularies where prefix = ${prefix} for update`;
    if (!row) throw new CodedError('not_found', 'Vocabulary not found');
    const [named] = await sql<{ used: boolean }[]>`
      select exists (select 1 from node_properties where starts_with(name, ${prefix} || ':'))
          or exists (select 1 from edge_properties where starts_with(name, ${prefix} || ':')) as used`;
    if (named.used) throw inUse();
    try {
      await sql`delete from vocabularies where prefix = ${prefix}`;
    } catch (e) {
      if ((e as { code?: string }).code === '23503') throw inUse();
      throw e;
    }
  });
}

/**
 * Locks a vocabulary's row for a term being made in it, so a property and a
 * relationship type of one name cannot be made at once; refuses one that does
 * not exist.
 */
export async function lockVocabulary(sql: TxSql, prefix: string): Promise<void> {
  const [row] = await sql`select 1 from vocabularies where prefix = ${prefix} for update`;
  if (!row) throw new CodedError('vocabulary_not_found', 'That vocabulary does not exist.');
}
