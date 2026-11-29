// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Where a statement — a relationship, a property value, a node's class —
// comes from (docs/adr/0024-a-statement-records-its-origin.md): stated
// directly, or by the body of a node, with the plugin its kind of body comes
// from (null for a kind the core holds itself).
export type StatementOrigin = { kind: 'direct' } | { kind: 'body'; nodeId: string; plugin: string | null };

export const DIRECT_ORIGIN: StatementOrigin = { kind: 'direct' };

/** The origin columns every statement table carries; no node is direct. */
export interface OriginColumns {
  origin_node_id: string | null;
  origin_plugin: string | null;
}

export function originOf(row: OriginColumns): StatementOrigin {
  return row.origin_node_id ? { kind: 'body', nodeId: row.origin_node_id, plugin: row.origin_plugin } : DIRECT_ORIGIN;
}

/** The columns an origin is stored as. */
export function originColumns(origin: StatementOrigin): OriginColumns {
  return origin.kind === 'body' ? { origin_node_id: origin.nodeId, origin_plugin: origin.plugin } : { origin_node_id: null, origin_plugin: null };
}

const originKey = (o: StatementOrigin) => (o.kind === 'direct' ? '' : `${o.nodeId} ${o.plugin ?? ''}`);

/** Each origin once, the direct one first, then by node: how every reader lists them. */
export function distinctOrigins(origins: readonly StatementOrigin[]): StatementOrigin[] {
  const seen = new Map<string, StatementOrigin>();
  for (const o of origins) if (!seen.has(originKey(o))) seen.set(originKey(o), o);
  return [...seen.values()].sort((a, b) => originKey(a).localeCompare(originKey(b)));
}
