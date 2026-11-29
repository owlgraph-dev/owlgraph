// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter for /settings/schema/classes, re-exported by src/routes/settings/schema/classes/+page.server.ts.
import { listNodeClasses, upsertNodeClass, deleteNodeClass } from '#lib/features/semantic/server.ts';
import { listVocabularies } from '#lib/features/semantic/server.ts';
import { prefixFromKey, termName } from '#lib/features/semantic/index.ts';
import { requireAction, settingsAudit } from '#lib/features/auth/routes/requireAction.server.ts';
import { localizedTextFromForm } from '#lib/platform/i18n/localizedText.server.ts';
import type { Actions, ServerLoadEvent } from '@sveltejs/kit';
import { formError } from '#lib/platform/formError.server.ts';

// docs/architecture/logging.md, "The audit subset".
const audit = settingsAudit('schema.classes', 'class:manage');

export const load = async ({ locals }: ServerLoadEvent) => {
  requireAction(locals.user, 'class:manage', locals.log);
  const [classes, vocabularies] = await Promise.all([listNodeClasses(), listVocabularies()]);
  return { classes, vocabularies };
};

export const actions = {
  save: async ({ request, locals }) => {
    requireAction(locals.user, 'class:manage', locals.log);
    const f = await request.formData();
    // Empty for no fields; the instance's own vocabulary has a key of its own (vocabulary.ts).
    const fieldsVocabulary = String(f.get('fieldsVocabulary') ?? '');
    try {
      await upsertNodeClass({
        id: String(f.get('id') ?? '') || null,
        // Its full name: the vocabulary's prefix and its own.
        slug: termName(String(f.get('vocabulary') ?? ''), String(f.get('slug') ?? '').trim()),
        label: localizedTextFromForm(f, 'label', { required: true, what: 'label' }),
        description: localizedTextFromForm(f, 'description', { required: false, what: 'description' }),
        fieldsVocabulary: fieldsVocabulary === '' ? null : prefixFromKey(fieldsVocabulary),
        overviewNodeId: String(f.get('overviewNodeId') ?? ''),
        // Another class, or empty for the top.
        parentId: String(f.get('parentId') ?? ''),
      });
    } catch (e) {
      return formError(e);
    }
    audit(locals, 'save');
    return { saved: true };
  },
  delete: async ({ request, locals }) => {
    requireAction(locals.user, 'class:manage', locals.log);
    const f = await request.formData();
    try {
      await deleteNodeClass(String(f.get('id') ?? ''));
    } catch (e) {
      return formError(e);
    }
    audit(locals, 'delete');
    return { deleted: true };
  },
} satisfies Actions;
