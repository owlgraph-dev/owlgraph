// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { afterAll, describe, expect, it } from 'vitest';
import { listVocabularies } from '#lib/features/semantic/server.ts';
import { call, formAction, startApp, type ServedApp } from '#tests/integration/http.ts';

// Who manages vocabularies, over HTTP (docs/features/006-semantic-layer.md,
// criterion 2): whoever may manage the schema, in its settings section.

const app = await startApp();

describe.skipIf(app.skipped)('vocabularies, over HTTP', () => {
  const served = app as ServedApp;
  afterAll(() => served.close());

  let made = 0;
  const prefix = () => `http-voc-${++made}`;
  const stored = async (p: string) => (await listVocabularies()).find((v) => v.prefix === p);
  const save = (fields: Record<string, string>, as: 'admin' | 'editorA') => formAction(served, '/settings/schema/vocabularies?/save', fields, { as });

  it('006.2 whoever may manage the schema makes a vocabulary and changes its label, description and IRI, its prefix staying; an editor does neither, and a taken prefix is refused', async () => {
    const p = prefix();
    const made = await save({ mode: 'create', prefix: p, iri: 'https://example.org/http-voc/', 'label.en': 'HTTP vocabulary', 'description.en': 'Made over HTTP' }, 'admin');
    expect(made.type, JSON.stringify(made.data)).toBe('success');
    expect(await stored(p)).toMatchObject({ iri: 'https://example.org/http-voc/', label: { en: 'HTTP vocabulary' }, description: { en: 'Made over HTTP' } });

    const changed = await save({ mode: 'edit', prefix: p, iri: 'https://example.org/http-voc#', 'label.en': 'HTTP vocabulary, changed', 'description.en': 'Changed' }, 'admin');
    expect(changed.type).toBe('success');
    expect(await stored(p)).toMatchObject({ prefix: p, iri: 'https://example.org/http-voc#', label: { en: 'HTTP vocabulary, changed' }, description: { en: 'Changed' } });

    const taken = await save({ mode: 'create', prefix: p, 'label.en': 'Again' }, 'admin');
    expect([taken.type, taken.status]).toEqual(['failure', 409]);
    expect(taken.data).toMatchObject({ error: { code: 'prefix_taken' } });

    // An editor may not manage the schema: the section and its actions are refused, nothing stored.
    expect((await call(served, '/settings/schema/vocabularies', { as: 'editorA' })).status).toBe(403);
    const other = prefix();
    expect((await save({ mode: 'create', prefix: other, 'label.en': 'Not theirs' }, 'editorA')).status).toBe(403);
    expect(await stored(other)).toBeUndefined();
    expect((await save({ mode: 'edit', prefix: p, 'label.en': 'Not theirs' }, 'editorA')).status).toBe(403);
    expect((await formAction(served, '/settings/schema/vocabularies?/delete', { prefix: p }, { as: 'editorA' })).status).toBe(403);
    expect(await stored(p)).toMatchObject({ label: { en: 'HTTP vocabulary, changed' } });

    // Its manager deletes it while it holds nothing.
    expect((await formAction(served, '/settings/schema/vocabularies?/delete', { prefix: p }, { as: 'admin' })).type).toBe('success');
    expect(await stored(p)).toBeUndefined();
  });
});
