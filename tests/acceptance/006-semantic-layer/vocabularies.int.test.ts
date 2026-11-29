// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { graphql } from 'graphql';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { stateRelationship } from '#lib/features/graph/server.ts';
import { createPage, saveDoc } from '#lib/features/pages/server.ts';
import { getNodes, schema } from '#lib/features/query/server.ts';
import {
  createVocabulary,
  deletePropertyDefinition,
  deleteVocabulary,
  getManualProperties,
  getNodeClassFields,
  getNodeProperties,
  getPropertySuggestions,
  listNodeClasses,
  listPropertyDefinitions,
  listPropertyNames,
  listRelationshipTypes,
  listVocabularies,
  setManualProperties,
  setNodeClasses,
  updateVocabulary,
  upsertNodeClass,
  upsertPropertyDefinition,
  upsertRelationshipType,
} from '#lib/features/semantic/server.ts';
import { db } from '#lib/platform/db.server.ts';
import { userOf, type Role } from '#tests/integration/users.ts';

// Vocabularies and terms (docs/features/006-semantic-layer.md, criteria 1 to 5),
// and who reads the schema (criterion 27), on vocabularies of each test's own.

let admin: SessionUser;
let editorC: SessionUser;
beforeAll(async () => {
  [admin, editorC] = await Promise.all([userOf('admin'), userOf('editorC')]);
});

let made = 0;
const prefix = () => `acc${++made}`;
const vocabulary = async (label: { en: string; de?: string } = { en: 'A vocabulary' }) => (await createVocabulary({ prefix: prefix(), label })).prefix;
const page = async (visibility: 'public' | 'restricted' = 'public') => createPage(`Vocabulary page ${++made}`, admin, { visibility });
const vocabularyOf = async (p: string) => (await listVocabularies()).find((v) => v.prefix === p);

async function graphqlAs(role: Role, source: string, variableValues?: Record<string, unknown>) {
  return graphql({ schema, source, variableValues, contextValue: { user: await userOf(role) } });
}

describe('a vocabulary’s terms', () => {
  it('006.1 every class, property and relationship type belongs to one vocabulary and is named prefix:name, or by its name alone in the instance’s own; within a vocabulary no two classes share a name, and no property and relationship type do', async () => {
    const v = await vocabulary();
    const own = `own${made}`;
    expect(await upsertPropertyDefinition({ localName: 'phase', vocabulary: v, label: { en: 'Phase' } })).toMatchObject({ name: `${v}:phase`, vocabulary: v });
    expect(await upsertPropertyDefinition({ localName: own, vocabulary: '', label: { en: 'Own' } })).toMatchObject({ name: own, vocabulary: '' });
    expect(await upsertRelationshipType({ slug: `${v}:leads`, label: { en: 'Leads' } })).toMatchObject({ slug: `${v}:leads`, vocabulary: v });
    expect(await upsertRelationshipType({ slug: `${own}-leads`, label: { en: 'Leads' } })).toMatchObject({ slug: `${own}-leads`, vocabulary: '' });
    expect(await upsertNodeClass({ slug: `${v}:Milestone`, label: { en: 'Milestone' } })).toMatchObject({ slug: `${v}:Milestone`, vocabulary: v });
    expect(await upsertNodeClass({ slug: `${own}-milestone`, label: { en: 'Milestone' } })).toMatchObject({ slug: `${own}-milestone`, vocabulary: '' });
    expect((await vocabularyOf(v))?.term_count).toBe(3);

    // Within the vocabulary: one name for one class, and for one property or relationship type.
    await expect(upsertRelationshipType({ slug: `${v}:phase`, label: { en: 'Phase' } })).rejects.toMatchObject({ code: 'term_name_taken' });
    await expect(upsertPropertyDefinition({ localName: 'leads', vocabulary: v, label: { en: 'Leads' } })).rejects.toMatchObject({ code: 'term_name_taken' });
    await expect(upsertRelationshipType({ slug: own, label: { en: 'Own' } })).rejects.toMatchObject({ code: 'term_name_taken' });
    await expect(upsertNodeClass({ slug: `${v}:Milestone`, label: { en: 'Milestone' } })).rejects.toMatchObject({ code: 'class_slug_taken' });
    // Another vocabulary's terms may have the same names.
    const other = await vocabulary();
    await upsertPropertyDefinition({ localName: 'phase', vocabulary: other, label: { en: 'Phase' } });
    await upsertRelationshipType({ slug: `${other}:leads`, label: { en: 'Leads' } });
    await upsertNodeClass({ slug: `${other}:Milestone`, label: { en: 'Milestone' } });
    // A term is in a vocabulary there is.
    await expect(upsertRelationshipType({ slug: 'nowhere:leads', label: { en: 'Leads' } })).rejects.toMatchObject({ code: 'vocabulary_not_found' });
    await expect(upsertPropertyDefinition({ localName: 'x', vocabulary: 'nowhere', label: { en: 'X' } })).rejects.toMatchObject({ code: 'vocabulary_not_found' });
  });

  it('006.2 a vocabulary is made with a prefix and a namespace IRI, and its label, description and IRI change; a prefix never changes; a prefix taken or reserved is refused', async () => {
    const p = prefix();
    const made = await createVocabulary({ prefix: p, iri: `https://example.org/${p}/`, label: { en: 'Made' }, description: { en: 'What it is' } });
    expect(made).toMatchObject({ prefix: p, iri: `https://example.org/${p}/`, namespace: `https://example.org/${p}/`, label: { en: 'Made' }, description: { en: 'What it is' } });
    const changed = await updateVocabulary(p, { iri: `https://example.org/${p}#`, label: { en: 'Changed' }, description: { en: 'Now this' } });
    expect(changed).toMatchObject({ prefix: p, iri: `https://example.org/${p}#`, label: { en: 'Changed' }, description: { en: 'Now this' } });
    // Without one of its own, its namespace is under the base IRI.
    expect((await updateVocabulary(p, { iri: '', label: { en: 'Changed' } })).namespace).toMatch(new RegExp(`^https?://[^/]+(/.*)?/-/vocabulary/${p}#$`));

    await expect(createVocabulary({ prefix: p, label: { en: 'Again' } })).rejects.toMatchObject({ code: 'prefix_taken' });
    await expect(createVocabulary({ prefix: 'parameter', label: { en: 'Parameters' } })).rejects.toMatchObject({ code: 'reserved_key' });
    for (const bad of ['', 'two words', 'a:b']) {
      await expect(createVocabulary({ prefix: bad, label: { en: 'Bad' } }), bad).rejects.toMatchObject({ code: 'invalid_key' });
    }
    await expect(createVocabulary({ prefix: prefix(), iri: 'https://example.org/no-end', label: { en: 'X' } })).rejects.toMatchObject({ code: 'invalid_iri' });
    await createVocabulary({ prefix: prefix(), iri: 'https://example.org/taken/', label: { en: 'X' } });
    await expect(createVocabulary({ prefix: prefix(), iri: 'https://example.org/taken/', label: { en: 'Y' } })).rejects.toMatchObject({ code: 'iri_taken' });
  });

  it('006.2 a vocabulary that holds a term, or whose prefix a stored name uses, is not deleted, and the instance’s own never is', async () => {
    const v = await vocabulary();
    await upsertPropertyDefinition({ localName: 'held', vocabulary: v, label: { en: 'Held' } });
    await expect(deleteVocabulary(v)).rejects.toMatchObject({ code: 'vocabulary_in_use' });
    await deletePropertyDefinition(`${v}:held`);

    // A value on a node, then one on an edge, keeps it.
    const [a, b] = [await page(), await page()];
    await setManualProperties(a.id, [{ name: `${v}:loose`, value: 'x' }]);
    await expect(deleteVocabulary(v)).rejects.toMatchObject({ code: 'vocabulary_in_use' });
    await setManualProperties(a.id, []);
    const type = (await upsertRelationshipType({ slug: `rel-${v}`, label: { en: 'Rel' } })).slug;
    await stateRelationship(admin, { sourceId: a.id, targetId: b.id, relationshipType: type, properties: [{ name: `${v}:weight`, value: '2' }] });
    await expect(deleteVocabulary(v)).rejects.toMatchObject({ code: 'vocabulary_in_use' });
    await stateRelationship(admin, { sourceId: a.id, targetId: b.id, relationshipType: type, properties: [] });

    await deleteVocabulary(v);
    expect(await vocabularyOf(v)).toBeUndefined();
    await expect(deleteVocabulary('')).rejects.toMatchObject({ code: 'own_vocabulary' });
    expect(await vocabularyOf('')).toBeDefined();
  });

  it('006.3 a vocabulary and a term have a label and a description in each of the site’s languages, and a name never changes with the language', async () => {
    const both = { label: { en: 'Projects', de: 'Projekte' }, description: { en: 'Project terms', de: 'Projektbegriffe' } };
    const v = (await createVocabulary({ prefix: prefix(), ...both })).prefix;
    await upsertPropertyDefinition({ localName: 'phase', vocabulary: v, label: { en: 'Phase', de: 'Phase (de)' }, description: { en: 'Where it is', de: 'Wo es steht' } });
    await upsertRelationshipType({ slug: `${v}:leads`, label: { en: 'Leads', de: 'Leitet' }, description: { en: 'Who leads', de: 'Wer leitet' }, inverseLabel: { en: 'Led by', de: 'Geleitet von' } });
    await upsertNodeClass({ slug: `${v}:Milestone`, label: { en: 'Milestone', de: 'Meilenstein' }, description: { en: 'A point', de: 'Ein Punkt' } });

    expect(await vocabularyOf(v)).toMatchObject(both);
    expect((await listPropertyDefinitions()).find((d) => d.name === `${v}:phase`)).toMatchObject({ label: { en: 'Phase', de: 'Phase (de)' }, description: { en: 'Where it is', de: 'Wo es steht' } });
    expect((await listRelationshipTypes()).find((r) => r.slug === `${v}:leads`)).toMatchObject({ label: { en: 'Leads', de: 'Leitet' }, description: { en: 'Who leads', de: 'Wer leitet' } });
    expect((await listNodeClasses()).find((c) => c.slug === `${v}:Milestone`)).toMatchObject({ label: { en: 'Milestone', de: 'Meilenstein' }, description: { en: 'A point', de: 'Ein Punkt' } });

    // Asked for in either language, a term answers with the same name and its label in that language.
    const source = `query($l: Locale) {
      vocabularies { prefix label(locale: $l) description(locale: $l) }
      propertyDefinitions { name label(locale: $l) }
      relationshipTypes { slug label(locale: $l) description(locale: $l) }
      nodeClasses { slug label(locale: $l) description(locale: $l) }
    }`;
    type Answer = {
      vocabularies: { prefix: string; label: string; description: string }[];
      propertyDefinitions: { name: string; label: string }[];
      relationshipTypes: { slug: string; label: string; description: string }[];
      nodeClasses: { slug: string; label: string; description: string }[];
    };
    const inLanguage = async (l: 'EN' | 'DE') => {
      const res = await graphqlAs('admin', source, { l });
      expect(res.errors).toBeUndefined();
      const data = res.data as Answer;
      return {
        vocabulary: data.vocabularies.find((x) => x.prefix === v),
        property: data.propertyDefinitions.find((x) => x.name === `${v}:phase`),
        relationship: data.relationshipTypes.find((x) => x.slug === `${v}:leads`),
        cls: data.nodeClasses.find((x) => x.slug === `${v}:Milestone`),
      };
    };
    expect(await inLanguage('EN')).toEqual({
      vocabulary: { prefix: v, label: 'Projects', description: 'Project terms' },
      property: { name: `${v}:phase`, label: 'Phase' },
      relationship: { slug: `${v}:leads`, label: 'Leads', description: 'Who leads' },
      cls: { slug: `${v}:Milestone`, label: 'Milestone', description: 'A point' },
    });
    expect(await inLanguage('DE')).toEqual({
      vocabulary: { prefix: v, label: 'Projekte', description: 'Projektbegriffe' },
      property: { name: `${v}:phase`, label: 'Phase (de)' },
      relationship: { slug: `${v}:leads`, label: 'Leitet', description: 'Wer leitet' },
      cls: { slug: `${v}:Milestone`, label: 'Meilenstein', description: 'Ein Punkt' },
    });
  });
});

describe('a name with no definition', () => {
  it('006.4 keeps working: stored, shown and found by queries, valued as text, in no class’s fields, makes no vocabulary, and is listed and counted only from the nodes its reader may read', async () => {
    const name = `adhoc${++made}:note`;
    const [open, hidden] = [await page(), await page('restricted')];
    await setManualProperties(open.id, [{ name, value: '10' }]);
    await setManualProperties(hidden.id, [{ name, value: '20' }]);

    expect(await getManualProperties(open.id)).toEqual([{ name, value: '10' }]);
    expect(await getNodeProperties(open.id, editorC)).toEqual([{ name, value: '10', origins: [{ kind: 'direct' }] }]);
    expect((await getNodes(editorC, { filter: { property: { name, operator: 'contains', value: '1' } }, first: 50 })).map((n) => n.id)).toEqual([open.id]);
    // Valued as text: a comparison of numbers is no operator of text.
    await expect(getNodes(admin, { filter: { property: { name, operator: 'gt', value: '9' } }, first: 50 })).rejects.toThrow(/operator/);
    expect(await vocabularyOf(name.split(':')[0])).toBeUndefined();

    // A class whose fields are core's offers no core name without a definition.
    const coreName = `core:adhoc${made}`;
    const cls = await upsertNodeClass({ slug: `adhoc-class-${made}`, label: { en: 'Ad hoc' }, fieldsVocabulary: 'core' });
    await setManualProperties(open.id, [{ name, value: '10' }, { name: coreName, value: 'x' }]);
    await setNodeClasses(open.id, [cls.id]);
    expect((await getNodeClassFields(open.id))!.definitions.map((d) => d.name)).not.toContain(coreName);

    // Listed and counted from what the reader may read.
    expect((await listPropertyNames(editorC)).find((p) => p.name === name)).toEqual({ name, count: 1 });
    expect((await listPropertyNames(admin)).find((p) => p.name === name)).toEqual({ name, count: 2 });
    const onlyHidden = `adhoc${made}:secret`;
    await setManualProperties(hidden.id, [{ name: onlyHidden, value: 's' }]);
    expect((await listPropertyNames(editorC)).some((p) => p.name === onlyHidden)).toBe(false);
    expect((await getPropertySuggestions(editorC)).some((p) => p.name === onlyHidden)).toBe(false);
    expect((await getPropertySuggestions(admin)).find((p) => p.name === onlyHidden)).toMatchObject({ datatype: '' });
  });
});

describe('the reserved prefix', () => {
  it('006.5 `parameter` is no vocabulary, term or value, and a template’s parameters appear in no list of the schema', async () => {
    await expect(createVocabulary({ prefix: 'parameter', label: { en: 'Parameters' } })).rejects.toMatchObject({ code: 'reserved_key' });
    await expect(upsertPropertyDefinition({ localName: 'slot', vocabulary: 'parameter', label: { en: 'Slot' } })).rejects.toMatchObject({ code: 'reserved_vocabulary' });
    await expect(upsertRelationshipType({ slug: 'parameter:slot', label: { en: 'Slot' } })).rejects.toMatchObject({ code: 'reserved_vocabulary' });
    await expect(upsertNodeClass({ slug: 'parameter:Slot', label: { en: 'Slot' } })).rejects.toMatchObject({ code: 'reserved_vocabulary' });

    const [a, b] = [await page(), await page()];
    // Set on a node, on a relationship directly, on a link in content, or marked in a template: never a value.
    expect(await setManualProperties(a.id, [{ name: 'parameter:slot', value: 'x' }, { name: 'core:kept', value: 'y' }])).toEqual([{ name: 'core:kept', value: 'y' }]);
    const type = (await upsertRelationshipType({ slug: `reserved-${++made}`, label: { en: 'Reserved' } })).slug;
    await stateRelationship(admin, { sourceId: a.id, targetId: b.id, relationshipType: type, properties: [{ name: 'parameter:slot', value: 'x' }] });
    await saveDoc(b.id, {
      type: 'doc',
      content: [
        { type: 'quickLink', attrs: { blockId: 'l', refType: 'page', targetPageId: a.id, label: 'Link', relationshipType: type, properties: { 'parameter:slot': 'x' } } },
        {
          type: 'queryBlock',
          attrs: { blockId: 'q', filter: { property: { name: 'core:kept', operator: 'EXISTS' } }, traversal: null, format: 'template' },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'pkg', marks: [{ type: 'semanticProperty', attrs: { propName: 'parameter:package', paramType: 'text' } }] }] }],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'loose', marks: [{ type: 'semanticProperty', attrs: { propName: 'parameter:loose' } }] }] },
      ],
    });
    expect(await db`select name from node_properties where starts_with(name, 'parameter:')`).toEqual([]);
    expect(await db`select name from edge_properties where starts_with(name, 'parameter:')`).toEqual([]);

    const reserved = (names: string[]) => names.filter((n) => n === 'parameter' || n.startsWith('parameter:'));
    expect(reserved((await listPropertyNames(admin)).map((p) => p.name))).toEqual([]);
    expect(reserved((await getPropertySuggestions(admin)).map((p) => p.name))).toEqual([]);
    expect(reserved((await listPropertyDefinitions()).map((p) => p.name))).toEqual([]);
    expect(reserved((await listVocabularies()).map((v) => v.prefix))).toEqual([]);
  });
});

describe('the schema, for the reader', () => {
  it('006.27 is read by whoever may read it today, whatever nodes they may read, and a class’s name on a node by whoever may read the node', async () => {
    // Terms used only on a node few may read.
    const v = await vocabulary();
    await upsertPropertyDefinition({ localName: 'secret', vocabulary: v, label: { en: 'Secret' } });
    const type = (await upsertRelationshipType({ slug: `${v}:hides`, label: { en: 'Hides' } })).slug;
    const cls = await upsertNodeClass({ slug: `${v}:Hidden`, label: { en: 'Hidden class' } });
    const [hidden, other] = [await page('restricted'), await page('restricted')];
    await setManualProperties(hidden.id, [{ name: `${v}:secret`, value: 's' }]);
    await stateRelationship(admin, { sourceId: hidden.id, targetId: other.id, relationshipType: type });
    await setNodeClasses(hidden.id, [cls.id]);

    const catalogs = 'query { vocabularies { prefix } propertyDefinitions { name } relationshipTypes { slug } nodeClasses { slug } }';
    const res = await graphqlAs('editorC', catalogs);
    expect(res.errors).toBeUndefined();
    const data = res.data as { vocabularies: { prefix: string }[]; propertyDefinitions: { name: string }[]; relationshipTypes: { slug: string }[]; nodeClasses: { slug: string }[] };
    expect(data.vocabularies.map((x) => x.prefix)).toContain(v);
    expect(data.propertyDefinitions.map((x) => x.name)).toContain(`${v}:secret`);
    expect(data.relationshipTypes.map((x) => x.slug)).toContain(type);
    expect(data.nodeClasses.map((x) => x.slug)).toContain(cls.slug);
    // A viewer reads no schema today.
    const viewer = await graphqlAs('viewer', 'query { vocabularies { prefix } }');
    expect(viewer.errors?.[0]?.message).toBe('forbidden');

    // A viewer who may read a node reads its class's name on it.
    const open = await page();
    const marker = `marker${made}`;
    await setManualProperties(open.id, [{ name: 'core:marker', value: marker }]);
    await setNodeClasses(open.id, [cls.id]);
    const nodes = await graphqlAs('viewer', 'query($f: NodeFilter!) { nodes(filter: $f) { id classes { slug name } } }', {
      f: { property: { name: 'core:marker', operator: 'EQ', value: marker } },
    });
    expect(nodes.errors).toBeUndefined();
    expect((nodes.data as { nodes: { id: string; classes: { slug: string; name: string }[] }[] }).nodes).toEqual([
      { id: open.id, classes: [{ slug: cls.slug, name: 'Hidden class' }] },
    ]);
  });
});
