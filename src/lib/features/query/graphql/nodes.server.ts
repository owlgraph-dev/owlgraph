// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { GraphQLError } from 'graphql';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { getPropertyDatatypes } from '#lib/features/semantic/server.ts';
import { findPagesByFilter, findNodesByFilter, countNodesByFilter, type NodeFilterRow } from '../filterSql.server';
import { getExistingRelationshipNames, withInferredClasses } from '#lib/features/semantic/server.ts';
import {
  validateFilterShape,
  validateFilterOperators,
  collectPropertyNames,
  collectEdgeTypes,
  fromWireFilter,
  fromWireOrderBy,
  type NodeFilterInput,
  type OrderByInput,
  type WireNodeFilter,
  type WireOrderByInput
} from '../nodeFilter';
import { clampFirst, clampOffset } from '#lib/platform/pagination.ts';
import { nodePath, type BodyKind } from '#lib/features/nodes/index.ts';
import type { NodeClassRef } from '#lib/features/semantic/index.ts';

export interface ContentNodeHit {
  id: string;
  // Always 'page' from getNodes; any kind, or none, from listNodes and traverse.
  body: BodyKind | null;
  title: string;
  url: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
  spaceId: string;
  createdBy: string | null;
  // Every class it has, in the order of their names; none for a node without one.
  classes: NodeClassRef[];
  // A link document's address; null for any other node.
  externalUrl: string | null;
  // The content language (docs/architecture/languages.md).
  locale: string;
}

export interface NodesArgs {
  filter: NodeFilterInput;
  first?: number | null;
  offset?: number | null;
  orderBy?: OrderByInput | null;
  /** False: what is stated alone; each result's classes too. Default true. */
  inference?: boolean | null;
}

/**
 * The cost guards every filter passes before any DB work (nodeFilter.ts), and a
 * edge condition must name an existing relationship type. Returns the datatypes
 * the SQL needs; throws a BAD_USER_INPUT GraphQLError on an invalid filter.
 */
async function prepareFilter(filter: NodeFilterInput | null, orderBy: OrderByInput | 'relevance' | null | undefined): Promise<Map<string, string>> {
  if (filter) validateFilterShape(filter);
  const names = filter ? collectPropertyNames(filter) : new Set<string>();
  if (orderBy && orderBy !== 'relevance' && orderBy.kind !== 'intrinsic') names.add(orderBy.name);
  const datatypes = await getPropertyDatatypes([...names]);
  if (!filter) return datatypes;
  validateFilterOperators(filter, datatypes);

  const edgeTypes = [...collectEdgeTypes(filter)];
  if (edgeTypes.length) {
    const valid = await getExistingRelationshipNames(edgeTypes);
    const unknown = edgeTypes.find((t) => !valid.has(t));
    if (unknown) throw new GraphQLError(`unknown relationship type "${unknown}"`, { extensions: { code: 'BAD_USER_INPUT' } });
  }
  return datatypes;
}

function toContentNodeHit(n: NodeFilterRow): ContentNodeHit {
  return {
    id: n.id,
    body: n.body,
    title: n.title,
    url: nodePath(n.space_slug, n.slug),
    slug: n.slug,
    createdAt: n.created_at.toISOString(),
    updatedAt: n.updated_at.toISOString(),
    spaceId: n.space_id,
    createdBy: n.created_by,
    classes: n.classes,
    externalUrl: n.external_url,
    locale: n.locale,
  };
}

/**
 * Pages matching a filter that `user` may read. The visibility predicate is in
 * findPagesByFilter's SQL, outside the filter tree, so no filter shape bypasses it.
 */
export async function getNodes(user: SessionUser | null, args: NodesArgs): Promise<ContentNodeHit[]> {
  const inference = args.inference !== false;
  const datatypes = await prepareFilter(args.filter, args.orderBy);
  const first = clampFirst(args.first);
  const offset = clampOffset(args.offset);
  const rows = await findPagesByFilter(user, args.filter, datatypes, { first, offset, orderBy: args.orderBy, inference });
  const hits = rows.map(toContentNodeHit);
  return inference ? withInferredClasses(hits, user) : hits;
}

export interface ListNodesArgs {
  /** Wire format, as a query block stores it; null lists everything the user may read. */
  filter: WireNodeFilter | null;
  /** 'relevance' to `text`, the default without one; null: most recently updated first. */
  orderBy: WireOrderByInput | 'relevance' | null;
  /** Matched like the search overlay (ftsSql.server.ts). */
  text?: string | null;
  first: number;
  offset: number;
}

export interface ListNodeHit extends ContentNodeHit {
  /** HL_START/HL_STOP-highlighted excerpt; '' without a term or body text. */
  snippet: string;
}

/**
 * The /search page's list: nodes of every type, a page of them and the total,
 * both after the visibility predicate, so the total never counts a node the
 * user can't read. Throws a BAD_USER_INPUT GraphQLError on an invalid filter.
 */
export async function listNodes(user: SessionUser | null, args: ListNodesArgs): Promise<{ items: ListNodeHit[]; total: number }> {
  const filter = args.filter ? fromWireFilter(args.filter) : null;
  const text = args.text?.trim() || null;
  const orderBy = args.orderBy === 'relevance' ? (text ? 'relevance' : null) : fromWireOrderBy(args.orderBy);
  const datatypes = await prepareFilter(filter, orderBy);
  const first = clampFirst(args.first);
  const offset = clampOffset(args.offset);
  const [rows, total] = await Promise.all([
    findNodesByFilter(user, filter, datatypes, { first, offset, orderBy, scope: 'node', text }),
    countNodesByFilter(user, filter, datatypes, { scope: 'node', text }),
  ]);
  return { items: rows.map((r) => ({ ...toContentNodeHit(r), snippet: r.snippet })), total };
}

/** listNodes' total without the rows, for the filter sheet's pending count. */
export async function countNodes(user: SessionUser | null, args: { filter: WireNodeFilter | null; text?: string | null }): Promise<number> {
  const filter = args.filter ? fromWireFilter(args.filter) : null;
  const text = args.text?.trim() || null;
  const datatypes = await prepareFilter(filter, null);
  return countNodesByFilter(user, filter, datatypes, { scope: 'node', text });
}
