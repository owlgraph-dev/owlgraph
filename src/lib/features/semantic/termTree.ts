// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Pure walks over terms linked by their parent — properties by parent_name,
// relationship types by parent_slug — for the settings forms' parent pickers
// and the graph's type filter.

/** `name` and every term below it: what can never be its parent. */
export function termSubtree(terms: readonly { name: string; parent: string | null }[], name: string): Set<string> {
  const out = new Set<string>([name]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of terms) {
      if (t.parent !== null && out.has(t.parent) && !out.has(t.name)) {
        out.add(t.name);
        grew = true;
      }
    }
  }
  return out;
}

/** Each of `names` with every term below it: what a filter by them admits. */
export function withTermsBelow(terms: readonly { name: string; parent: string | null }[], names: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const name of names) for (const t of termSubtree(terms, name)) out.add(t);
  return out;
}
