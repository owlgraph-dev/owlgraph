// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter for /settings/schema/vocabularies, re-exported by src/routes/settings/schema/vocabularies/+page.server.ts.
import { listVocabularies, createVocabulary, updateVocabulary, deleteVocabulary } from '#lib/features/semantic/server.ts';
import { requireAction, settingsAudit } from '#lib/features/auth/routes/requireAction.server.ts';
import { localizedTextFromForm } from '#lib/platform/i18n/localizedText.server.ts';
import type { Actions, ServerLoadEvent } from '@sveltejs/kit';
import { formError } from '#lib/platform/formError.server.ts';

// docs/architecture/logging.md, "The audit subset".
const audit = settingsAudit('schema.vocabularies', 'vocabulary:manage');

export const load = async ({ locals }: ServerLoadEvent) => {
  requireAction(locals.user, 'vocabulary:manage', locals.log);
  return { vocabularies: await listVocabularies() };
};

export const actions = {
  // `mode` tells a change from a new one: the instance's own vocabulary's prefix is empty.
  save: async ({ request, locals }) => {
    requireAction(locals.user, 'vocabulary:manage', locals.log);
    const f = await request.formData();
    const prefix = String(f.get('prefix') ?? '');
    try {
      const fields = {
        iri: String(f.get('iri') ?? ''),
        label: localizedTextFromForm(f, 'label', { required: true, what: 'label' }),
        description: localizedTextFromForm(f, 'description', { required: false, what: 'description' }),
      };
      if (f.get('mode') === 'edit') await updateVocabulary(prefix, fields);
      else await createVocabulary({ prefix, ...fields });
    } catch (e) {
      return formError(e);
    }
    audit(locals, 'save');
    return { saved: true };
  },
  delete: async ({ request, locals }) => {
    requireAction(locals.user, 'vocabulary:manage', locals.log);
    const f = await request.formData();
    try {
      await deleteVocabulary(String(f.get('prefix') ?? ''));
    } catch (e) {
      return formError(e);
    }
    audit(locals, 'delete');
    return { deleted: true };
  },
} satisfies Actions;
