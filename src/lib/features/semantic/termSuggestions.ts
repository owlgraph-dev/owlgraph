// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// What a picker offers first (docs/features/006-semantic-layer.md, criterion
// 12): the terms whose declared domain — and a relationship type's range —
// fit the classes of the nodes at hand. A suggestion orders and nothing else:
// every term stays on offer, and no statement is refused for it.

/** `ids` and every class above them: what a node of those classes is a node of. */
export function withAncestorClasses(classes: readonly { id: string; parentId: string | null }[], ids: Iterable<string>): Set<string> {
  const parentOf = new Map(classes.map((c) => [c.id, c.parentId]));
  const out = new Set<string>();
  for (const id of ids) {
    let current: string | null | undefined = id;
    while (current && !out.has(current)) {
      out.add(current);
      current = parentOf.get(current);
    }
  }
  return out;
}

/** Whether a term declares a domain or a range, and each it declares is among
 * the classes of the node it starts at (`source`) or ends at (`target`). */
export function fitsDomainAndRange(
  term: { domainClassId?: string | null; rangeClassId?: string | null },
  source: ReadonlySet<string>,
  target: ReadonlySet<string> = new Set()
): boolean {
  const domain = term.domainClassId ?? null;
  const range = term.rangeClassId ?? null;
  if (domain === null && range === null) return false;
  return (domain === null || source.has(domain)) && (range === null || target.has(range));
}

/** The items that fit first, then the rest, each part in its own order. */
export function suggestedFirst<T>(items: readonly T[], fits: (item: T) => boolean): T[] {
  const first: T[] = [];
  const rest: T[] = [];
  for (const item of items) (fits(item) ? first : rest).push(item);
  return [...first, ...rest];
}
