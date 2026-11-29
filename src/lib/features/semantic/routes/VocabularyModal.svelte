<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<script lang="ts">
  // The prefix is the identity and never changes: read-only when editing, and
  // the instance's own vocabulary has none. Stays open on a failed save;
  // `submitted` keeps a stale error off a fresh open.
  import { untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { Dialog, Button, Input, Alert, FormField } from '#lib/design-system/index.ts';
  import LocalizedField from '../components/LocalizedField.svelte';
  import * as m from '#lib/paraglide/messages.js';
  import type { LocalizedText } from '#lib/platform/i18n/localizedText.ts';
  import { siteDefaultLocale } from '#lib/platform/i18n/siteLocales.ts';

  type Row = { prefix: string; iri: string | null; namespace: string; label: LocalizedText; description: LocalizedText };

  let {
    open,
    onOpenChange,
    mode,
    row,
    error,
    onSaved,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    mode: 'create' | 'edit';
    row: Row | null;
    error: string | null;
    onSaved: () => void;
  } = $props();

  const formId = 'vocabulary-form';
  const own = untrack(() => mode === 'edit' && row?.prefix === '');
  let prefix = $state(untrack(() => row?.prefix ?? ''));
  let iri = $state(untrack(() => row?.iri ?? ''));
  let label = $state<Record<string, string | undefined>>(untrack(() => ({ ...row?.label })));
  let description = $state<Record<string, string | undefined>>(untrack(() => ({ ...row?.description })));
  let submitted = $state(false);

  // Unset, the IRI it has under the base IRI shows where one would be typed.
  const iriPlaceholder = untrack(() => (row && !row.iri ? row.namespace : m.settings_schema_vocabularies_iri_placeholder()));
  const title = $derived(mode === 'create' ? m.settings_schema_vocabularies_add_heading() : m.settings_schema_vocabularies_update_heading());
  const canSave = $derived((mode === 'edit' || !!prefix.trim()) && !!label[siteDefaultLocale()]?.trim());
</script>

<Dialog {open} {onOpenChange} size="md" {title}>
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
    <input type="hidden" name="mode" value={mode} />
    {#if own}
      <input type="hidden" name="prefix" value="" />
      <FormField label={m.settings_schema_vocabularies_prefix_field()}><Input value={m.settings_schema_vocabularies_own_prefix()} readonly /></FormField>
    {:else}
      <FormField label={m.settings_schema_vocabularies_prefix_field()} hint={m.settings_schema_vocabularies_prefix_hint()}>
        <Input name="prefix" bind:value={prefix} placeholder={m.settings_schema_vocabularies_prefix_placeholder()} readonly={mode === 'edit'} required autofocus={mode === 'create'} />
      </FormField>
    {/if}
    <FormField label={m.settings_schema_vocabularies_iri_field()} optionalLabel={m.form_field_optional()} hint={m.settings_schema_vocabularies_iri_hint()}>
      <Input name="iri" bind:value={iri} placeholder={iriPlaceholder} />
    </FormField>
    <LocalizedField label={m.settings_schema_vocabularies_label_field()} name="label" required bind:value={label} placeholder={m.settings_schema_vocabularies_label_placeholder()} autofocus={mode === 'edit'} />
    <LocalizedField label={m.settings_schema_vocabularies_description_field()} name="description" multiline bind:value={description} placeholder={m.settings_schema_vocabularies_description_placeholder()} />
    {#if submitted && error}<Alert tone="danger">{error}</Alert>{/if}
  </form>

  {#snippet footer()}
    <Button type="button" onclick={() => onOpenChange(false)}>{m.settings_schema_properties_cancel()}</Button>
    <Button type="submit" form={formId} variant="primary" disabled={!canSave}>{m.settings_schema_vocabularies_save()}</Button>
  {/snippet}
</Dialog>

<style>
  form { display: flex; flex-direction: column; gap: var(--ds-space-sm); }
</style>
