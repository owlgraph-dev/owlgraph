<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<script lang="ts">
  // A class's parent is another class or none (docs/architecture/semantic-layer.md).
  // Select has no native `name` and reads an empty value as unset, so the
  // optional fields vocabulary's and parent's "none" is a sentinel the hidden
  // input maps back to '', and the instance's own vocabulary has a key of its
  // own (vocabulary.ts). A class's vocabulary is fixed once it is made; its
  // key may change.
  import { untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { Dialog, Button, Input, Select, Alert, FormField } from '#lib/design-system/index.ts';
  import LocalizedField from '../components/LocalizedField.svelte';
  import { PagePicker } from '#lib/features/search/picker.ts';
  import * as m from '#lib/paraglide/messages.js';
  import { localize, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
  import { siteDefaultLocale } from '#lib/platform/i18n/siteLocales.ts';
  import { inheritedFieldVocabularies, subtreeOf, type NodeClassTreeRow } from '../nodeClassTree';
  import { labelWithKey } from '../localizeSchema';
  import { MEMBERSHIP_VOCABULARY } from '../membership';
  import { OWN_VOCABULARY, localNameOf, vocabularyKey } from '../vocabulary';

  type ClassRow = NodeClassTreeRow & {
    slug: string;
    vocabulary: string;
    label: LocalizedText;
    description: LocalizedText;
    depth: number;
    overview_node_id: string | null;
    overview_title: string | null;
  };

  let {
    open,
    onOpenChange,
    mode,
    row,
    classes,
    vocabularies,
    error,
    onSaved,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    mode: 'create' | 'edit';
    row: ClassRow | null;
    classes: ClassRow[];
    vocabularies: { prefix: string; label: LocalizedText }[];
    error: string | null;
    onSaved: () => void;
  } = $props();

  const formId = 'node-class-form';
  // No prefix has a colon, so neither key can be one.
  const NONE = '::none';

  let vocabulary = $state(untrack(() => vocabularyKey(row?.vocabulary ?? OWN_VOCABULARY)));
  let slug = $state(untrack(() => (row ? localNameOf(row.slug) : '')));
  let label = $state<Record<string, string | undefined>>(untrack(() => ({ ...row?.label })));
  let description = $state<Record<string, string | undefined>>(untrack(() => ({ ...row?.description })));
  let parent = $state(untrack(() => row?.parent_id ?? NONE));
  let fields = $state(untrack(() => (row?.fields_vocabulary == null ? NONE : vocabularyKey(row.fields_vocabulary))));
  let overviewId = $state(untrack(() => row?.overview_node_id ?? ''));
  let overviewTitle = $state(untrack(() => row?.overview_title ?? ''));
  // Opens only on demand: listing pages even for an empty query, it would make
  // the modal taller than a viewport.
  let pickingOverview = $state(false);
  let submitted = $state(false);

  const excluded = $derived(row ? subtreeOf(classes, row.id) : new Set<string>());
  const parentItems = $derived([
    { value: NONE, label: m.settings_schema_classes_parent_none() },
    ...classes
      .filter((c) => !excluded.has(c.id))
      .map((c) => ({ value: c.id, label: `${'– '.repeat(c.depth)}${labelWithKey(localize(c.label, c.slug), c.slug)}` })),
  ]);
  const vocabularyLabel = (prefix: string) => labelWithKey(localize(vocabularies.find((v) => v.prefix === prefix)?.label, prefix), prefix);
  // A collection's own vocabulary holds its members' edge properties, no class.
  const vocabularyItems = $derived(
    vocabularies.filter((v) => mode === 'edit' || v.prefix !== MEMBERSHIP_VOCABULARY).map((v) => ({ value: vocabularyKey(v.prefix), label: vocabularyLabel(v.prefix) }))
  );
  const fieldsItems = $derived([
    { value: NONE, label: m.settings_schema_classes_fields_vocabulary_none() },
    ...vocabularies.map((v) => ({ value: vocabularyKey(v.prefix), label: vocabularyLabel(v.prefix) })),
  ]);
  const fieldsLabel = (prefix: string) => localize(vocabularies.find((v) => v.prefix === prefix)?.label, prefix);
  const formInherited = $derived(inheritedFieldVocabularies(classes, parent === NONE ? null : parent));
  const parentHint = $derived(
    formInherited.length > 0
      ? `${m.settings_schema_classes_parent_hint()} ${m.settings_schema_classes_inherited_hint({ vocabularies: formInherited.map((v) => fieldsLabel(v)).join(', ') })}`
      : m.settings_schema_classes_parent_hint()
  );

  const title = $derived(mode === 'create' ? m.settings_schema_classes_add_heading() : m.settings_schema_classes_update_heading());
  const canSave = $derived(!!slug.trim() && !!label[siteDefaultLocale()]?.trim());
</script>

<Dialog {open} {onOpenChange} size="lg" {title}>
  <form
    id={formId}
    method="POST"
    action="?/save"
    use:enhance={() => {
      submitted = true;
      return async ({ result, update }) => {
        await update({ reset: false });
        if (result.type === 'success') onSaved();
      };
    }}
  >
    <input type="hidden" name="id" value={row?.id ?? ''} />
    <input type="hidden" name="parentId" value={parent === NONE ? '' : parent} />
    <input type="hidden" name="vocabulary" value={vocabulary === vocabularyKey(OWN_VOCABULARY) ? '' : vocabulary} />
    <input type="hidden" name="fieldsVocabulary" value={fields === NONE ? '' : fields} />
    <input type="hidden" name="overviewNodeId" value={overviewId} />
    <div class="field-grid">
      <FormField label={m.settings_schema_classes_vocabulary_field()}>
        <Select items={vocabularyItems} bind:value={vocabulary} width="full" disabled={mode === 'edit'} />
      </FormField>
      <FormField label={m.settings_schema_classes_slug_field()}><Input name="slug" bind:value={slug} placeholder={m.settings_schema_classes_slug_placeholder()} required autofocus /></FormField>
      <div class="wide"><LocalizedField label={m.settings_schema_classes_label_field()} name="label" required bind:value={label} placeholder={m.settings_schema_classes_label_placeholder()} /></div>
      <div class="wide">
        <FormField label={m.settings_schema_classes_parent_field()} hint={parentHint}>
          <Select items={parentItems} bind:value={parent} width="full" />
        </FormField>
      </div>
      <div class="wide">
        <FormField label={m.settings_schema_classes_fields_vocabulary_field()} optionalLabel={m.form_field_optional()} hint={m.settings_schema_classes_fields_vocabulary_hint()}>
          <Select items={fieldsItems} bind:value={fields} width="full" />
        </FormField>
      </div>
      <div class="wide"><LocalizedField label={m.settings_schema_classes_description_field()} name="description" multiline bind:value={description} placeholder={m.settings_schema_classes_description_placeholder()} /></div>
      <div class="wide">
      <FormField label={m.settings_schema_classes_overview_field()} optionalLabel={m.form_field_optional()} hint={m.settings_schema_classes_overview_hint()} group>
        <p class="overview-current">
          {#if overviewId}
            <strong>{overviewTitle}</strong>
            <Button type="button" variant="ghost" size="sm" onclick={() => { overviewId = ''; overviewTitle = ''; }}>{m.settings_schema_classes_overview_clear()}</Button>
          {:else if pickingOverview}
            <Button type="button" variant="ghost" size="sm" onclick={() => (pickingOverview = false)}>{m.settings_schema_properties_cancel()}</Button>
          {:else}
            <span class="muted">{m.settings_schema_classes_overview_none()}</span>
            <Button type="button" variant="ghost" size="sm" onclick={() => (pickingOverview = true)}>{m.settings_schema_classes_overview_pick()}</Button>
          {/if}
        </p>
        {#if pickingOverview && !overviewId}
          <div class="overview-picker">
            <PagePicker onselect={(p) => { overviewId = p.id; overviewTitle = p.title; pickingOverview = false; }} />
          </div>
        {/if}
      </FormField>
      </div>
    </div>
    {#if submitted && error}<div class="form-alert"><Alert tone="danger">{error}</Alert></div>{/if}
  </form>

  {#snippet footer()}
    <Button type="button" onclick={() => onOpenChange(false)}>{m.settings_schema_properties_cancel()}</Button>
    <Button type="submit" form={formId} variant="primary" disabled={!canSave}>{m.settings_schema_classes_save()}</Button>
  {/snippet}
</Dialog>

<style>
  .field-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--ds-space-sm) var(--ds-space-md); }
  .wide { grid-column: 1 / -1; }
  .overview-current { margin: 0; display: flex; align-items: center; gap: var(--ds-space-sm); font-size: var(--ds-text-md); color: var(--ds-color-fg); }
  .muted { color: var(--ds-color-muted); }
  .overview-picker { max-height: 12rem; overflow-y: auto; }
  .form-alert { margin-top: var(--ds-space-sm); }
</style>
