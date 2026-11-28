// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// What the /search page's load hands its components.
import type { DocumentKind } from './searchCards';
import type { BodyKind } from '#lib/features/nodes/index.ts';

/** One result as its card shows it, the same shape for every node. */
export interface SearchResultCard {
  id: string;
  // Null for a node without a body.
  body: BodyKind | null;
  title: string;
  url: string;
  /** The content language: `lang` on the title and the excerpt. */
  locale: string;
  /** Its classes' names in the interface language. With none, the card names
   * its kind of body, or for a document the kind of document it is. */
  classNames: string[];
  documentKind: DocumentKind | null;
  /** A link document's host, shown with its kind. */
  linkHost: string;
  /** The excerpt: around the term's match (with HL_START/HL_STOP marks) when
   * `highlighted`, otherwise a description-like property or the lead text. */
  excerpt: string;
  highlighted: boolean;
  /** ISO timestamp. */
  updatedAt: string;
  /** '' in the default space, the site's root. */
  spaceName: string;
  tags: string[];
}

/** A space the viewer may see, by its URL value. */
export interface SearchSpaceOption {
  value: string;
  name: string;
}


/** A node a picker offers: one with a body, of a kind the picker asks for. */
export interface NodeSearchResult {
  body: BodyKind;
  id: string;
  title: string;
  /** Its slug within its space (a page link keeps it beside the id). */
  slug: string;
  href: string;
  space: string | null;
  /** The integration a document or collection comes from (its plugin's id), or null for the core's own. */
  plugin: string | null;
  /** That integration's name. */
  pluginLabel: string | null;
}

/** A page of a node search: the matches, whether more follow, and the kinds that have a node titled exactly as searched. */
export interface NodeSearchPage {
  results: NodeSearchResult[];
  more: boolean;
  exact: NodeSearchResult['body'][];
}
