<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<script lang="ts">
  // Stays open on a failed save, or the error would land on the page behind the
  // user's back; `submitted` keeps a stale error off a fresh open. A property's
  // vocabulary and name are its identity, fixed once it is made; a collection's
  // own property (membership.ts) keeps its datatype too. Its parent is another
  // property, never one below it; its domain a class, a suggestion unless
  // declared an inference. Select reads an empty value as unset, so "none" is a
  // key no name or id can be.
  import { untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { Dialog, Button, Input, Select, Alert, FormField, Checkbox } from '#lib/design-system/index.ts';
  import LocalizedField from '../components/LocalizedField.svelte';
  import * as m from '#lib/paraglide/messages.js';
  import { localize, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
  import { siteDefaultLocale } from '#lib/platform/i18n/siteLocales.ts';
  import { PROPERTY_DATATYPES } from '../propertyDatatypes';
  import { MEMBERSHIP_VOCABULARY } from '../membership';
  import { DEFAULT_PROPERTY_VOCABULARY, localNameOf, prefixFromKey, vocabularyKey } from '../vocabulary';
  import { labelWithKey } from '../localizeSchema';
  import { termSubtree } from '../termTree';
  import type { NodeClassOption } from '../nodeClass';

  type Row = {
    name: string;
    vocabulary: string;
    label: LocalizedText;
    datatype: string;
    description: LocalizedText;
    parent_name: string | null;
    domain_class_id: string | null;
    domain_infers: boolean;
  };

  let {
    open,
    onOpenChange,
    mode,
    row,
    vocabularies,
    definitions,
    classes,
    error,
    onSaved,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    mode: 'create' | 'edit';
    row: Row | null;
    vocabularies: { prefix: string; label: LocalizedText }[];
    definitions: { name: string; label: LocalizedText; parent_name: string | null }[];
    classes: NodeClassOption[];
    error: string | null;
    onSaved: () => void;
  } = $props();

  const formId = 'property-definition-form';
  const editing = untrack(() => mode === 'edit');
  const locked = untrack(() => editing && row?.vocabulary === MEMBERSHIP_VOCABULARY);
  // A locked property's datatype may be one no form offers (a label's): shown as it is.
  const datatypeItems = untrack(() => [...new Set([...PROPERTY_DATATYPES, ...(locked && row ? [row.datatype] : [])])].map((t) => ({ value: t, label: t })));
  // No property is defined in a collection's own vocabulary: it is offered only to show one of its own.
  const vocabularyItems = $derived(
    vocabularies
      .filter((v) => editing || v.prefix !== MEMBERSHIP_VOCABULARY)
      .map((v) => ({ value: vocabularyKey(v.prefix), label: labelWithKey(localize(v.label, v.prefix), v.prefix) }))
  );

  // The stored name is `prefix:name`, bare in the instance's own vocabulary;
  // the action joins the two.
  let vocabulary = $state(
    untrack(() => vocabularyKey(row?.vocabulary ?? (vocabularies.some((v) => v.prefix === DEFAULT_PROPERTY_VOCABULARY) ? DEFAULT_PROPERTY_VOCABULARY : (vocabularies[0]?.prefix ?? ''))))
  );
  let localName = $state(untrack(() => (row ? localNameOf(row.name) : '')));
  let label = $state<Record<string, string | undefined>>(untrack(() => ({ ...row?.label })));
  let datatype = $state(untrack(() => row?.datatype || 'text'));
  let description = $state<Record<string, string | undefined>>(untrack(() => ({ ...row?.description })));
  const NONE = '::none';
  let parent = $state(untrack(() => row?.parent_name ?? NONE));
  let domain = $state(untrack(() => row?.domain_class_id ?? NONE));
  let domainInfers = $state(untrack(() => row?.domain_infers ?? false));
  let submitted = $state(false);

  const excluded = $derived(row ? termSubtree(definitions.map((d) => ({ name: d.name, parent: d.parent_name })), row.name) : new Set<string>());
  const parentItems = $derived([
    { value: NONE, label: m.settings_schema_terms_parent_none() },
    ...definitions.filter((d) => !excluded.has(d.name)).map((d) => ({ value: d.name, label: labelWithKey(localize(d.label, d.name), d.name) })),
  ]);
  const classItems = $derived([
    { value: NONE, label: m.settings_schema_terms_class_none() },
    ...classes.map((c) => ({ value: c.id, label: `${'– '.repeat(c.depth)}${labelWithKey(c.label, c.slug)}` })),
  ]);

  const title = $derived(mode === 'create' ? m.settings_schema_properties_add_heading() : m.settings_schema_properties_update_heading());
  const canSave = $derived(!!localName.trim() && !!label[siteDefaultLocale()]?.trim());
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
    {#if locked}<div class="locked-note"><Alert tone="info">{m.settings_schema_properties_membership_locked()}</Alert></div>{/if}
    <div class="field-grid">
      <FormField label={m.settings_schema_properties_vocabulary_field()}>
        <Select items={vocabularyItems} bind:value={vocabulary} width="full" disabled={editing} />
        <input type="hidden" name="vocabulary" value={prefixFromKey(vocabulary)} />
      </FormField>
      <FormField label={m.settings_schema_properties_name_field()}><Input name="localName" bind:value={localName} placeholder={m.settings_schema_properties_name_placeholder()} required autofocus={!editing} readonly={editing} /></FormField>
      <FormField label={m.settings_schema_properties_datatype_field()}>
        <Select items={datatypeItems} bind:value={datatype} width="full" disabled={locked} />
        <input type="hidden" name="datatype" value={datatype} />
      </FormField>
      <FormField label={m.settings_schema_terms_parent_field()} optionalLabel={m.form_field_optional()} hint={m.settings_schema_properties_parent_hint()}>
        <Select items={parentItems} bind:value={parent} width="full" />
        <input type="hidden" name="parent" value={parent === NONE ? '' : parent} />
      </FormField>
      <div class="wide"><LocalizedField label={m.settings_schema_properties_label_field()} name="label" required bind:value={label} placeholder={m.settings_schema_properties_label_placeholder()} /></div>
      <div class="wide">
        <FormField label={m.settings_schema_terms_domain_field()} optionalLabel={m.form_field_optional()} hint={m.settings_schema_properties_domain_hint()}>
          <Select items={classItems} bind:value={domain} width="full" />
          <input type="hidden" name="domainClassId" value={domain === NONE ? '' : domain} />
        </FormField>
        <div class="infers">
          <Checkbox bind:checked={domainInfers} disabled={domain === NONE} name="domainInfers" value="on">{m.settings_schema_terms_domain_infers()}</Checkbox>
        </div>
      </div>
      <div class="wide"><LocalizedField label={m.settings_schema_properties_description_field()} name="description" multiline bind:value={description} placeholder={m.settings_schema_properties_description_placeholder()} /></div>
    </div>
    {#if submitted && error}<div class="form-alert"><Alert tone="danger">{error}</Alert></div>{/if}
  </form>

  {#snippet footer()}
    <Button type="button" onclick={() => onOpenChange(false)}>{m.settings_schema_properties_cancel()}</Button>
    <Button type="submit" form={formId} variant="primary" disabled={!canSave}>{m.settings_schema_properties_save()}</Button>
  {/snippet}
</Dialog>

<style>
  .field-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--ds-space-sm) var(--ds-space-md); }
  .wide { grid-column: 1 / -1; }
  .form-alert { margin-top: var(--ds-space-sm); }
  .locked-note { margin-bottom: var(--ds-space-sm); }
  .infers { margin-top: var(--ds-space-xs); }
</style>
