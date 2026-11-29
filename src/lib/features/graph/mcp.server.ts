// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Viewer scoping is the domain functions' own (readableNodes); none is added here.
import { z } from 'zod';
import type { ToolRegistry } from '../../../mcp/registry';
import { errText, text } from '../../../mcp/registry';
import { edgeDirectionEnum } from '#lib/features/query/server.ts';
import { getOutgoingEdges, getIncomingEdges } from '#lib/features/graph/server.ts';
import { getNodeRelationships, removeRelationship, stateRelationship } from '#lib/features/graph/server.ts';
import { isCodedError } from '#lib/platform/codedError.ts';

/** A refusal as the tool's error: its words, and for a body's statement the body that states it. */
function refused(e: unknown) {
  if (!isCodedError(e)) throw e;
  const origin = (e.details as { origin?: unknown }).origin;
  return errText(origin ? `${e.message} ${JSON.stringify({ code: e.code, origin })}` : `${e.message} (${e.code})`);
}

export function registerGraphTools({ user, tool, pageTool }: ToolRegistry): void {
  pageTool(
    'get_edges',
    { title: 'Get edges', description: 'List the pages this page has an edge to: its outgoing knowledge-graph edges, from its links and its blocks.', inputSchema: { pageId: z.string() } },
    'read',
    async (page) => text(JSON.stringify(await getOutgoingEdges(page.id, user), null, 2))
  );

  pageTool(
    'get_incoming_edges',
    { title: 'Get incoming edges', description: 'List the pages that have an edge to this page: its incoming knowledge-graph edges, the pages its "Referenced by" lists.', inputSchema: { pageId: z.string() } },
    'read',
    async (page) => text(JSON.stringify(await getIncomingEdges(page.id, user), null, 2))
  );

  tool(
    'get_relationships',
    {
      title: 'Get relationships',
      description:
        "List a node's TYPED relationships (relationship_type is set) — the typed analogue of get_edges/get_incoming_edges, which list a page's edges without their types. Returns each relationship once: its type, label, inverse label, the connected node's identity (id/body/title/url), and its `statements` — where it comes from, each with the properties that statement gives it: `origin` is {kind:'direct'} (stated with set_relationship) or {kind:'body', nodeId, plugin} (stated by that node's body, a page's content say). Scoped to what you can read: a relationship whose other end, or whose stating body, you cannot read is left out. Omit `type` to see every typed relationship in use on this node — that's the discovery path if you don't have access to list_relationship_types (editor/admin only). Follow up with get_page/get_document_text on a result's node.id, or feed it into traverse for multi-hop walks.",
      inputSchema: {
        nodeId: z.string(),
        type: z.string().optional(),
        direction: edgeDirectionEnum.optional(),
        limit: z.number().int().positive().max(50).optional(),
      },
    },
    'page:read',
    async ({ nodeId, type, direction, limit }) =>
      text(JSON.stringify(await getNodeRelationships(user, nodeId, { type, direction, limit }), null, 2))
  );

  tool(
    'set_relationship',
    {
      title: 'Set a relationship',
      description:
        "State a typed relationship directly, without writing content: from `sourceId`, a node you may change, to `targetId`, a node you may read, of relationship type `type` (a relationship_types slug; see `schema` or list_relationship_types), with `properties` on it ({name, value} each; replaces those of an earlier direct statement of it). A relationship a page's content states as well is kept beside it, and stays whatever the page says later. `contains`, a collection's membership, is not stated this way.",
      inputSchema: {
        sourceId: z.string(),
        targetId: z.string(),
        type: z.string(),
        properties: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
      },
    },
    'page:write',
    async ({ sourceId, targetId, type, properties }) => {
      try {
        return text(JSON.stringify(await stateRelationship(user, { sourceId, targetId, relationshipType: type, properties }), null, 2));
      } catch (e) {
        return refused(e);
      }
    }
  );

  tool(
    'remove_relationship',
    {
      title: 'Remove a relationship',
      description:
        "Remove the relationship of type `type` from `sourceId` to `targetId` that was stated directly (with set_relationship). One only a node's body states — a page's content, a mirrored collection — is refused with the body that states it: change that body instead.",
      inputSchema: { sourceId: z.string(), targetId: z.string(), type: z.string() },
    },
    'page:write',
    async ({ sourceId, targetId, type }) => {
      try {
        await removeRelationship(user, { sourceId, targetId, relationshipType: type });
        return text(JSON.stringify({ removed: true }));
      } catch (e) {
        return refused(e);
      }
    }
  );
}
