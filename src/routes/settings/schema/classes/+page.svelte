<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<script lang="ts">
  // The class hierarchy (docs/architecture/semantic-layer.md), depth-first from the server
  // and indented by depth, so no parent column. Every class is the admin's own.
  // A class's nodes get the fields of every vocabulary up its chain.
  import { enhance } from '$app/forms';
  import { Button, Table, TableRow, TableCell, type TableColumn, EmptyState } from '#lib/design-system/index.ts';
  import Icon from '#lib/design-system/Icon.svelte';
  import SettingsPageHead from '#lib/shell/SettingsPageHead.svelte';
  import CatalogFilterBar from '#lib/features/semantic/routes/CatalogFilterBar.svelte';
  import CatalogLabel from '#lib/features/semantic/routes/CatalogLabel.svelte';
  import { rowMatches, rowMissingLocales } from '#lib/features/semantic/routes/catalogFilter.ts';
  import { localize } from '#lib/platform/i18n/localizedText.ts';
  import NodeClassModal from '#lib/features/semantic/routes/NodeClassModal.svelte';
  import { inheritedFieldVocabularies } from '#lib/features/semantic/index.ts';
  import * as m from '#lib/paraglide/messages.js';
  let { data, form } = $props();

  type Row = (typeof data.classes)[number];
  type ModalState = { mode: 'create' } | { mode: 'edit'; row: Row };
  let modal = $state<ModalState | null>(null);

  const vocabularyLabel = (prefix: string) => localize(data.vocabularies.find((v) => v.prefix === prefix)?.label, prefix);

  let query = $state('');
  let missingOnly = $state(false);
  const rows = $derived(
    data.classes.map((row) => {
      const texts = [{ text: row.label }, { text: row.description, optional: true }];
      return { row, missing: rowMissingLocales(texts), matches: rowMatches(query, [row.slug], texts) };
    })
  );
  const missingCount = $derived(rows.filter((r) => r.missing.length > 0).length);
  const visible = $derived(rows.filter((r) => r.matches && (!missingOnly || r.missing.length > 0)));

  const columns = $derived<TableColumn[]>([
    { label: m.settings_schema_classes_col_slug(), width: '13rem' },
    { label: m.settings_schema_classes_col_label(), width: '14rem' },
    { label: m.settings_schema_classes_col_fields() },
    { label: m.settings_schema_classes_col_overview(), width: '10rem' },
    { label: m.settings_schema_classes_col_nodes(), width: '4.5rem', align: 'end' },
    { label: m.settings_schema_properties_col_actions(), width: '6rem', align: 'end', hideLabel: true },
  ]);
</script>

<SettingsPageHead title={m.settings_schema_classes_title()} intro={m.settings_schema_classes_intro()} error={form?.error?.message ?? null}>
  <Button variant="primary" onclick={() => (modal = { mode: 'create' })}>{m.settings_schema_classes_add()}</Button>
</SettingsPageHead>

{#if data.classes.length > 0}
  <CatalogFilterBar bind:query bind:missingOnly {missingCount} />
  {#if visible.length > 0}
  <Table {columns} minWidth="58rem" ariaLabel={m.settings_schema_classes_title()}>
    {#each visible as { row, missing } (row.id)}
      {@const inherited = inheritedFieldVocabularies(data.classes, row.parent_id)}
      <TableRow data-id={row.id}>
        <!-- A class at the top sits flush left; each further level steps in. -->
        <TableCell mono indent={row.depth}>{row.slug}</TableCell>
        <TableCell><CatalogLabel label={localize(row.label, row.slug)} title={localize(row.description, '') || undefined} {missing} /></TableCell>
        <TableCell truncate title={[row.fields_vocabulary !== null ? vocabularyLabel(row.fields_vocabulary) : '', ...inherited.map((v) => vocabularyLabel(v))].filter(Boolean).join(', ') || undefined}>
          {#if row.fields_vocabulary !== null}{#if row.fields_vocabulary}<code class="group">{row.fields_vocabulary}</code> {/if}{vocabularyLabel(row.fields_vocabulary) !== row.fields_vocabulary ? vocabularyLabel(row.fields_vocabulary) : ''}{/if}
          {#if inherited.length > 0}
            <span class="inherited">{m.settings_schema_classes_fields_inherited_count({ count: inherited.length })}</span>
          {/if}
        </TableCell>
        <TableCell truncate title={row.overview_title ?? undefined}>{#if row.overview_path}<a href={row.overview_path}>{row.overview_title}</a>{/if}</TableCell>
        <TableCell align="end"><span class="count">{row.node_count}</span></TableCell>
        <TableCell actions>
          <Button type="button" variant="ghost" size="sm" icon title={m.settings_schema_classes_edit()} aria-label={m.settings_schema_classes_edit()} onclick={() => (modal = { mode: 'edit', row })}><Icon name="pencil" size={14} /></Button>
          <form method="POST" action="?/delete" use:enhance>
            <input type="hidden" name="id" value={row.id} />
            <Button type="submit" variant="ghost-danger" size="sm" icon disabled={row.node_count > 0} title={row.node_count > 0 ? m.settings_schema_classes_delete_in_use_title() : m.settings_schema_classes_delete()} aria-label={m.settings_schema_classes_delete()}><Icon name="trash" size={14} /></Button>
          </form>
        </TableCell>
      </TableRow>
    {/each}
  </Table>
  {:else}
    <EmptyState>{m.settings_catalog_filter_no_results()}</EmptyState>
  {/if}
{:else}
  <EmptyState>{m.settings_schema_classes_empty()}</EmptyState>
{/if}

{#if modal}
  <NodeClassModal
    open={true}
    onOpenChange={(v) => {
      if (!v) modal = null;
    }}
    mode={modal.mode}
    row={modal.mode === 'edit' ? modal.row : null}
    classes={data.classes}
    vocabularies={data.vocabularies}
    error={form?.error?.message ?? null}
    onSaved={() => (modal = null)}
  />
{/if}

<style>
  .group {
    font-family: var(--ds-font-mono);
    font-size: var(--ds-text-sm);
    background: color-mix(in srgb, var(--ds-color-border) 45%, transparent);
    border-radius: var(--ds-radius-sm);
    padding: 0.1em 0.4em;
  }
  .inherited { margin-left: 0.3rem; font-size: var(--ds-text-xs); color: var(--ds-color-muted); white-space: nowrap; }
  .count { font-variant-numeric: tabular-nums; }
</style>
