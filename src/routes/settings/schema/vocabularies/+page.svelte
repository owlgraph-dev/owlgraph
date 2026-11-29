<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<script lang="ts">
  // Labels are LocalizedText (docs/architecture/languages.md): shown resolved, searched in every
  // language, with the missing-translation indicator the filter narrows to. The
  // instance's own vocabulary comes first and is never deleted.
  import { enhance } from '$app/forms';
  import { Button, Table, TableRow, TableCell, type TableColumn, EmptyState } from '#lib/design-system/index.ts';
  import Icon from '#lib/design-system/Icon.svelte';
  import SettingsPageHead from '#lib/shell/SettingsPageHead.svelte';
  import CatalogFilterBar from '#lib/features/semantic/routes/CatalogFilterBar.svelte';
  import CatalogLabel from '#lib/features/semantic/routes/CatalogLabel.svelte';
  import { rowMatches, rowMissingLocales } from '#lib/features/semantic/routes/catalogFilter.ts';
  import { localize } from '#lib/platform/i18n/localizedText.ts';
  import VocabularyModal from '#lib/features/semantic/routes/VocabularyModal.svelte';
  import * as m from '#lib/paraglide/messages.js';
  let { data, form } = $props();

  type Row = (typeof data.vocabularies)[number];
  type ModalState = { mode: 'create' } | { mode: 'edit'; row: Row };
  let modal = $state<ModalState | null>(null);

  let query = $state('');
  let missingOnly = $state(false);
  const rows = $derived(
    data.vocabularies.map((row) => {
      const texts = [{ text: row.label }, { text: row.description, optional: true }];
      return { row, missing: rowMissingLocales(texts), matches: rowMatches(query, [row.prefix, row.namespace], texts) };
    })
  );
  const missingCount = $derived(rows.filter((r) => r.missing.length > 0).length);
  const visible = $derived(rows.filter((r) => r.matches && (!missingOnly || r.missing.length > 0)));

  const columns = $derived<TableColumn[]>([
    { label: m.settings_schema_vocabularies_col_prefix(), width: '9rem' },
    { label: m.settings_schema_vocabularies_col_label(), width: '13rem' },
    { label: m.settings_schema_vocabularies_col_iri(), width: '18rem' },
    { label: m.settings_schema_vocabularies_col_terms(), width: '5rem', align: 'end' },
    { label: m.settings_schema_vocabularies_col_description() },
    { label: m.settings_schema_properties_col_actions(), width: '6rem', align: 'end', hideLabel: true },
  ]);

  const deleteTitle = (row: Row) =>
    row.prefix === ''
      ? m.settings_schema_vocabularies_delete_own_title()
      : row.term_count > 0
        ? m.settings_schema_vocabularies_delete_in_use_title()
        : m.settings_schema_vocabularies_delete();
</script>

<SettingsPageHead title={m.settings_schema_vocabularies_title()} intro={m.settings_schema_vocabularies_intro()} error={form?.error?.message ?? null}>
  <Button variant="primary" onclick={() => (modal = { mode: 'create' })}>{m.settings_schema_vocabularies_add()}</Button>
</SettingsPageHead>

{#if data.vocabularies.length > 0}
  <CatalogFilterBar bind:query bind:missingOnly {missingCount} />
  {#if visible.length > 0}
    <Table {columns} minWidth="62rem" ariaLabel={m.settings_schema_vocabularies_title()}>
      {#each visible as { row, missing } (row.prefix)}
        {@const description = localize(row.description, '')}
        <TableRow>
          {#if row.prefix}
            <TableCell mono>{row.prefix}</TableCell>
          {:else}
            <TableCell muted>{m.settings_schema_vocabularies_own_prefix()}</TableCell>
          {/if}
          <TableCell><CatalogLabel label={localize(row.label, row.prefix)} {missing} /></TableCell>
          <TableCell mono muted={!row.iri} truncate title={row.iri ? row.namespace : `${row.namespace} — ${m.settings_schema_vocabularies_iri_default_title()}`}>{row.namespace}</TableCell>
          <TableCell align="end"><span class="count">{row.term_count}</span></TableCell>
          <TableCell muted truncate title={description}>{description}</TableCell>
          <TableCell actions>
            <Button type="button" variant="ghost" size="sm" icon title={m.settings_schema_vocabularies_edit()} aria-label={m.settings_schema_vocabularies_edit()} onclick={() => (modal = { mode: 'edit', row })}><Icon name="pencil" size={14} /></Button>
            <form method="POST" action="?/delete" use:enhance>
              <input type="hidden" name="prefix" value={row.prefix} />
              <Button type="submit" variant="ghost-danger" size="sm" icon disabled={row.prefix === '' || row.term_count > 0} title={deleteTitle(row)} aria-label={m.settings_schema_vocabularies_delete()}><Icon name="trash" size={14} /></Button>
            </form>
          </TableCell>
        </TableRow>
      {/each}
    </Table>
  {:else}
    <EmptyState>{m.settings_catalog_filter_no_results()}</EmptyState>
  {/if}
{:else}
  <EmptyState>{m.settings_schema_vocabularies_empty()}</EmptyState>
{/if}

{#if modal}
  <VocabularyModal
    open={true}
    onOpenChange={(v) => {
      if (!v) modal = null;
    }}
    mode={modal.mode}
    row={modal.mode === 'edit' ? modal.row : null}
    error={form?.error?.message ?? null}
    onSaved={() => (modal = null)}
  />
{/if}

<style>
  .count { font-variant-numeric: tabular-nums; }
</style>
