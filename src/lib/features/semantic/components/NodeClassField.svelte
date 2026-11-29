<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<script lang="ts">
  // A node's classes, any number of them or none. Every class is offered,
  // whatever the node holds (docs/architecture/semantic-layer.md). Below the
  // picker, read-only, the classes it has by inference and what each follows
  // from: why fields of a class nobody picked are offered.
  import { untrack } from 'svelte';
  import * as m from '#lib/paraglide/messages.js';
  import { FormField, MultiSelect } from '#lib/design-system/index.ts';
  import type { NodeClassOption } from '../nodeClass';

  let {
    nodeClassIds = [],
    nodeClasses = [],
    inferred = [],
    onSetNodeClasses,
  }: {
    // Every class the node states.
    nodeClassIds?: string[];
    // Every class there is, in tree order.
    nodeClasses?: NodeClassOption[];
    // The classes it has by inference, by name, with what each follows from, worded.
    inferred?: { label: string; fromText: string }[];
    onSetNodeClasses?: (ids: string[]) => Promise<{ ok: boolean; error?: string } | undefined>;
  } = $props();

  let current = $state<string[]>(untrack(() => nodeClassIds));
  // The reconcile half of the optimistic update: resync to a fresh value.
  $effect(() => {
    current = nodeClassIds;
  });
  const options = $derived(nodeClasses);
  const chosen = $derived(options.filter((c) => current.includes(c.id)));
  let error = $state<string | null>(null);

  async function choose(ids: string[]) {
    const prev = current;
    current = ids; // optimistic
    error = null;
    const res = await onSetNodeClasses?.(ids);
    if (res && !res.ok) {
      current = prev;
      error = res.error ?? null;
    }
  }
</script>

<div class="class-field">
  <FormField
    label={m.editor_class_field_label()}
    hint={options.length === 0 ? m.editor_class_empty() : chosen.length === 1 ? chosen[0].description || undefined : undefined}
    {error}
    group={options.length === 0}
  >
    {#if options.length > 0}
      <MultiSelect
        items={options.map((c) => ({ value: c.id, label: c.label }))}
        value={chosen.map((c) => c.id)}
        onValueChange={choose}
        placeholder={m.editor_class_field_none()}
        disabled={!onSetNodeClasses}
        invalid={!!error}
        width="full"
      />
    {/if}
  </FormField>
  {#if inferred.length > 0}
    <p class="inferred">
      {m.editor_class_inferred({ classes: inferred.map((c) => m.editor_class_inferred_item({ name: c.label, grounds: c.fromText })).join(', ') })}
    </p>
  {/if}
</div>

<style>
  .class-field { margin: 0 0 0.9rem; }
  .inferred { margin: var(--ds-space-xs) 0 0; font-size: var(--ds-text-xs); color: var(--ds-color-muted); }
</style>
