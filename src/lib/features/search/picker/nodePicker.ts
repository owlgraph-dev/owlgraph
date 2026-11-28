// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The node picker's rules, apart from its markup so they test as a table.
import type { NodeSearchResult } from '../types';
import type { BodyKind } from '#lib/features/nodes/index.ts';

/** What a consumer says about a row — never decided by the picker. */
export interface NodeMark {
  /** Shown beside the row at full contrast: "In this collection", "Its integration is turned off". */
  note: string;
  /** Cannot be picked: aria-disabled, skipped by the arrow keys, its title muted. */
  disabled?: boolean;
}

/** Making a node from the picker: of which kinds of body (in this order), and where. */
export interface NodePickerCreate {
  bodies: readonly BodyKind[];
  /** The space new nodes go into, named in their rows; `slug` null for the default space. */
  space: { id: string; name: string; slug: string | null };
}

/** A caller's own row before the matches ("Link to …"); picking it is the caller's. */
export interface PickerRow {
  /** Unique among the rows (the highlight's value). */
  value: string;
  glyph: string;
  title: string;
  meta?: string;
  /** What Enter does on it ("Link"). */
  action: string;
  onSelect: () => void;
}

/** Null when `id` is not among the route's spaces. */
export function pickerSpace(
  spaces: readonly { id: string; name: string; slug: string | null; isDefault: boolean }[],
  id: string | null | undefined
): NodePickerCreate['space'] | null {
  const ns = id ? spaces.find((n) => n.id === id) : undefined;
  return ns ? { id: ns.id, name: ns.name, slug: ns.isDefault ? null : ns.slug } : null;
}

/** All of the picker's kinds of body, or one of them (its scope chips). */
export type NodePickerScope = 'all' | BodyKind;

export function scopeBodies(scope: NodePickerScope, bodies: readonly BodyKind[]): BodyKind[] {
  return scope === 'all' ? [...bodies] : bodies.filter((t) => t === scope);
}

/**
 * The kinds a "New …" row is offered for: never one that already has a node
 * titled exactly as typed, which is listed first instead.
 */
export function createRowBodies(input: {
  query: string;
  scope: NodePickerScope;
  bodies: readonly BodyKind[];
  create: readonly BodyKind[] | null;
  exact: readonly BodyKind[];
  canCreate: boolean;
}): BodyKind[] {
  if (!input.create || !input.canCreate || input.query.trim() === '') return [];
  return input.create.filter(
    (t, i, all) => all.indexOf(t) === i && input.bodies.includes(t) && (input.scope === 'all' || input.scope === t) && !input.exact.includes(t)
  );
}

/** In order, each node once. */
export function appendPage(shown: readonly NodeSearchResult[], page: readonly NodeSearchResult[]): NodeSearchResult[] {
  const seen = new Set(shown.map((r) => r.id));
  return [...shown, ...page.filter((r) => !seen.has(r.id))];
}
