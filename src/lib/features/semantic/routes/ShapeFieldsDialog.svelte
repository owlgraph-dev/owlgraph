<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<script lang="ts">
  // A shape's fields (docs/architecture/semantic-layer.md, "Shapes"): moved by
  // their handle, each required or not with how many values it may have, added
  // by searching the defined properties and relationship types. The whole list
  // is saved at once, as JSON (?/setShape). Stays open on a failed save;
  // `submitted` keeps a stale error off a fresh open.
  import { tick, untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { Dialog, Button, Alert, Badge, Checkbox, Combobox, EmptyState, NumberField, SortableList } from '#lib/design-system/index.ts';
  import Icon from '#lib/design-system/Icon.svelte';
  import * as m from '#lib/paraglide/messages.js';
  import { localize, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
  import { labelWithKey } from '../localizeSchema';
  import type { FieldKind } from '../shapes';

  type Field = { term: string; kind: FieldKind; label: LocalizedText; required: boolean; maxCount: number | null };
  type Term = { name: string; kind: FieldKind; label: LocalizedText };

  let {
    open,
    onOpenChange,
    title,
    target,
    fields,
    terms,
    error,
    onSaved,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    target: { classId: string } | { body: string };
    fields: Field[];
    terms: Term[];
    error: string | null;
    onSaved: () => void;
  } = $props();

  const formId = 'shape-fields-form';
  let list = $state<Field[]>(untrack(() => fields.map((f) => ({ ...f }))));
  let draft = $state('');
  let submitted = $state(false);
  let listEl = $state<HTMLElement | null>(null);

  const nameOf = (f: { term?: string; name?: string; label: LocalizedText }) => {
    const key = f.term ?? f.name ?? '';
    return labelWithKey(localize(f.label, key), key);
  };
  const options = $derived(terms.filter((t) => !list.some((f) => f.term === t.name)).map((t) => t.name));

  // Combobox commits any typed text; only a defined term is taken.
  function add(value: string | null) {
    const name = (value ?? '').trim();
    draft = '';
    const term = terms.find((t) => t.name === name);
    if (!term || list.some((f) => f.term === name)) return;
    list = [...list, { term: term.name, kind: term.kind, label: term.label, required: false, maxCount: null }];
  }
  function move(from: number, to: number) {
    const next = [...list];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    list = next;
  }
  // The focus goes to the field that took the removed one's place, or the
  // list: left where it was, it would fall to the search, which opens.
  async function remove(term: string) {
    const index = list.findIndex((f) => f.term === term);
    list = list.filter((f) => f.term !== term);
    await tick();
    const buttons = listEl?.querySelectorAll<HTMLButtonElement>('button[data-remove]') ?? [];
    (buttons[Math.min(index, buttons.length - 1)] ?? listEl)?.focus();
  }
  const posted = $derived(JSON.stringify(list.map((f) => ({ term: f.term, required: f.required, maxCount: f.maxCount }))));
</script>

<Dialog {open} {onOpenChange} size="lg" {title}>
  <p class="intro">{m.settings_schema_shape_intro()}</p>
  <form
    id={formId}
    method="POST"
    action="?/setShape"
    use:enhance={() => {
      submitted = true;
      return async ({ result, update }) => {
        await update({ reset: false });
        if (result.type === 'success') onSaved();
      };
    }}
  >
    {#if 'classId' in target}
      <input type="hidden" name="classId" value={target.classId} />
    {:else}
      <input type="hidden" name="body" value={target.body} />
    {/if}
    <input type="hidden" name="fields" value={posted} />
    <div class="list" bind:this={listEl} tabindex="-1">
    {#if list.length === 0}
      <EmptyState size="sm">{m.settings_schema_shape_empty()}</EmptyState>
    {:else}
      <SortableList
        items={list}
        key={(f) => f.term}
        onMove={move}
        handleLabel={(f) => m.settings_schema_shape_move({ name: nameOf(f) })}
        instructions={m.settings_schema_shape_move_instructions()}
        announce={(f, position, count) => m.settings_schema_shape_moved({ name: nameOf(f), position, count })}
        ariaLabel={title}
      >
        {#snippet item(field, { handle })}
          <div class="row">
            {@render handle()}
            <span class="name">{nameOf(field)}</span>
            <Badge tone={field.kind === 'property' ? 'info' : 'accent'}>
              {field.kind === 'property' ? m.settings_schema_shape_kind_property() : m.settings_schema_shape_kind_relationship()}
            </Badge>
            <Checkbox size="sm" bind:checked={field.required}>{m.settings_schema_shape_required()}</Checkbox>
            <span class="max">
              <span class="max-label">{m.settings_schema_shape_max()}</span>
              <NumberField size="sm" min={1} bind:value={field.maxCount} placeholder={m.settings_schema_shape_max_any()} ariaLabel={`${m.settings_schema_shape_max()}: ${nameOf(field)}`} />
            </span>
            <Button type="button" variant="ghost-danger" size="sm" icon data-remove title={m.settings_schema_shape_remove({ name: nameOf(field) })} aria-label={m.settings_schema_shape_remove({ name: nameOf(field) })} onclick={() => remove(field.term)}>
              <Icon name="x" size={14} />
            </Button>
          </div>
        {/snippet}
      </SortableList>
    {/if}
    </div>
    <div class="add">
      <Combobox class="add-field" value={draft} {options} onValueChange={add} placeholder={m.settings_schema_shape_add_placeholder()} />
    </div>
    {#if submitted && error}<div class="form-alert"><Alert tone="danger">{error}</Alert></div>{/if}
  </form>

  {#snippet footer()}
    <Button type="button" onclick={() => onOpenChange(false)}>{m.settings_schema_properties_cancel()}</Button>
    <Button type="submit" form={formId} variant="primary">{m.settings_schema_classes_save()}</Button>
  {/snippet}
</Dialog>

<style>
  .intro { color: var(--ds-color-muted); font-size: var(--ds-text-sm); line-height: 1.5; margin: 0 0 var(--ds-space-sm); }
  .row { display: flex; align-items: center; gap: var(--ds-space-sm); flex-wrap: wrap; padding: 0.25rem 0; }
  .name { flex: 1 1 10rem; min-width: 0; overflow-wrap: anywhere; }
  .max { display: inline-flex; align-items: center; gap: 0.35rem; }
  .max-label { font-size: var(--ds-text-sm); color: var(--ds-color-muted); }
  .list:focus { outline: none; }
  .add { margin-top: var(--ds-space-sm); }
  .add :global(.add-field) { --combo-width: 100%; }
  .form-alert { margin-top: var(--ds-space-sm); }
</style>
