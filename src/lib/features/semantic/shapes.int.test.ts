// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, expect, it } from 'vitest';
import { createPage } from '#lib/features/pages/server.ts';
import { connectAs, jsonOf, textOf } from '#tests/integration/mcp.ts';
import { userOf } from '#tests/integration/users.ts';
import {
  createVocabulary,
  deletePropertyDefinition,
  getShape,
  setManualProperties,
  setNodeClasses,
  setShape,
  upsertNodeClass,
  upsertPropertyDefinition,
} from './server';

// Writing a shape (the settings' Fields dialog calls setShape), and an agent
// reading a node against its shapes (get_node_fields).

let made = 0;
async function shaped() {
  const prefix = `shpint${++made}`;
  await createVocabulary({ prefix, label: { en: 'Shapes' } });
  for (const local of ['one', 'two']) await upsertPropertyDefinition({ localName: local, vocabulary: prefix, label: { en: local } });
  const cls = await upsertNodeClass({ slug: `shape-int-${made}`, label: { en: `Shaped ${made}` } });
  return { prefix, cls };
}
const field = (term: string, required = false, maxCount: number | null = null) => ({ term, required, maxCount });

describe('writing a shape', () => {
  it('refuses a field that is no defined term, a field named twice, a maximum under one, a collection’s membership and a target there is not, and keeps the shape it had', async () => {
    const { prefix, cls } = await shaped();
    await setShape({ classId: cls.id }, [field(`${prefix}:one`)]);
    const refusals: [() => Promise<unknown>, string][] = [
      [() => setShape({ classId: cls.id }, [field(`${prefix}:none`)]), 'field_unknown'],
      [() => setShape({ classId: cls.id }, [field(`${prefix}:one`), field(`${prefix}:one`, true)]), 'field_duplicate'],
      [() => setShape({ classId: cls.id }, [field(`${prefix}:one`, false, 0)]), 'invalid_max_count'],
      [() => setShape({ classId: cls.id }, [field(`${prefix}:one`, false, 1.5)]), 'invalid_max_count'],
      [() => setShape({ classId: cls.id }, [field('contains')]), 'relationship_type_reserved'],
      [() => setShape({ classId: '00000000-0000-4000-8000-00000000dead' }, []), 'class_not_found'],
      [() => setShape({ body: 'folder' as never }, []), 'invalid_request'],
    ];
    for (const [refused, code] of refusals) await expect(refused(), code).rejects.toMatchObject({ code });
    expect((await getShape({ classId: cls.id })).map((f) => f.term)).toEqual([`${prefix}:one`]);
  });

  it('loses a field whose term is deleted, the rest in their order', async () => {
    const { prefix, cls } = await shaped();
    await setShape({ classId: cls.id }, [field(`${prefix}:two`), field(`${prefix}:one`)]);
    await deletePropertyDefinition(`${prefix}:two`);
    expect((await getShape({ classId: cls.id })).map((f) => f.term)).toEqual([`${prefix}:one`]);
  });
});

describe('get_node_fields', () => {
  it('gives a node’s fields with their values, and the report only to one who may change it; a node the agent may not read is not found', async () => {
    const { prefix, cls } = await shaped();
    await setShape({ classId: cls.id }, [field(`${prefix}:one`, true), field(`${prefix}:two`, false, 1)]);
    const admin = await userOf('admin');
    const node = await createPage(`Agent shaped ${made}`, admin, { visibility: 'public' });
    await setNodeClasses(node.id, [cls.id]);
    await setManualProperties(node.id, [
      { name: `${prefix}:two`, value: 'a' },
      { name: `${prefix}:two`, value: 'b' },
    ]);

    type Answer = { classes: { name: string }[]; fields: { name: string; required: boolean; maxCount: number | null; values?: string[] }[]; report?: { name: string; problem: string }[] };
    const asEditor = jsonOf<Answer>(await (await connectAs('editorA')).callTool({ name: 'get_node_fields', arguments: { nodeId: node.id } }));
    expect(asEditor.classes.map((c) => c.name)).toEqual([`Shaped ${made}`]);
    expect(asEditor.fields).toEqual([
      expect.objectContaining({ name: `${prefix}:one`, required: true, maxCount: null, values: [] }),
      expect.objectContaining({ name: `${prefix}:two`, required: false, maxCount: 1, values: ['a', 'b'] }),
    ]);
    expect(asEditor.report?.map((s) => [s.name, s.problem])).toEqual([
      [`${prefix}:one`, 'missing'],
      [`${prefix}:two`, 'too_many'],
    ]);

    const asViewer = jsonOf<Answer>(await (await connectAs('viewer')).callTool({ name: 'get_node_fields', arguments: { nodeId: node.id } }));
    expect(asViewer.fields).toHaveLength(2);
    expect(asViewer.report).toBeUndefined();

    const hidden = await createPage(`Agent hidden ${made}`, admin, { visibility: 'restricted' });
    const refused = await (await connectAs('editorC')).callTool({ name: 'get_node_fields', arguments: { nodeId: hidden.id } });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toBe('Node not found');
  });
});
