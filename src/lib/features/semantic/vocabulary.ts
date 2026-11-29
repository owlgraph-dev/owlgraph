// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Every term — a property, a relationship type, a class — belongs to one
// vocabulary and is named `prefix:name`, or by its bare name in the
// instance's own vocabulary, whose prefix is empty
// (docs/architecture/semantic-layer.md, "Vocabularies").

/** The instance's own vocabulary: its terms carry no prefix. */
export const OWN_VOCABULARY = '';

/** Where a property is annotated and defined unless another vocabulary is chosen. */
export const DEFAULT_PROPERTY_VOCABULARY = 'core';

// Query-template parameters reuse the semanticProperty mark but are slots the
// query builder's mapping binds, not properties. No vocabulary has the prefix,
// which keeps them out of every list of the schema; the server refuses a
// vocabulary, a term or a value under it.
export const PARAMETER_PREFIX = 'parameter';

/** A prefix, and a term's own name: letters, digits, underscores and hyphens, fit for an IRI. */
export const NAME_RE = /^[\w-]+$/;

/** A term's full name: `prefix:name`, or a bare name. */
export const TERM_NAME_RE = /^(?:[\w-]+:)?[\w-]+$/;

export function termName(prefix: string, name: string): string {
  return prefix ? `${prefix}:${name}` : name;
}

/** The prefix a full name is under, '' for a bare one. */
export function prefixOf(name: string): string {
  const i = name.indexOf(':');
  return i > 0 ? name.slice(0, i) : '';
}

/** A full name without its prefix. */
export function localNameOf(name: string): string {
  const prefix = prefixOf(name);
  return prefix ? name.slice(prefix.length + 1) : name;
}

export function isParameterName(name: string | null | undefined): boolean {
  return typeof name === 'string' && name.startsWith(`${PARAMETER_PREFIX}:`);
}

// "parameter:package_name" -> "package_name"; any other name is unchanged.
export function parameterLocalName(name: string): string {
  return isParameterName(name) ? name.slice(PARAMETER_PREFIX.length + 1) : name;
}

/** A vocabulary as pickers show it, its label in the request's language. */
export interface VocabularyOption {
  prefix: string;
  label: string;
  description: string;
}

// A Select reads an empty value as none chosen, so the instance's own
// vocabulary is chosen by a key no prefix can be.
export const OWN_VOCABULARY_KEY = ':';

export function vocabularyKey(prefix: string): string {
  return prefix === OWN_VOCABULARY ? OWN_VOCABULARY_KEY : prefix;
}

export function prefixFromKey(key: string): string {
  return key === OWN_VOCABULARY_KEY ? OWN_VOCABULARY : key;
}
