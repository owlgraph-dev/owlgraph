// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, expect, it } from 'vitest';
import { baseIri } from '#lib/platform/baseIri.server.ts';
import { NODE_IRI_PATH, nodeIriPath, nodeIriUnder } from './iri';

const ID = '0b4f6b8e-5d0a-4c1e-9f3a-2e7d8c9b1a60';

describe('a node’s IRI', () => {
  it('is the base IRI, the fixed path and the id', () => {
    expect(NODE_IRI_PATH).toBe('/-/node/');
    expect(nodeIriUnder('https://kb.example.org', ID)).toBe(`https://kb.example.org/-/node/${ID}`);
  });

  it('keeps a base IRI’s path, its trailing slash dropped', () => {
    expect(nodeIriUnder(baseIri({ BASE_IRI: 'https://example.org/knowledge/' }), ID)).toBe(`https://example.org/knowledge/-/node/${ID}`);
    expect(nodeIriUnder(baseIri({ ORIGIN: 'https://owlgraph.example.org' }), ID)).toBe(`https://owlgraph.example.org/-/node/${ID}`);
  });

  it('is answered on this instance at its path alone', () => {
    expect(nodeIriPath(ID)).toBe(`/-/node/${ID}`);
  });
});
