// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// A node's IRI (docs/adr/0028-a-nodes-iri-is-built-on-its-id.md): the
// instance's base IRI, a fixed path among the app's own addresses, and the
// node's id. Built on the id alone, it never changes with a rename or a move
// and says nothing of where the node sits. The path is fixed for good once
// an instance gives out its first IRI.

/** The path between the base IRI and a node's id. */
export const NODE_IRI_PATH = '/-/node/';

/** A node's IRI under `base`, an IRI with no trailing slash (as baseIri gives it). */
export function nodeIriUnder(base: string, id: string): string {
  return `${base}${NODE_IRI_PATH}${id}`;
}

/** Where this instance answers a node's IRI: what a sign-in returns to. */
export function nodeIriPath(id: string): string {
  return `${NODE_IRI_PATH}${id}`;
}
