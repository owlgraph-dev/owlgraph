<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<script lang="ts">
  // A node's fields (docs/architecture/semantic-layer.md, "Shapes"): the
  // properties its shapes name, each a slot over its page-wide value, and the
  // relationship types, each with the nodes it leads to — stated by a link in
  // a page's content or by an agent, never here. With more than one shape
  // contributing, each gets a caption naming its class or kind of body. A
  // required field is marked, and what falls short is listed above the fields:
  // the node is saved all the same.
  import { untrack } from 'svelte';
  import { Alert, Input, Textarea, EmptyState } from '#lib/design-system/index.ts';
  import * as m from '#lib/paraglide/messages.js';
  import type { ClassPropertySlot } from '../classFields';
  import { fieldShortfalls, fieldSources, type NodeField, type NodeFieldSource } from '../shapes';

  let {
    groupLabel = '',
    slots,
    fields = [],
    values = [],
    onSetField,
    heading = true,
    layout = 'grid',
  }: {
    groupLabel?: string;
    /** The property fields that take a value here; one the content states has none. */
    slots: ClassPropertySlot<NodeField>[];
    /** Every field the node is offered, in order. */
    fields?: NodeField[];
    /** The node's values as the editor holds them, for what falls short. */
    values?: { name: string; value: string }[];
    onSetField: (name: string, value: string) => void;
    heading?: boolean;
    layout?: 'grid' | 'stack';
  } = $props();

  // Resynced from `slots` after a commit, not per keystroke. The $effect runs
  // after render, so a slot that appears mid-session has no draft at first: the
  // bindings fall back to its value (Input throws on bind:value={undefined}).
  let drafts = $state<Record<string, string>>(untrack(() => Object.fromEntries(slots.map((s) => [s.name, s.value]))));
  $effect(() => {
    drafts = Object.fromEntries(slots.map((s) => [s.name, s.value]));
  });
  const draftOf = (slot: ClassPropertySlot<NodeField>) => drafts[slot.name] ?? slot.value;

  // A field's description is its hint.
  const uid = $props.id();
  const hintId = (name: string) => `${uid}-hint-${name}`;

  function commit(slot: ClassPropertySlot<NodeField>) {
    const draft = draftOf(slot);
    if (draft.trim() === slot.value) return;
    onSetField(slot.name, draft);
  }

  // A value typed counts at once, before it is committed, in place of the
  // field's page-wide value.
  const shortfalls = $derived.by(() => {
    const typed = slots.filter((s) => draftOf(s) !== s.value).map((s) => ({ name: s.name, value: draftOf(s) }));
    return fieldShortfalls(fields, [...values.filter((v) => !typed.some((t) => t.name === v.name)), ...typed]);
  });

  // One caption-less section when a single shape contributes. Long-form fields
  // get full-width multi-line rows of their own.
  type Section = { caption: string | null; short: ClassPropertySlot<NodeField>[]; long: ClassPropertySlot<NodeField>[]; relationships: NodeField[] };
  const same = (a: NodeFieldSource, b: NodeFieldSource) => a.classId === b.classId && a.label === b.label;
  const sections = $derived.by((): Section[] => {
    const of = (source: NodeFieldSource | null, caption: string | null): Section => {
      const mine = <T extends { from: NodeFieldSource }>(list: T[]) => (source ? list.filter((x) => same(x.from, source)) : list);
      const own = mine(slots);
      return {
        caption,
        short: own.filter((s) => s.datatype !== 'longtext'),
        long: own.filter((s) => s.datatype === 'longtext'),
        relationships: mine(fields.filter((f) => f.kind === 'relationship')),
      };
    };
    const sources = fieldSources(fields);
    if (sources.length <= 1) return [of(null, null)];
    return sources.map((s) => of(s, s.label));
  });
</script>

<section class="props-panel" class:stack={layout === 'stack'}>
  {#if heading}
    <h2>{groupLabel || m.editor_class_fields_heading()}</h2>
  {/if}
  {#if fields.length === 0}
    <EmptyState size="sm">{m.editor_class_fields_empty()}</EmptyState>
  {/if}
  {#if shortfalls.length > 0}
    <div class="shortfalls">
      <Alert tone="warning" title={m.editor_class_fields_shortfalls()}>
        <ul>
          {#each shortfalls as s (s.name)}
            <li>{s.problem === 'missing' ? m.editor_class_fields_missing({ label: s.label }) : m.editor_class_fields_too_many({ label: s.label, count: s.count, max: s.max ?? 0 })}</li>
          {/each}
        </ul>
      </Alert>
    </div>
  {/if}
  {#each sections as section, i (section.caption ?? i)}
    {#if section.caption}
      <h3 class="group-caption">{section.caption}</h3>
    {/if}
    <div class="fields">
      {#each section.short as s (s.name)}
        <div class="field">
          <label>
            <span>{s.label}{#if s.required} <span class="required">{m.editor_class_fields_required()}</span>{/if}</span>
            <Input
              class="class-field-in"
              bind:value={() => draftOf(s), (v) => (drafts[s.name] = v)}
              aria-describedby={s.description ? hintId(s.name) : undefined}
              onblur={() => commit(s)}
              onkeydown={(e: KeyboardEvent) => {
                if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
              }}
            />
          </label>
          {#if s.description}<span class="hint" id={hintId(s.name)}>{s.description}</span>{/if}
        </div>
      {/each}
      {#each section.relationships as f (f.name)}
        <div class="field" role="group" aria-labelledby={`${uid}-rel-${f.name}`}>
          <span class="field-label" id={`${uid}-rel-${f.name}`}>{f.label}{#if f.required} <span class="required">{m.editor_class_fields_required()}</span>{/if}</span>
          {#if f.related.length > 0}
            <ul class="related">
              {#each f.related as r (r.id)}<li><a href={r.url}>{r.title}</a></li>{/each}
            </ul>
          {:else}
            <span class="none">{m.editor_class_fields_related_none()}</span>
          {/if}
          {#if f.description}<span class="hint">{f.description}</span>{/if}
        </div>
      {/each}
    </div>
    {#each section.long as s (s.name)}
      <div class="field long-field">
        <label>
          <span>{s.label}{#if s.required} <span class="required">{m.editor_class_fields_required()}</span>{/if}</span>
          <Textarea
            class="class-field-in"
            bind:value={() => draftOf(s), (v) => (drafts[s.name] = v)}
            aria-describedby={s.description ? hintId(s.name) : undefined}
            rows={layout === 'stack' ? 3 : 5}
            onblur={() => commit(s)}
          />
        </label>
        {#if s.description}<span class="hint" id={hintId(s.name)}>{s.description}</span>{/if}
      </div>
    {/each}
  {/each}
</section>

<style>
  .props-panel { margin: 0 0 1.5rem; }
  .props-panel.stack { margin: 0; }
  h2 { margin: 0 0 0.6rem; font-size: 0.95rem; }
  .group-caption { margin: 0.9rem 0 0.4rem; font-size: 0.78rem; font-weight: 600; color: var(--ds-color-muted); display: flex; gap: 0.5rem; align-items: baseline; }
  .group-caption:first-of-type { margin-top: 0; }
  .stack .group-caption { margin-top: 0.6rem; }
  .shortfalls { margin: 0 0 0.9rem; }
  .shortfalls ul { margin: 0; padding-left: 1.1rem; }
  .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 0.7rem; }
  .stack .fields { grid-template-columns: 1fr; gap: 0.5rem; }
  label { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.8rem; color: var(--ds-color-muted); }
  label :global(.class-field-in) { width: 100%; box-sizing: border-box; }
  .field { display: flex; flex-direction: column; gap: 0.25rem; }
  .field-label { font-size: 0.8rem; color: var(--ds-color-muted); }
  .required { font-size: var(--ds-text-xs); font-weight: 600; color: var(--ds-color-fg); }
  .related { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 0.25rem 0.75rem; font-size: 0.85rem; }
  .none { font-size: 0.85rem; color: var(--ds-color-muted); }
  .hint { font-size: var(--ds-text-xs); color: var(--ds-color-muted); }
  .long-field { margin-top: 0.9rem; }
  .stack .long-field { margin-top: 0.5rem; }
</style>
