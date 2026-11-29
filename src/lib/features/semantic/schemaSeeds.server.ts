// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The migrations' seed rows of the schema again, for the e2e reseed after a
// truncate; keep them in step with migrations/0007_vocabularies.sql and
// migrations/0008_shapes.sql.
import type { LocalizedText } from '#lib/platform/i18n/localizedText.ts';
import type { ShapeFieldInput } from './shapes';

export interface VocabularySeed {
  prefix: string;
  label: LocalizedText;
  description: LocalizedText;
}

export interface PropertyDefinitionSeed {
  localName: string;
  vocabulary: string;
  label: LocalizedText;
  datatype: string;
  description: LocalizedText;
}

export const CORE_VOCABULARY_SEED: VocabularySeed = {
  prefix: 'core',
  label: { en: 'Core', de: 'Kern' },
  description: { en: 'The default prefix for properties.', de: 'Das Standardpräfix für Eigenschaften.' },
};

export const DOCUMENTS_VOCABULARY_SEED: VocabularySeed = {
  prefix: 'documents',
  label: { en: 'Documents', de: 'Dokumente' },
  description: { en: 'Well-known fields for uploaded documents.', de: 'Bekannte Felder für hochgeladene Dokumente.' },
};

export const DOCUMENT_PROPERTY_SEEDS: readonly PropertyDefinitionSeed[] = [
  { localName: 'author', vocabulary: 'documents', label: { en: 'Author', de: 'Autor' }, datatype: 'text', description: {} },
  {
    localName: 'source',
    vocabulary: 'documents',
    label: { en: 'Source', de: 'Quelle' },
    datatype: 'text',
    description: {
      en: 'Bibliographic source, such as the publisher or journal. Not the link to the document itself.',
      de: 'Bibliografische Quelle, etwa Verlag oder Zeitschrift. Nicht der Link zum Dokument selbst.',
    },
  },
  { localName: 'description', vocabulary: 'documents', label: { en: 'Description', de: 'Beschreibung' }, datatype: 'longtext', description: {} },
  { localName: 'abstract', vocabulary: 'documents', label: { en: 'Abstract', de: 'Zusammenfassung' }, datatype: 'longtext', description: {} },
];

/** The document kind of body's shape as migrations/0008_shapes.sql makes it: the document properties by name, none required. */
export const DOCUMENT_SHAPE_SEED: readonly ShapeFieldInput[] = DOCUMENT_PROPERTY_SEEDS.map((d) => `${d.vocabulary}:${d.localName}`)
  .sort()
  .map((term) => ({ term, required: false, maxCount: null }));
