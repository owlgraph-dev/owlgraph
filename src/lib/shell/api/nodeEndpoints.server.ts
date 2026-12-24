// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The public API's nodes (docs/architecture/api.md, "Nodes"): one address for
// every node, whatever its body, re-exported by the routes under
// src/routes/api/v1/nodes/. A node the caller may not read is not found on
// every method, in the words of a node that does not exist; one they may read
// but not change is forbidden (docs/features/004-headless-graph-backend.md,
// criterion 5).
import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { can } from '#lib/features/auth/server.ts';
import { deleteNode as removeNode, getNode, userCanReadNode, userCanWriteNode, type NodeRow } from '#lib/features/nodes/server.ts';
import { getHomePageId } from '#lib/features/site/server.ts';
import { apiHandler, defineApiEndpoint } from '#lib/platform/apiEndpoint.server.ts';
import { CodedError, isCodedError } from '#lib/platform/codedError.ts';
import { logEvent, type Logger } from '#lib/platform/logger.server.ts';
import { changeNode, createBareNode, NEW_NODE, NODE, NODE_BODY, NODE_CHANGE, NODE_ID, nodeAnswer, nodeBodyAnswer } from './nodes.server';

const ID = z.object({ id: NODE_ID });

/** The gate let no request without a person through (gate.server.ts). */
export function personOf(event: RequestEvent) {
  return event.locals.user!;
}

/**
 * The node `id` names, when the caller may read it — and with `change`, change
 * it. A node they may not read is answered as one that does not exist, and
 * logged as what it is: the probing line (docs/architecture/logging.md,
 * "Authorization").
 */
export async function nodeFor(event: RequestEvent, id: string, change: boolean): Promise<NodeRow> {
  const user = personOf(event);
  const node = await getNode(id);
  if (!node) throw new CodedError('not_found', 'Not found');
  const resource = { resourceType: node.body ?? 'node', resourceId: id, via: 'api' } as const;
  if (!(await userCanReadNode(user, node))) {
    logEvent(event.locals.log, 'authz.denied', { action: change ? 'page:write' : 'page:read', ...resource });
    throw new CodedError('not_found', 'Not found');
  }
  if (change && !(await userCanWriteNode(user, node))) {
    logEvent(event.locals.log, 'authz.denied', { action: 'page:write', ...resource });
    throw new CodedError('forbidden', 'Not allowed');
  }
  return node;
}

/** A refusal to place a node in a space is a denial, logged as the app's adapters log it. */
async function placing<T>(log: Logger, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (isCodedError(e, 'space_membership_required')) logEvent(log, 'authz.denied', { action: 'space:place', resourceType: 'space', via: 'api' });
    throw e;
  }
}

const NODE_WRITE_ERRORS = [
  'forbidden',
  'title_required',
  'slug_required',
  'slug_reserved',
  'slug_taken',
  'unknown_space',
  'space_membership_required',
  'widening_not_allowed',
  'locale_not_enabled',
  'class_not_found',
] as const;

export const createNodeEndpoint = defineApiEndpoint({
  version: 'v1',
  method: 'POST',
  path: '/nodes',
  operationId: 'createNode',
  summary: 'Make a node without a body',
  description:
    'A node of its own, with no body: a title, the space it is in, and what it states — its classes, its values and its tags. All of it is made, or none. A node with a body is made where its kind of body is.',
  body: NEW_NODE,
  result: NODE,
  status: 201,
  errors: NODE_WRITE_ERRORS,
});

export const getNodeEndpoint = defineApiEndpoint({
  version: 'v1',
  method: 'GET',
  path: '/nodes/{id}',
  operationId: 'getNode',
  summary: 'A node',
  description:
    'Every node reads the same way, with a body or without: its identity and address, its space and visibility, its classes stated and inferred, its values, its tags and its relationships — each with where it comes from, and only what the caller may read.',
  params: ID,
  result: NODE,
});

export const changeNodeEndpoint = defineApiEndpoint({
  version: 'v1',
  method: 'PATCH',
  path: '/nodes/{id}',
  operationId: 'changeNode',
  summary: 'Change a node',
  description:
    'Its title and slug, its space, its visibility and language, who it is shared with, and what it states directly: each field given replaces what it was, and one refused leaves every other as it was. Changing its classes deletes no value. A body’s own settings are changed where its kind of body is.',
  params: ID,
  body: NODE_CHANGE,
  result: NODE,
  errors: NODE_WRITE_ERRORS,
});

export const deleteNodeEndpoint = defineApiEndpoint({
  version: 'v1',
  method: 'DELETE',
  path: '/nodes/{id}',
  operationId: 'deleteNode',
  summary: 'Delete a node',
  description: 'The node, its body, and everything it states and is stated by it. The site’s home page is not deleted.',
  params: ID,
  result: z.null(),
  status: 204,
  errors: ['forbidden', 'home_page'],
});

export const getNodeBodyEndpoint = defineApiEndpoint({
  version: 'v1',
  method: 'GET',
  path: '/nodes/{id}/body',
  operationId: 'getNodeBody',
  summary: 'A node’s body, rendered',
  description:
    'The body as the caller may read it, rendered: a page as it reads, a document or a collection as a page shows it where it embeds it. With what the body states — the values and the relationships it is the origin of.',
  params: ID,
  result: NODE_BODY,
  errors: ['no_body'],
});

export const POST = apiHandler(createNodeEndpoint, async ({ event, body }) => {
  const user = personOf(event);
  if (!can(user, 'page:write')) {
    logEvent(event.locals.log, 'authz.denied', { action: 'page:write', resourceType: 'route', via: 'api' });
    throw new CodedError('forbidden', 'Not allowed');
  }
  const made = await placing(event.locals.log, () => createBareNode(user, body));
  logEvent(event.locals.log, 'node.created', { nodeId: made.id, body: null, spaceId: made.spaceId, actorId: user.id });
  return nodeAnswer(user, (await getNode(made.id))!);
});

export const getNodeHandler = apiHandler(getNodeEndpoint, async ({ event, params }) => {
  return nodeAnswer(personOf(event), await nodeFor(event, params.id, false));
});

export const changeNodeHandler = apiHandler(changeNodeEndpoint, async ({ event, params, body }) => {
  const user = personOf(event);
  const node = await nodeFor(event, params.id, true);
  const outcome = await placing(event.locals.log, () => changeNode(user, node, body));
  if (outcome.visibility) {
    logEvent(event.locals.log, 'node.visibility_changed', { nodeId: node.id, body: node.body, ...outcome.visibility, actorId: user.id });
  }
  if (outcome.shares) {
    logEvent(event.locals.log, 'node.shares_changed', {
      nodeId: node.id,
      body: node.body,
      granteeIds: outcome.shares.shares,
      addedIds: outcome.shares.added,
      removedIds: outcome.shares.removed,
      actorId: user.id,
    });
  }
  return nodeAnswer(user, (await getNode(node.id))!);
});

export const deleteNodeHandler = apiHandler(deleteNodeEndpoint, async ({ event, params }) => {
  const node = await nodeFor(event, params.id, true);
  if ((await getHomePageId()) === node.id) throw new CodedError('home_page', 'The home page cannot be deleted');
  await removeNode(node.id);
  logEvent(event.locals.log, 'node.deleted', { nodeId: node.id, body: node.body, actorId: personOf(event).id });
  return null;
});

export const getNodeBodyHandler = apiHandler(getNodeBodyEndpoint, async ({ event, params }) => {
  const node = await nodeFor(event, params.id, false);
  return nodeBodyAnswer(personOf(event), node, event.locals.log);
});

export const NODE_ENDPOINTS = [createNodeEndpoint, getNodeEndpoint, changeNodeEndpoint, deleteNodeEndpoint, getNodeBodyEndpoint] as const;
