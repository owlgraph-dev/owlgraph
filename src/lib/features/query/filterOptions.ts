// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Picker items for the closed-value intrinsic fields, shared by the query
// builder and the graph view's filters so a class reads the same in both.
import * as m from '#lib/paraglide/messages.js';
import type { NodeClassOption } from '#lib/features/semantic/index.ts';
import { SUPPORTED_LOCALES } from '#lib/platform/i18n/siteLocales.ts';
import { localeName } from '#lib/platform/i18n/localeNames.ts';

export interface PickerItem {
  value: string;
  label: string;
}

export interface SpaceOption {
  id: string;
  name: string;
}

// The kinds of body, for a condition on `body`.
export function bodyItems(): PickerItem[] {
  return [
    { value: 'page', label: m.editor_intrinsic_condition_type_page() },
    { value: 'document', label: m.editor_intrinsic_condition_type_document() },
    { value: 'collection', label: m.editor_intrinsic_condition_type_collection() },
  ];
}

// Every supported language, not just the enabled ones: a node keeps one that
// was disabled since.
export function localeItems(): PickerItem[] {
  return SUPPORTED_LOCALES.map((locale) => ({ value: locale, label: localeName(locale) }));
}

// Indented by depth with an em space (U+2003): the picker's HTML rendering
// collapses a regular space.
const INDENT = ' ';
export function classItems(classOptions: readonly NodeClassOption[]): PickerItem[] {
  return classOptions.map((c) => ({ value: c.id, label: `${INDENT.repeat(c.depth)}${c.label}` }));
}

export function spaceItems(spaces: readonly SpaceOption[]): PickerItem[] {
  return spaces.map((n) => ({ value: n.id, label: n.name }));
}
