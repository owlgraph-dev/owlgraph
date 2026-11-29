<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<script lang="ts">
  // The class hierarchy (docs/architecture/semantic-layer.md), depth-first from the server
  // and indented by depth, so no parent column. Every class is the admin's own.
  // A class's nodes get the fields of its shape and of every shape up its
  // chain; the kinds of body have shapes of their own, below.
  import { enhance } from '$app/forms';
  import { Button, Table, TableRow, TableCell, type TableColumn, EmptyState } from '#lib/design-system/index.ts';
  import Icon from '#lib/design-system/Icon.svelte';
  import SettingsPageHead from '#lib/shell/SettingsPageHead.svelte';
  import CatalogFilterBar from '#lib/features/semantic/routes/CatalogFilterBar.svelte';
  import CatalogLabel from '#lib/features/semantic/routes/CatalogLabel.svelte';
  import { rowMatches, rowMissingLocales } from '#lib/features/semantic/routes/catalogFilter.ts';
  import { localize } from '#lib/platform/i18n/localizedText.ts';
  import NodeClassModal from '#lib/features/semantic/routes/NodeClassModal.svelte';
  import ShapeFieldsDialog from '#lib/features/semantic/routes/ShapeFieldsDialog.svelte';
  import { ancestorsOf } from '#lib/features/semantic/index.ts';
  import { BODY_KINDS, bodyLabel, type BodyKind } from '#lib/features/nodes/index.ts';
  import * as m from '#lib/paraglide/messages.js';
  let { data, form } = $props();

  type Row = (typeof data.classes)[number];
  type ModalState = { mode: 'create' } | { mode: 'edit'; row: Row };
  let modal = $state<ModalState | null>(null);
  type ShapeState = { title: string; target: { classId: string } | { body: BodyKind } };
  let shape = $state<ShapeState | null>(null);

  const fieldsOf = (target: { classId: string } | { body: BodyKind }) =>
    'classId' in target ? (data.shapes.classes[target.classId] ?? []) : data.shapes.bodies[target.body];
  const fieldNames = (fields: { term: string; label: Record<string, string | undefined> }[]) => fields.map((f) => localize(f.label, f.term)).join(', ');
  /** The fields a class's nodes get from above it, each once and none of its own. */
  function inheritedCount(row: Row): number {
    const own = new Set(fieldsOf({ classId: row.id }).map((f) => f.term));
    const above = new Set(ancestorsOf(data.classes, row.parent_id).flatMap((a) => fieldsOf({ classId: a.id }).map((f) => f.term)));
    return [...above].filter((t) => !own.has(t)).length;
  }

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
    { label: m.settings_schema_properties_col_actions(), width: '10rem', align: 'end', hideLabel: true },
  ]);
  const bodyColumns = $derived<TableColumn[]>([
    { label: m.settings_schema_bodies_col_kind(), width: '13rem' },
    { label: m.settings_schema_classes_col_fields() },
    { label: m.settings_schema_properties_col_actions(), width: '10rem', align: 'end', hideLabel: true },
  ]);
</script>

<SettingsPageHead title={m.settings_schema_classes_title()} intro={m.settings_schema_classes_intro()} error={form?.error?.message ?? null}>
  <Button variant="primary" onclick={() => (modal = { mode: 'create' })}>{m.settings_schema_classes_add()}</Button>
</SettingsPageHead>

{#snippet fieldsCell(fields: { term: string; label: Record<string, string | undefined> }[], inherited: number)}
  <TableCell truncate title={fieldNames(fields) || undefined}>
    {#if fields.length > 0}{fieldNames(fields)}{:else}<span class="none">{m.settings_schema_classes_fields_none()}</span>{/if}
    {#if inherited > 0}<span class="inherited">{m.settings_schema_classes_fields_inherited_count({ count: inherited })}</span>{/if}
  </TableCell>
{/snippet}

{#if data.classes.length > 0}
  <CatalogFilterBar bind:query bind:missingOnly {missingCount} />
  {#if visible.length > 0}
  <Table {columns} minWidth="62rem" ariaLabel={m.settings_schema_classes_title()}>
    {#each visible as { row, missing } (row.id)}
      {@const label = localize(row.label, row.slug)}
      <TableRow data-id={row.id}>
        <!-- A class at the top sits flush left; each further level steps in. -->
        <TableCell mono indent={row.depth}>{row.slug}</TableCell>
        <TableCell><CatalogLabel {label} title={localize(row.description, '') || undefined} {missing} /></TableCell>
        {@render fieldsCell(fieldsOf({ classId: row.id }), inheritedCount(row))}
        <TableCell truncate title={row.overview_title ?? undefined}>{#if row.overview_path}<a href={row.overview_path}>{row.overview_title}</a>{/if}</TableCell>
        <TableCell align="end"><span class="count">{row.node_count}</span></TableCell>
        <TableCell actions>
          <Button type="button" variant="ghost" size="sm" onclick={() => (shape = { title: m.settings_schema_shape_title({ name: label }), target: { classId: row.id } })}>{m.settings_schema_classes_fields_action()}</Button>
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

<section class="bodies" aria-labelledby="kinds-of-body">
  <h2 id="kinds-of-body">{m.settings_schema_bodies_title()}</h2>
  <p class="intro">{m.settings_schema_bodies_intro()}</p>
  <Table columns={bodyColumns} minWidth="36rem" ariaLabel={m.settings_schema_bodies_title()}>
    {#each BODY_KINDS as body (body)}
      <TableRow data-body={body}>
        <TableCell>{bodyLabel(body)}</TableCell>
        {@render fieldsCell(fieldsOf({ body }), 0)}
        <TableCell actions>
          <Button type="button" variant="ghost" size="sm" onclick={() => (shape = { title: m.settings_schema_shape_title({ name: bodyLabel(body) }), target: { body } })}>{m.settings_schema_classes_fields_action()}</Button>
        </TableCell>
      </TableRow>
    {/each}
  </Table>
</section>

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

{#if shape}
  <ShapeFieldsDialog
    open={true}
    onOpenChange={(v) => {
      if (!v) shape = null;
    }}
    title={shape.title}
    target={shape.target}
    fields={fieldsOf(shape.target)}
    terms={data.terms}
    error={form?.error?.message ?? null}
    onSaved={() => (shape = null)}
  />
{/if}

<style>
  .inherited { margin-left: 0.3rem; font-size: var(--ds-text-xs); color: var(--ds-color-muted); white-space: nowrap; }
  .none { color: var(--ds-color-muted); }
  .count { font-variant-numeric: tabular-nums; }
  .bodies { margin-top: var(--ds-space-xl); }
  .bodies h2 { font-size: var(--ds-text-lg); margin: 0 0 var(--ds-space-xs); }
  .intro { color: var(--ds-color-muted); font-size: var(--ds-text-sm); line-height: 1.5; margin: 0 0 var(--ds-space-sm); }
</style>
