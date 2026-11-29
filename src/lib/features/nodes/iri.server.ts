// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// A node's IRI on this instance, under the base IRI the operator set
// (docs/guides/deployment.md, "The base IRI").
import { baseIri } from '#lib/platform/baseIri.server.ts';
import { nodeIriUnder } from './iri';

export function nodeIri(id: string): string {
  return nodeIriUnder(baseIri(), id);
}
