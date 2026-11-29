// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { JSDOM } from 'jsdom';
import { afterAll, describe, expect, it } from 'vitest';
import type { Role } from '#tests/integration/users.ts';
import { createLinkDocument } from '#lib/features/documents/server.ts';
import { stateRelationship } from '#lib/features/graph/server.ts';
import { createVocabulary, upsertNodeClass, upsertRelationshipType } from '#lib/features/semantic/server.ts';
import { call, createPage, startApp, type ServedApp } from '#tests/integration/http.ts';
import { userOf } from '#tests/integration/users.ts';

// A class from a range, as a node's page and the search show it
// (docs/features/006-semantic-layer.md, criteria 25 and 26): the same answer
// whichever way the node is asked for.

const app = await startApp();

describe.skipIf(app.skipped)('a class from a range, over HTTP', () => {
  const served = app as ServedApp;
  afterAll(() => served.close());

  const text = async (path: string, as: Role) => new JSDOM(await (await call(served, path, { as })).text()).window.document.body.textContent ?? '';

  it('006.25 a node’s page and the search name a class from the range of a relationship only to whoever may read the node it starts at', async () => {
    await createVocabulary({ prefix: 'drhttp', label: { en: 'Domains over HTTP' } });
    const work = await upsertNodeClass({ slug: 'drhttp-workpiece', label: { en: 'Workpiece Seventeen' } });
    await upsertRelationshipType({ slug: 'drhttp:wrote', label: { en: 'Wrote' }, rangeClassId: work.id, rangeInfers: true });
    // The writer's page is editorA's alone; the book, a document, anyone reads: a document's page names its classes.
    const by = await userOf('editorA');
    const hidden = await createPage(served, 'editorA', { visibility: 'restricted' });
    const book = await createLinkDocument({ url: 'https://example.org/handbook', title: 'An inferred handbook', createdBy: by.id, user: by });
    await stateRelationship(by, { sourceId: hidden.id, targetId: book.id, relationshipType: 'drhttp:wrote' });

    for (const [as, reads] of [
      ['editorA', true],
      ['viewer', false],
    ] as const) {
      const say = (what: string) => `${as}: ${what}`;
      expect((await text(`/${book.slug}`, as)).includes('Workpiece Seventeen'), say('the node’s page')).toBe(reads);
      expect((await text('/search?class=drhttp-workpiece', as)).includes('An inferred handbook'), say('the search by the class')).toBe(reads);
      expect((await text('/search?q=inferred%20handbook', as)).includes('Workpiece Seventeen'), say('the search card')).toBe(reads);
    }
  });
});
