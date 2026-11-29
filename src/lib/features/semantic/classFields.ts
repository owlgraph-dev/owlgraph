// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// A node's fields as the editor offers them: the properties its shapes name
// (shapes.ts), each a slot over the node's page-wide values
// (docs/architecture/semantic-layer.md, "Shapes").

export interface PropertyDefinitionLike {
  name: string;
  label: string;
  datatype: string;
  // What the field is for — shown as the field's hint where it is edited.
  description?: string;
}

export interface PropertyValue {
  name: string;
  value: string;
}
export type ClassPropertySlot<T extends PropertyDefinitionLike = PropertyDefinitionLike> = T & {
  value: string; // the node's page-wide (manual) value, '' when unset
};
export interface ClassPropertyConflict {
  name: string;
  label: string;
  inlineValues: string[];
  manualValue: string;
}

// A shape's properties are presets over the manual properties
// (docs/architecture/semantic-layer.md): each is a slot, except one the content asserts
// inline, which wins. A stale manual value beside it is a conflict for the UI
// to report; nothing is dropped here.
export function classPropertySlots<T extends PropertyDefinitionLike>(
  definitions: readonly T[],
  manual: PropertyValue[],
  inline: PropertyValue[] = []
): { slots: ClassPropertySlot<T>[]; conflicts: ClassPropertyConflict[]; free: PropertyValue[] } {
  const definitionNames = new Set(definitions.map((d) => d.name));
  const manualValue = (name: string) => manual.find((p) => p.name === name)?.value ?? '';
  const slots: ClassPropertySlot<T>[] = [];
  const conflicts: ClassPropertyConflict[] = [];
  for (const d of definitions) {
    const inlineValues = inline.filter((p) => p.name === d.name).map((p) => p.value);
    if (inlineValues.length === 0) {
      slots.push({ ...d, value: manualValue(d.name) });
    } else if (manualValue(d.name) !== '') {
      conflicts.push({ name: d.name, label: d.label, inlineValues, manualValue: manualValue(d.name) });
    }
  }
  return { slots, conflicts, free: manual.filter((p) => !definitionNames.has(p.name)) };
}
