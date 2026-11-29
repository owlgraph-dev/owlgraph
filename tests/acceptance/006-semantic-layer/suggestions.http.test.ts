// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { afterAll, describe, expect, it } from 'vitest';
import { createVocabulary, setNodeClasses, upsertNodeClass, upsertRelationshipType } from '#lib/features/semantic/server.ts';
import { call, createPage, startApp, type ServedApp } from '#tests/integration/http.ts';

// What the quick link's relationship picker offers first, over HTTP
// (docs/features/006-semantic-layer.md, criterion 12): the types whose domain
// and range fit the classes of the nodes the edge joins.

const app = await startApp();

describe.skipIf(app.skipped)('the relationship picker’s order, over HTTP', () => {
  const served = app as ServedApp;
  afterAll(() => served.close());

  type Option = { slug: string; suggested?: boolean };
  const offered = async (query: string, as: 'editorA' | 'editorC' = 'editorA'): Promise<Option[]> => {
    const res = await call(served, `/api/relationship-types${query}`, { as });
    expect(res.status).toBe(200);
    return ((await res.json()) as { results: Option[] }).results;
  };

  it('006.12 offers first the types whose domain and range fit the classes of the nodes it joins, ancestors included, and leaves every other type on offer', async () => {
    const prefix = 'sugg';
    await createVocabulary({ prefix, label: { en: 'Suggestions' } });
    const agent = await upsertNodeClass({ slug: 'sugg-agent', label: { en: 'Agent' } });
    const person = await upsertNodeClass({ slug: 'sugg-person', label: { en: 'Person' }, parentId: agent.id });
    const work = await upsertNodeClass({ slug: 'sugg-work', label: { en: 'Work' } });
    // Named so that by label alone the fitting types would come last.
    const wrote = await upsertRelationshipType({ slug: `${prefix}:wrote`, label: { en: 'zz wrote' }, domainClassId: agent.id, rangeClassId: work.id });
    const knows = await upsertRelationshipType({ slug: `${prefix}:knows`, label: { en: 'zz knows' }, domainClassId: person.id });
    const owns = await upsertRelationshipType({ slug: `${prefix}:owns`, label: { en: 'aa owns' }, domainClassId: work.id });
    const plain = await upsertRelationshipType({ slug: `${prefix}:mentions`, label: { en: 'aa mentions' } });

    const writer = await createPage(served, 'editorA');
    const book = await createPage(served, 'editorA');
    await setNodeClasses(writer.id, [person.id]);
    await setNodeClasses(book.id, [work.id]);

    const ours = (options: Option[]) => options.filter((o) => o.slug.startsWith(`${prefix}:`));
    const asked = ours(await offered(`?node=${writer.id}&target=${book.id}`));
    expect(asked.map((o) => [o.slug, o.suggested])).toEqual([
      [knows.slug, true],
      [wrote.slug, true],
      [plain.slug, false],
      [owns.slug, false],
    ]);
    // Without its target, a type with a range does not fit; unasked, the order is by label alone.
    expect(ours(await offered(`?node=${writer.id}`)).filter((o) => o.suggested).map((o) => o.slug)).toEqual([knows.slug]);
    expect(ours(await offered('')).map((o) => [o.slug, o.suggested])).toEqual([
      [plain.slug, undefined],
      [owns.slug, undefined],
      [knows.slug, undefined],
      [wrote.slug, undefined],
    ]);
  });

  it('006.12 tells nothing of a node the asker may not read: it has no class for them', async () => {
    const hidden = await createPage(served, 'editorA', { visibility: 'restricted' });
    const target = await createPage(served, 'editorC');
    const secret = await upsertNodeClass({ slug: 'sugg-secret', label: { en: 'Secret' } });
    await setNodeClasses(hidden.id, [secret.id]);
    const leaks = await upsertRelationshipType({ slug: 'sugg:reveals', label: { en: 'Reveals' }, domainClassId: secret.id });

    const forOwner = await offered(`?node=${hidden.id}&target=${target.id}`, 'editorA');
    expect(forOwner.find((o) => o.slug === leaks.slug)?.suggested).toBe(true);
    const forOther = await offered(`?node=${hidden.id}&target=${target.id}`, 'editorC');
    expect(forOther.some((o) => o.suggested)).toBe(false);
  });
});
