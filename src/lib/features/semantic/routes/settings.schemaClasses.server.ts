// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter for /settings/schema/classes, re-exported by src/routes/settings/schema/classes/+page.server.ts.
// The shapes of classes and of the kinds of body are edited here too, under
// the same permission (docs/architecture/semantic-layer.md, "Shapes").
import { listNodeClasses, upsertNodeClass, deleteNodeClass, listShapes, setShape } from '#lib/features/semantic/server.ts';
import { listVocabularies, listPropertyDefinitions, listRelationshipTypes } from '#lib/features/semantic/server.ts';
import { MEMBERSHIP_RELATIONSHIP, termName, type ShapeTarget } from '#lib/features/semantic/index.ts';
import type { BodyKind } from '#lib/features/nodes/index.ts';
import { requireAction, settingsAudit } from '#lib/features/auth/routes/requireAction.server.ts';
import { localizedTextFromForm } from '#lib/platform/i18n/localizedText.server.ts';
import type { Actions, ServerLoadEvent } from '@sveltejs/kit';
import { formError } from '#lib/platform/formError.server.ts';

// docs/architecture/logging.md, "The audit subset".
const audit = settingsAudit('schema.classes', 'class:manage');

export const load = async ({ locals }: ServerLoadEvent) => {
  requireAction(locals.user, 'class:manage', locals.log);
  const [classes, vocabularies, shapes, properties, relationshipTypes] = await Promise.all([
    listNodeClasses(),
    listVocabularies(),
    listShapes(),
    listPropertyDefinitions(),
    listRelationshipTypes(),
  ]);
  // What a field can be: a property or a relationship type, never a collection's membership.
  const terms = [
    ...properties.map((p) => ({ name: p.name, kind: 'property' as const, label: p.label })),
    ...relationshipTypes.filter((r) => r.slug !== MEMBERSHIP_RELATIONSHIP).map((r) => ({ name: r.slug, kind: 'relationship' as const, label: r.label })),
  ];
  return { classes, vocabularies, shapes, terms };
};

export const actions = {
  save: async ({ request, locals }) => {
    requireAction(locals.user, 'class:manage', locals.log);
    const f = await request.formData();
    try {
      await upsertNodeClass({
        id: String(f.get('id') ?? '') || null,
        // Its full name: the vocabulary's prefix and its own.
        slug: termName(String(f.get('vocabulary') ?? ''), String(f.get('slug') ?? '').trim()),
        label: localizedTextFromForm(f, 'label', { required: true, what: 'label' }),
        description: localizedTextFromForm(f, 'description', { required: false, what: 'description' }),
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
  // A class's shape (`classId`) or a kind of body's (`body`): `fields`, in
  // order, as JSON — [{ term, required, maxCount }].
  setShape: async ({ request, locals }) => {
    requireAction(locals.user, 'class:manage', locals.log);
    const f = await request.formData();
    const classId = String(f.get('classId') ?? '');
    const target: ShapeTarget = classId ? { classId } : { body: String(f.get('body') ?? '') as BodyKind };
    let fields: unknown;
    try {
      fields = JSON.parse(String(f.get('fields') ?? '[]'));
    } catch {
      return formError('invalid_request', { field: 'fields' });
    }
    if (!Array.isArray(fields)) return formError('invalid_request', { field: 'fields' });
    try {
      await setShape(target, fields);
    } catch (e) {
      return formError(e);
    }
    audit(locals, 'setShape');
    return { shapeSaved: true };
  },
} satisfies Actions;
