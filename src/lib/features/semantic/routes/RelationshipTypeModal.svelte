<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<script lang="ts">
  // The vocabulary and the slug are the key, read-only when editing; a
  // read-only input still submits, and the action joins the two. An edge's
  // properties are a separate action (?/setProperties). Its parent is another
  // type, never one below it; its inverse name a name of its vocabulary, typed
  // without the prefix; domain and range classes, each a suggestion unless
  // declared an inference. Select reads an empty value as unset, so "none" is
  // a key no name or id can be.
  import { untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { Dialog, Button, Input, Select, Alert, FormField, Checkbox } from '#lib/design-system/index.ts';
  import LocalizedField from '../components/LocalizedField.svelte';
  import * as m from '#lib/paraglide/messages.js';
  import { localize, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
  import { siteDefaultLocale } from '#lib/platform/i18n/siteLocales.ts';
  import { OWN_VOCABULARY, localNameOf, prefixFromKey, vocabularyKey } from '../vocabulary';
  import { MEMBERSHIP_VOCABULARY } from '../membership';
  import { labelWithKey } from '../localizeSchema';
  import { termSubtree } from '../termTree';
  import type { NodeClassOption } from '../nodeClass';

  type Row = {
    slug: string;
    vocabulary: string;
    label: LocalizedText;
    description: LocalizedText;
    inverse_label: LocalizedText | null;
    parent_slug: string | null;
    inverse_name: string | null;
    domain_class_id: string | null;
    domain_infers: boolean;
    range_class_id: string | null;
    range_infers: boolean;
  };

  let {
    open,
    onOpenChange,
    mode,
    row,
    vocabularies,
    types,
    classes,
    error,
    onSaved,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    mode: 'create' | 'edit';
    row: Row | null;
    vocabularies: { prefix: string; label: LocalizedText }[];
    types: { slug: string; label: LocalizedText; parent_slug: string | null }[];
    classes: NodeClassOption[];
    error: string | null;
    onSaved: () => void;
  } = $props();

  const formId = 'relationship-type-form';
  // A collection's own vocabulary holds the properties its members' edges carry, no relationship type.
  const vocabularyItems = $derived(
    vocabularies
      .filter((v) => mode === 'edit' || v.prefix !== MEMBERSHIP_VOCABULARY)
      .map((v) => ({ value: vocabularyKey(v.prefix), label: labelWithKey(localize(v.label, v.prefix), v.prefix) }))
  );
  let vocabulary = $state(untrack(() => vocabularyKey(row?.vocabulary ?? OWN_VOCABULARY)));
  let slug = $state(untrack(() => (row ? localNameOf(row.slug) : '')));
  let label = $state<Record<string, string | undefined>>(untrack(() => ({ ...row?.label })));
  let inverseLabel = $state<Record<string, string | undefined>>(untrack(() => ({ ...row?.inverse_label })));
  let description = $state<Record<string, string | undefined>>(untrack(() => ({ ...row?.description })));
  const NONE = '::none';
  let parent = $state(untrack(() => row?.parent_slug ?? NONE));
  let inverseName = $state(untrack(() => (row?.inverse_name ? localNameOf(row.inverse_name) : '')));
  let domain = $state(untrack(() => row?.domain_class_id ?? NONE));
  let domainInfers = $state(untrack(() => row?.domain_infers ?? false));
  let range = $state(untrack(() => row?.range_class_id ?? NONE));
  let rangeInfers = $state(untrack(() => row?.range_infers ?? false));
  let submitted = $state(false);

  const excluded = $derived(row ? termSubtree(types.map((t) => ({ name: t.slug, parent: t.parent_slug })), row.slug) : new Set<string>());
  const parentItems = $derived([
    { value: NONE, label: m.settings_schema_terms_parent_none() },
    ...types.filter((t) => !excluded.has(t.slug)).map((t) => ({ value: t.slug, label: labelWithKey(localize(t.label, t.slug), t.slug) })),
  ]);
  const classItems = $derived([
    { value: NONE, label: m.settings_schema_terms_class_none() },
    ...classes.map((c) => ({ value: c.id, label: `${'– '.repeat(c.depth)}${labelWithKey(c.label, c.slug)}` })),
  ]);

  const title = $derived(mode === 'create' ? m.settings_schema_relationships_add_heading() : m.settings_schema_relationships_update_heading());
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
    <div class="field-grid">
      <FormField label={m.settings_schema_relationships_vocabulary_field()}>
        <Select items={vocabularyItems} bind:value={vocabulary} width="full" disabled={mode === 'edit'} />
        <input type="hidden" name="vocabulary" value={prefixFromKey(vocabulary)} />
      </FormField>
      <FormField label={m.settings_schema_relationships_slug_field()}><Input name="name" bind:value={slug} placeholder={m.settings_schema_relationships_slug_placeholder()} readonly={mode === 'edit'} required autofocus={mode === 'create'} /></FormField>
      <div class="wide"><LocalizedField label={m.settings_schema_relationships_label_field()} name="label" required bind:value={label} placeholder={m.settings_schema_relationships_label_placeholder()} autofocus={mode === 'edit'} /></div>
      <div class="wide"><LocalizedField label={m.settings_schema_relationships_inverse_label_field()} name="inverseLabel" bind:value={inverseLabel} placeholder={m.settings_schema_relationships_inverse_label_placeholder()} /></div>
      <FormField label={m.settings_schema_relationships_inverse_name_field()} optionalLabel={m.form_field_optional()} hint={m.settings_schema_relationships_inverse_name_hint()}>
        <Input name="inverseName" bind:value={inverseName} placeholder={m.settings_schema_relationships_inverse_name_placeholder()} />
      </FormField>
      <FormField label={m.settings_schema_terms_parent_field()} optionalLabel={m.form_field_optional()} hint={m.settings_schema_relationships_parent_hint()}>
        <Select items={parentItems} bind:value={parent} width="full" />
        <input type="hidden" name="parent" value={parent === NONE ? '' : parent} />
      </FormField>
      <div>
        <FormField label={m.settings_schema_terms_domain_field()} optionalLabel={m.form_field_optional()} hint={m.settings_schema_relationships_domain_hint()}>
          <Select items={classItems} bind:value={domain} width="full" />
          <input type="hidden" name="domainClassId" value={domain === NONE ? '' : domain} />
        </FormField>
        <div class="infers"><Checkbox bind:checked={domainInfers} disabled={domain === NONE} name="domainInfers" value="on">{m.settings_schema_terms_domain_infers()}</Checkbox></div>
      </div>
      <div>
        <FormField label={m.settings_schema_terms_range_field()} optionalLabel={m.form_field_optional()} hint={m.settings_schema_relationships_range_hint()}>
          <Select items={classItems} bind:value={range} width="full" />
          <input type="hidden" name="rangeClassId" value={range === NONE ? '' : range} />
        </FormField>
        <div class="infers"><Checkbox bind:checked={rangeInfers} disabled={range === NONE} name="rangeInfers" value="on">{m.settings_schema_relationships_range_infers()}</Checkbox></div>
      </div>
      <div class="wide"><LocalizedField label={m.settings_schema_relationships_description_field()} name="description" multiline bind:value={description} placeholder={m.settings_schema_relationships_description_placeholder()} /></div>
    </div>
    {#if submitted && error}<div class="form-alert"><Alert tone="danger">{error}</Alert></div>{/if}
  </form>

  {#snippet footer()}
    <Button type="button" onclick={() => onOpenChange(false)}>{m.settings_schema_properties_cancel()}</Button>
    <Button type="submit" form={formId} variant="primary" disabled={!canSave}>{m.settings_schema_relationships_save()}</Button>
  {/snippet}
</Dialog>

<style>
  .field-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--ds-space-sm) var(--ds-space-md); }
  .wide { grid-column: 1 / -1; }
  .form-alert { margin-top: var(--ds-space-sm); }
  .infers { margin-top: var(--ds-space-xs); }
</style>
