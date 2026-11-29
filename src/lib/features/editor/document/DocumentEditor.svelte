<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<script lang="ts">
  // The page editor's node chrome without EditorCore: a document has no block
  // canvas and takes no edit lock. Its commits are last-write-wins, like the
  // header's and the access panel's on a page.
  import { untrack } from 'svelte';
  import EditorHeader from '../meta/EditorHeader.svelte';
  import { MetaMirror } from '../meta/metaMirror.svelte';
  import { DeleteRequest } from '../meta/deleteRequest.svelte';
  import type { DocumentEditorProps } from '../meta/nodeMeta';
  import { AccessControlPanel } from '#lib/features/nodes/components.ts';
  import { PagePropertiesDialog } from '#lib/features/semantic/components.ts';
  import { ClassFieldsPanel } from '#lib/features/semantic/components.ts';
  import DeleteDocumentModal from './DeleteDocumentModal.svelte';
  import DocumentSourcePanel from './DocumentSourcePanel.svelte';
  import { classPropertySlots, fieldSources } from '#lib/features/semantic/index.ts';
  import type { NodeFields, NodeClassOption } from '#lib/features/semantic/index.ts';
  import { Alert, Button } from '#lib/design-system/index.ts';
  import { getLocale } from '#lib/paraglide/runtime.js';
  import { isSupportedLocale } from '#lib/platform/i18n/siteLocales.ts';
  import { localeNameInUi } from '#lib/platform/i18n/localeNames.ts';
  import * as m from '#lib/paraglide/messages.js';

  let {
    documentId,
    title,
    slug,
    spaceSlug,
    source,
    plugin,
    externalUrl,
    filename,
    mime,
    size,
    tags,
    onSetTags,
    tagSuggestions = [],
    manualProperties,
    onSetManualProperties,
    propSuggestions = [],
    vocabularies = [],
    nodeClassIds = [],
    nodeClasses = [],
    onSetNodeClasses,
    locale,
    onSetLocale,
    localeSuggestion = null,
    onDismissLocaleSuggestion,
    nodeFields = null,
    onRename,
    onReplaceFile,
    onSetLink,
    visibility,
    spaceAccessLevel,
    spaceMembers = [],
    shares = [],
    users = [],
    onSetVisibility,
    onSetShares,
    shareLinks = [],
    onCreateShareLink,
    onRevokeShareLink,
    spaceId,
    spaces = [],
    onSetSpace,
    onDelete,
  }: DocumentEditorProps = $props();

  // A detected language, named in the interface's language ("Englisch").
  const suggestionName = (code: string) => (isSupportedLocale(code) ? localeNameInUi(code) : code);

  let moreOpen = $state(false);
  let accessControlOpen = $state(false);
  let tagsPopoverOpen = $state(false);
  let pagePropertiesDialogOpen = $state(false);

  const deletion = new DeleteRequest(() => onDelete);

  const meta = new MetaMirror(untrack(() => ({ tags, manualProperties })), {
    onSetTags: (t) => onSetTags?.(t) ?? Promise.resolve({ ok: false }),
    onSetManualProperties: (props) => onSetManualProperties?.(props) ?? Promise.resolve({ ok: false }),
  });

  // The fields render in the canvas, so the dialog hides them. A document has
  // no inline properties, so there are never conflicts.
  const offered = $derived(nodeFields?.fields ?? []);
  const classSlots = $derived(classPropertySlots(offered.filter((f) => f.kind === 'property'), meta.manualProperties).slots);

  function setClassField(name: string, value: string) {
    const next = meta.manualProperties.filter((p) => p.name !== name);
    if (value.trim()) next.push({ name, value: value.trim() });
    meta.commitManualProperties(next);
  }
</script>

<div class="doc-editor">
  <div class="doc-header-bar">
    <EditorHeader
      {title}
      {slug}
      {spaceSlug}
      {onRename}
      tags={meta.tags}
      onSetTags={meta.commitTags}
      {tagSuggestions}
      bind:accessControlOpen
      bind:moreOpen
      bind:tagsPopoverOpen
      bind:pagePropertiesDialogOpen
      onRequestDelete={deletion.ask}
    />
  </div>

  <div class="doc-body">
    <!-- lang: the document's content language (docs/architecture/languages.md) — its field values are content. -->
    <div class="doc-canvas" lang={locale}>
      <!-- A detected language is offered, never applied until the author takes
           it (docs/architecture/languages.md); chrome, so in the interface's language. -->
      {#if localeSuggestion && localeSuggestion !== locale && onSetLocale}
        <div class="locale-suggestion" lang={getLocale()}>
          <Alert tone="info">
            {m.editor_locale_detected({ language: suggestionName(localeSuggestion) })}
            {#snippet actions()}
              <Button size="sm" variant="primary" onclick={() => onSetLocale(localeSuggestion)}>{m.editor_locale_detected_accept()}</Button>
              <Button size="sm" variant="ghost" onclick={() => onDismissLocaleSuggestion?.()}>{m.editor_locale_detected_dismiss()}</Button>
            {/snippet}
          </Alert>
        </div>
      {/if}
      <DocumentSourcePanel {documentId} {source} {plugin} {externalUrl} {filename} {mime} {size} onReplace={onReplaceFile} {onSetLink} />
      {#if nodeFields && nodeFields.fields.length > 0}
        <ClassFieldsPanel
          groupLabel={fieldSources(nodeFields.fields).length === 1 ? fieldSources(nodeFields.fields)[0].label : nodeFields.classes.map((c) => c.label).join(', ')}
          slots={classSlots}
          fields={nodeFields.fields}
          values={meta.manualProperties}
          onSetField={setClassField}
        />
      {/if}
    </div>
  </div>
</div>

<AccessControlPanel
  open={accessControlOpen}
  {visibility}
  {spaceAccessLevel}
  {spaceMembers}
  {shares}
  {users}
  {onSetVisibility}
  {onSetShares}
  {shareLinks}
  {onCreateShareLink}
  {onRevokeShareLink}
  {spaceId}
  {spaces}
  {onSetSpace}
  onClose={() => (accessControlOpen = false)}
/>

<DeleteDocumentModal open={deletion.open} busy={deletion.busy} error={deletion.error} onConfirm={deletion.confirm} onOpenChange={(v) => (deletion.open = v)} />

<PagePropertiesDialog
  bind:open={pagePropertiesDialogOpen}
  pageProperties={[]}
  manualProperties={meta.manualProperties}
  onSetManualProperties={meta.commitManualProperties}
  {propSuggestions}
  {vocabularies}
  {nodeClassIds}
  {nodeClasses}
  {onSetNodeClasses}
  {locale}
  {onSetLocale}
  fields={offered}
  inferredClasses={nodeFields?.inferredClasses ?? []}
  showClassSlots={false}
/>

<style>
  .locale-suggestion { margin-bottom: var(--ds-space-md); }
  /* Like DesktopEditor.svelte's frame: fixed to break out of <main>'s centred box,
     the body the full-width scroll owner, the canvas its centred column. */
  .doc-editor { position: fixed; inset: 0; display: flex; flex-direction: column; background: var(--ds-color-bg); z-index: 1; }
  .doc-header-bar { flex: 0 0 auto; }
  .doc-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
  .doc-canvas { max-width: 42rem; margin: 0 auto; padding: 1.5rem; box-sizing: border-box; }
</style>
