// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page as screen, userEvent, type Locator } from 'vitest/browser';
import type { ActionResult, SubmitFunction } from '$app/forms';
import type { ActionAnswer } from '#tests/component/forms.ts';
import ClassesPage from './classes/+page.svelte';
import PropertiesPage from './properties/+page.svelte';
import VocabulariesPage from './vocabularies/+page.svelte';
import RelationshipsPage from './relationships/+page.svelte';
import type { PageData as ClassesData } from './classes/$types';
import type { PageData as PropertiesData } from './properties/$types';
import type { PageData as VocabulariesData } from './vocabularies/$types';
import type { PageData as RelationshipsData } from './relationships/$types';

// Each page renders with its load's data; SvelteKit's `update` is played back
// by rendering it with what the route would hand it next.

type Post = { action: string | null; formData: FormData };

// `$app/forms`' enhance: the submit is caught before it leaves the page and
// run through the page's submit function with the test's answer.
const forms = vi.hoisted(() => ({
  posts: [] as Post[],
  answer: (_post: Post): ActionAnswer => ({ type: 'success', status: 200 }),
  applied: async (_result: ActionResult): Promise<void> => {},
}));

vi.mock('$app/forms', () => ({
  enhance(form: HTMLFormElement, submit?: SubmitFunction) {
    async function onsubmit(event: SubmitEvent) {
      event.preventDefault();
      const formData = new FormData(form, event.submitter);
      const action = new URL(form.action);
      let cancelled = false;
      const after = await submit?.({ action, formData, formElement: form, controller: new AbortController(), submitter: event.submitter, cancel: () => (cancelled = true) });
      if (cancelled) return;
      const post = { action: form.getAttribute('action'), formData };
      forms.posts.push(post);
      const result: ActionResult = { ...forms.answer(post), location: action.pathname };
      const update = async () => forms.applied(result);
      if (typeof after === 'function') await after({ action, formData, formElement: form, result, update });
      else await update();
    }
    form.addEventListener('submit', onsubmit);
    return { destroy: () => form.removeEventListener('submit', onsubmit) };
  },
  applyAction: async () => {},
  deserialize: (text: string) => JSON.parse(text),
}));

beforeEach(() => {
  forms.posts = [];
  forms.answer = () => ({ type: 'success', status: 200 });
  forms.applied = async () => {};
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const dialog = () => screen.getByRole('dialog');
const rowOf = (text: string) => screen.getByRole('row').filter({ hasText: text });
const lastPost = () => forms.posts.at(-1)!;

async function pick(trigger: Locator, option: RegExp) {
  await trigger.click();
  await screen.getByRole('option', { name: option }).click();
}

const vocabulary = (prefix: string, label: Record<string, string>) => ({
  prefix,
  iri: null as string | null,
  namespace: prefix ? `http://owlgraph.test/-/vocabulary/${prefix}#` : 'http://owlgraph.test/-/vocabulary#',
  label,
  description: {},
  term_count: 0,
});
const OWN = vocabulary('', { en: 'Own vocabulary', de: 'Eigenes Vokabular' });
const CORE = vocabulary('core', { en: 'Core', de: 'Kern' });
const DOCUMENTS = vocabulary('documents', { en: 'Documents', de: 'Dokumente' });

describe('the class catalog', () => {
  type Row = ClassesData['classes'][number];
  const base = { vocabulary: '', description: {}, fields_vocabulary: null, overview_node_id: null, node_count: 0, overview_title: null, overview_path: null } as const;
  const TOPIC: Row = { ...base, id: 'c-topic', slug: 'topic', label: { en: 'Topic', de: 'Thema' }, parent_id: null, parent_slug: null, depth: 0, node_count: 4 };
  const REPORT: Row = { ...base, id: 'c-report', slug: 'report', label: { en: 'Report', de: 'Bericht' }, fields_vocabulary: 'documents', parent_id: null, parent_slug: null, depth: 0 };
  const WORK_PACKAGE: Row = { ...base, id: 'c-work-package', slug: 'work-package', label: { en: 'Work package' }, fields_vocabulary: 'core', parent_id: 'c-topic', parent_slug: 'topic', depth: 1 };
  const data = (classes: Row[]) => ({ classes, vocabularies: [OWN, CORE, DOCUMENTS] }) as unknown as ClassesData;

  it('posts a new class’s vocabulary, key, English label, parent and fields vocabulary to the save action, and its row’s Delete posts its id', async () => {
    const view = await render(ClassesPage, { data: data([REPORT, TOPIC]), form: null });
    // The save reloads the catalogue: the class is listed under its parent.
    forms.applied = (result) => view.rerender({ data: data([REPORT, TOPIC, WORK_PACKAGE]), form: result.type === 'success' ? { saved: true } : null });

    await screen.getByRole('button', { name: 'Add class' }).click();
    await expect.element(dialog()).toBeVisible();
    await dialog().getByLabelText('Key', { exact: true }).fill('work-package');
    await dialog().getByRole('textbox', { name: 'Label English', exact: true }).fill('Work package');
    await pick(dialog().getByRole('combobox', { name: 'Parent' }), /\(topic\)$/);
    await pick(dialog().getByRole('combobox', { name: 'Fields from vocabulary (optional)' }), /\(core\)$/);
    await dialog().getByRole('button', { name: 'Save' }).click();

    await vi.waitFor(() => expect(forms.posts).toHaveLength(1));
    const save = lastPost();
    expect(save.action).toBe('?/save');
    expect(save.formData.get('id')).toBe('');
    expect(save.formData.get('vocabulary')).toBe('');
    expect(save.formData.get('slug')).toBe('work-package');
    expect(save.formData.get('label.en')).toBe('Work package');
    expect(save.formData.get('parentId')).toBe(TOPIC.id);
    expect(save.formData.get('fieldsVocabulary')).toBe('core');
    await expect.element(dialog()).not.toBeInTheDocument();

    const row = rowOf('work-package');
    await expect.element(row).toMatchTextContent('Work package');
    await expect.element(row).toMatchTextContent('core');
    const remove = row.getByRole('button', { name: 'Delete' });
    await expect.element(remove).toBeEnabled();
    await remove.click();
    await vi.waitFor(() => expect(forms.posts).toHaveLength(2));
    expect(lastPost().action).toBe('?/delete');
    expect(lastPost().formData.get('id')).toBe(WORK_PACKAGE.id);
  });

  it('places a class with no parent at the top', async () => {
    await render(ClassesPage, { data: data([REPORT, TOPIC]), form: null });
    await screen.getByRole('button', { name: 'Add class' }).click();
    await dialog().getByLabelText('Key', { exact: true }).fill('memo');
    await dialog().getByRole('textbox', { name: 'Label English', exact: true }).fill('Memo');
    await dialog().getByRole('button', { name: 'Save' }).click();
    await vi.waitFor(() => expect(forms.posts).toHaveLength(1));
    expect(lastPost().formData.get('slug')).toBe('memo');
    expect(lastPost().formData.get('parentId')).toBe('');
  });
});

describe('the properties catalog', () => {
  type Row = PropertiesData['definitions'][number];
  const STATUS: Row = { name: 'core:status', vocabulary: 'core', label: { en: 'Status', de: 'Status' }, datatype: 'text', description: {} };

  it('keeps the modal open on a rejected save and shows the server’s error inside it', async () => {
    const view = await render(PropertiesPage, { data: { definitions: [STATUS], vocabularies: [OWN, CORE, DOCUMENTS] } as unknown as PropertiesData, form: null });
    const refusal = 'Invalid property name: not a valid name';
    forms.answer = () => ({ type: 'failure', status: 400, data: { error: { code: 'invalid_key', message: refusal } } });
    forms.applied = (result) => view.rerender({ form: result.type === 'failure' ? (result.data as { error: { code: string; message: string } }) : null });

    await expect.element(screen.getByRole('heading', { level: 1 })).toMatchTextContent('Properties');
    await screen.getByRole('button', { name: 'Add property' }).click();
    await expect.element(dialog().getByRole('heading', { name: 'Add property' })).toBeVisible();
    await dialog().getByLabelText('Name', { exact: true }).fill('not a valid name');
    await dialog().getByRole('textbox', { name: 'Label English', exact: true }).fill('E2E label');
    await dialog().getByRole('button', { name: 'Save' }).click();

    await vi.waitFor(() => expect(forms.posts).toHaveLength(1));
    expect(lastPost().action).toBe('?/save');
    expect(lastPost().formData.get('localName')).toBe('not a valid name');
    expect(lastPost().formData.get('vocabulary')).toBe('core');
    expect(lastPost().formData.get('label.en')).toBe('E2E label');
    await expect.element(dialog()).toBeVisible();
    await expect.element(dialog().getByRole('alert')).toMatchTextContent(refusal);
  });
});

describe('the vocabularies catalog', () => {
  type Row = VocabulariesData['vocabularies'][number];
  const data = (vocabularies: Row[]) => ({ vocabularies }) as unknown as VocabulariesData;
  const mine = (label: Row['label']): Row => vocabulary('e2evoc', label);

  it('opens the modal empty to add and loaded to edit, the prefix fixed once made, and posts the prefix, the IRI and the label', async () => {
    let vocabularies: Row[] = [OWN, CORE, DOCUMENTS];
    const view = await render(VocabulariesPage, { data: data(vocabularies), form: null });
    forms.applied = async (result) => {
      if (result.type !== 'success') return;
      const post = lastPost();
      if (post.action !== '?/save') return;
      const saved = { ...mine({ en: String(post.formData.get('label.en')) }), iri: String(post.formData.get('iri')) || null };
      vocabularies = [...vocabularies.filter((v) => v.prefix !== saved.prefix), saved];
      await view.rerender({ data: data(vocabularies), form: { saved: true } });
    };

    // The instance's own comes first, and is never deleted.
    const own = rowOf('(no prefix)');
    await expect.element(own).toMatchTextContent('Own vocabulary');
    await expect.element(own.getByRole('button', { name: 'Delete' })).toBeDisabled();

    await screen.getByRole('button', { name: 'Add vocabulary' }).click();
    await expect.element(dialog().getByRole('heading', { name: 'Add vocabulary' })).toBeVisible();
    const prefix = dialog().getByLabelText('Prefix', { exact: true });
    const label = dialog().getByRole('textbox', { name: 'Label English', exact: true });
    await expect.element(prefix).toHaveValue('');
    await expect.element(label).toHaveValue('');
    await prefix.fill('e2evoc');
    await dialog().getByLabelText('Namespace IRI (optional)').fill('https://schema.org/');
    await label.fill('E2E vocabulary');
    await dialog().getByRole('button', { name: 'Save' }).click();
    await vi.waitFor(() => expect(forms.posts).toHaveLength(1));
    expect(lastPost().action).toBe('?/save');
    expect(lastPost().formData.get('mode')).toBe('create');
    expect(lastPost().formData.get('prefix')).toBe('e2evoc');
    expect(lastPost().formData.get('iri')).toBe('https://schema.org/');
    expect(lastPost().formData.get('label.en')).toBe('E2E vocabulary');
    await expect.element(dialog()).not.toBeInTheDocument();

    const row = rowOf('e2evoc');
    await expect.element(row).toMatchTextContent('E2E vocabulary');
    await row.getByRole('button', { name: 'Edit' }).click();
    await expect.element(dialog().getByRole('heading', { name: 'Update vocabulary' })).toBeVisible();
    await expect.element(dialog().getByLabelText('Prefix', { exact: true })).toHaveValue('e2evoc');
    await expect.element(dialog().getByLabelText('Prefix', { exact: true })).toHaveAttribute('readonly');
    const editLabel = dialog().getByRole('textbox', { name: 'Label English', exact: true });
    await expect.element(editLabel).toHaveValue('E2E vocabulary');
    await editLabel.fill('E2E vocabulary edited');
    await dialog().getByRole('button', { name: 'Save' }).click();
    await vi.waitFor(() => expect(forms.posts).toHaveLength(2));
    expect(lastPost().formData.get('mode')).toBe('edit');
    expect(lastPost().formData.get('prefix')).toBe('e2evoc');
    expect(lastPost().formData.get('label.en')).toBe('E2E vocabulary edited');
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(row).toMatchTextContent('E2E vocabulary edited');

    await row.getByRole('button', { name: 'Delete' }).click();
    await vi.waitFor(() => expect(forms.posts).toHaveLength(3));
    expect(lastPost().action).toBe('?/delete');
    expect(lastPost().formData.get('prefix')).toBe('e2evoc');
  });

  it('marks the row missing a translation, narrows to such rows, matches a label in any language, and drops the mark once translated', async () => {
    let vocabularies: Row[] = [DOCUMENTS, mine({ en: 'Labels English' })];
    const view = await render(VocabulariesPage, { data: data(vocabularies), form: null });
    forms.applied = async (result) => {
      if (result.type !== 'success') return;
      const post = lastPost();
      vocabularies = [DOCUMENTS, mine({ en: String(post.formData.get('label.en')), de: String(post.formData.get('label.de')) })];
      await view.rerender({ data: data(vocabularies), form: { saved: true } });
    };

    const own = rowOf('e2evoc');
    const documents = screen.getByRole('row').filter({ has: screen.getByText('documents', { exact: true }) });
    await expect.element(own).toMatchTextContent('Deutsch missing');
    await expect.element(documents).toMatchTextContent('Documents');
    await expect.element(documents).not.toMatchTextContent('missing');

    // Missing translations only: the fully translated vocabulary goes.
    const filter = screen.getByRole('switch', { name: /Missing translations only/ });
    await filter.click();
    await expect.element(own).toBeVisible();
    await expect.element(documents).not.toBeInTheDocument();
    await filter.click();
    await expect.element(documents).toBeVisible();

    // The search matches the German label in the English interface.
    const search = screen.getByRole('searchbox', { name: 'Search the list' });
    await search.fill('Dokumente');
    await expect.element(documents).toBeVisible();
    await expect.element(own).not.toBeInTheDocument();
    await search.fill('');
    await expect.element(own).toBeVisible();

    // The label field, one language at a time.
    await own.getByRole('button', { name: 'Edit' }).click();
    const english = dialog().getByRole('textbox', { name: 'Label English', exact: true });
    const german = dialog().getByRole('textbox', { name: 'Label Deutsch', exact: true });
    await expect.element(english).toHaveValue('Labels English');
    await expect.element(dialog().getByText('1/2 translated')).toBeVisible();
    const language = dialog().getByRole('combobox', { name: 'Label: Language' });
    await language.click();
    await expect.element(screen.getByRole('option', { name: /Deutsch.*missing/ })).toBeVisible();
    await screen.getByRole('option', { name: /Deutsch/ }).click();
    await expect.element(german).toBeVisible();
    await dialog().getByRole('button', { name: 'Copy from English' }).click();
    await expect.element(german).toHaveValue('Labels English');
    await german.fill('Labels Deutsch');
    await pick(language, /English/);
    await expect.element(english).toHaveValue('Labels English');
    await pick(language, /Deutsch/);
    await expect.element(german).toHaveValue('Labels Deutsch');
    await expect.element(dialog().getByText('1/2 translated')).not.toBeInTheDocument();

    await dialog().getByRole('button', { name: 'Save' }).click();
    await vi.waitFor(() => expect(forms.posts).toHaveLength(1));
    expect(lastPost().formData.get('prefix')).toBe('e2evoc');
    expect(lastPost().formData.get('label.en')).toBe('Labels English');
    expect(lastPost().formData.get('label.de')).toBe('Labels Deutsch');
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(own).not.toMatchTextContent('missing');
  });
});

describe('the relationship types catalog', () => {
  type Row = RelationshipsData['relationshipTypes'][number];
  type Properties = RelationshipsData['typeProperties'];
  const AUTHOR = { name: 'documents:author', vocabulary: 'documents', label: { en: 'Author', de: 'Autor' }, datatype: 'text', description: {} };
  const STATUS = { name: 'core:status', vocabulary: 'core', label: { en: 'Status', de: 'Status' }, datatype: 'text', description: {} };
  const data = (relationshipTypes: Row[], typeProperties: Properties = {}) =>
    ({ relationshipTypes, propertyDefinitions: [STATUS, AUTHOR], typeProperties, vocabularies: [OWN, CORE, DOCUMENTS] }) as unknown as RelationshipsData;
  const type = (label: string): Row => ({ slug: 'e2e-rel-x', vocabulary: '', label: { en: label }, description: {}, inverse_label: null });

  it('posts its vocabulary, slug and label, locks both when editing, and its properties dialog commits a searched definition as a chip on Enter and posts it', async () => {
    let types: Row[] = [];
    let properties: Properties = {};
    const view = await render(RelationshipsPage, { data: data(types), form: null });
    forms.applied = async (result) => {
      if (result.type !== 'success') return;
      const post = lastPost();
      if (post.action === '?/save') types = [type(String(post.formData.get('label.en')))];
      if (post.action === '?/setProperties') {
        const names = post.formData.getAll('propertyNames').map(String);
        properties = { 'e2e-rel-x': [AUTHOR, STATUS].filter((d) => names.includes(d.name)).map(({ name, label, datatype }) => ({ name, label, datatype })) };
      }
      await view.rerender({ data: data(types, properties), form: { saved: true } });
    };

    await screen.getByRole('button', { name: 'Add relationship type' }).click();
    await expect.element(dialog()).toBeVisible();
    await dialog().getByLabelText('Slug', { exact: true }).fill('e2e-rel-x');
    await dialog().getByRole('textbox', { name: 'Label English', exact: true }).fill('E2E relates to');
    await dialog().getByRole('button', { name: 'Save' }).click();
    await vi.waitFor(() => expect(forms.posts).toHaveLength(1));
    expect(lastPost().action).toBe('?/save');
    expect(lastPost().formData.get('vocabulary')).toBe('');
    expect(lastPost().formData.get('name')).toBe('e2e-rel-x');
    expect(lastPost().formData.get('label.en')).toBe('E2E relates to');
    await expect.element(dialog()).not.toBeInTheDocument();

    const row = rowOf('e2e-rel-x');
    await expect.element(row).toMatchTextContent('E2E relates to');

    // Editing keeps the slug locked (it is the key) but changes the label.
    await row.getByRole('button', { name: 'Edit' }).click();
    await expect.element(dialog().getByRole('heading', { name: 'Update relationship type' })).toBeVisible();
    await expect.element(dialog().getByLabelText('Slug', { exact: true })).toHaveAttribute('readonly');
    await expect.element(dialog().getByRole('combobox', { name: 'Vocabulary' })).toBeDisabled();
    const label = dialog().getByRole('textbox', { name: 'Label English', exact: true });
    await expect.element(label).toHaveValue('E2E relates to');
    await label.fill('E2E relates to (edited)');
    await dialog().getByRole('button', { name: 'Save' }).click();
    await vi.waitFor(() => expect(forms.posts).toHaveLength(2));
    expect(lastPost().formData.get('name')).toBe('e2e-rel-x');
    expect(lastPost().formData.get('label.en')).toBe('E2E relates to (edited)');
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(row).toMatchTextContent('E2E relates to (edited)');

    // The per-row properties dialog.
    await row.getByRole('button', { name: 'Manage properties' }).click();
    await expect.element(dialog().getByRole('heading', { name: 'Properties for "e2e-rel-x"' })).toBeVisible();
    const search = dialog().getByPlaceholder('Search properties…');
    await search.fill('documents:author');
    await userEvent.keyboard('{Enter}');
    await expect.element(dialog().getByRole('button', { name: /^Remove.*documents:author/ })).toBeVisible();
    await dialog().getByRole('button', { name: 'Save' }).click();
    await vi.waitFor(() => expect(forms.posts).toHaveLength(3));
    expect(lastPost().action).toBe('?/setProperties');
    expect(lastPost().formData.get('slug')).toBe('e2e-rel-x');
    expect(lastPost().formData.getAll('propertyNames')).toEqual(['documents:author']);
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(row).toMatchTextContent('Author');

    await row.getByRole('button', { name: 'Delete' }).click();
    await vi.waitFor(() => expect(forms.posts).toHaveLength(4));
    expect(lastPost().action).toBe('?/delete');
    expect(lastPost().formData.get('slug')).toBe('e2e-rel-x');
  });
});
