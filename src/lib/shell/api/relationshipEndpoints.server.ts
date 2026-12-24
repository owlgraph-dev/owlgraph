// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The public API's relationships (docs/architecture/api.md, "Relationships";
// docs/features/004-headless-graph-backend.md, criteria 12 to 14), re-exported
// by the route under src/routes/api/v1/nodes/[id]/relationships/. One is
// addressed by the node it starts at, its type and the node it leads to, and
// answered once, with every statement of it. Only its direct statement is
// written here; what a body states of it changes through the body
// (docs/adr/0024-a-statement-records-its-origin.md).
import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { getNodeRelationships, removeRelationship, stateRelationship, type RelationshipEdge } from '#lib/features/graph/server.ts';
import { getNode, userCanReadNode } from '#lib/features/nodes/server.ts';
import { getExistingRelationshipTypeSlugs } from '#lib/features/semantic/server.ts';
import { apiHandler, defineApiEndpoint } from '#lib/platform/apiEndpoint.server.ts';
import { CodedError } from '#lib/platform/codedError.ts';
import { nodeFor, personOf } from './nodeEndpoints.server';
import { NODE_ID, RELATIONSHIP, relationshipOf, termIris, VALUES } from './nodes.server';

const ADDRESS = z.object({
  id: NODE_ID.describe('The node it starts at.'),
  type: z.string().min(1).describe('Its relationship type, by the type’s own name; an inverse name is none.'),
  targetId: NODE_ID.describe('The node it leads to.'),
});
type Address = z.output<typeof ADDRESS>;

const STATEMENT = z.object({
  properties: VALUES.optional().describe('Its values, each under a property’s full name. They replace those it was stated with directly; none when left out.'),
});

export const getRelationshipEndpoint = defineApiEndpoint({
  version: 'v1',
  method: 'GET',
  path: '/nodes/{id}/relationships/{type}/{targetId}',
  operationId: 'getRelationship',
  summary: 'A relationship',
  description:
    'The relationship of this type from the node to the one it leads to, once, with each statement of it — stated directly, or by the body of a node, and which — and the values each gives. Only what the caller may read.',
  params: ADDRESS,
  result: RELATIONSHIP,
  errors: ['target_not_found', 'relationship_type_not_found', 'relationship_not_found'],
});

export const stateRelationshipEndpoint = defineApiEndpoint({
  version: 'v1',
  method: 'PUT',
  path: '/nodes/{id}/relationships/{type}/{targetId}',
  operationId: 'stateRelationship',
  summary: 'State a relationship',
  description:
    'States it directly, from a node the caller may change to a node they may read, with its values; stated again, its values replace those it had. What a body states of the same relationship stays beside it, and only that body changes it. A collection’s membership (`contains`) is changed through the collection. Answers the relationship as it now is.',
  params: ADDRESS,
  body: STATEMENT,
  result: RELATIONSHIP,
  errors: ['forbidden', 'target_not_found', 'self_relationship', 'relationship_type_reserved', 'relationship_type_not_found'],
});

export const removeRelationshipEndpoint = defineApiEndpoint({
  version: 'v1',
  method: 'DELETE',
  path: '/nodes/{id}/relationships/{type}/{targetId}',
  operationId: 'removeRelationship',
  summary: 'Remove a relationship',
  description:
    'Removes its direct statement; no body changes, and what a body states of it stays. One only a body states is refused, naming that body (`stated_by_body`): it changes through the body.',
  params: ADDRESS,
  result: z.null(),
  status: 204,
  errors: ['forbidden', 'target_not_found', 'self_relationship', 'relationship_type_reserved', 'relationship_type_not_found', 'stated_by_body', 'relationship_not_found'],
});

/** The relationship at the address, as `user` reads it: its statements of every origin. */
async function relationshipAt(user: SessionUser, at: Address): Promise<RelationshipEdge | undefined> {
  const [found] = await getNodeRelationships(user, at.id, { type: at.type, direction: 'outgoing', inference: false, target: at.targetId });
  return found;
}

/** The node it leads to, and its type, as stating it checks them: one the caller may not read is one that does not exist. */
async function checkAddress(event: RequestEvent, at: Address): Promise<void> {
  const target = await getNode(at.targetId);
  if (!target || !(await userCanReadNode(personOf(event), target))) throw new CodedError('target_not_found', 'Target node not found');
  if (!(await getExistingRelationshipTypeSlugs([at.type])).has(at.type)) {
    throw new CodedError('relationship_type_not_found', `Unknown relationship type "${at.type}"`);
  }
}

export const getRelationshipHandler = apiHandler(getRelationshipEndpoint, async ({ event, params }) => {
  await nodeFor(event, params.id, false);
  await checkAddress(event, params);
  const found = await relationshipAt(personOf(event), params);
  if (!found) throw new CodedError('relationship_not_found', 'No such relationship');
  return relationshipOf(found, await termIris());
});

export const stateRelationshipHandler = apiHandler(stateRelationshipEndpoint, async ({ event, params, body }) => {
  const user = personOf(event);
  await nodeFor(event, params.id, true);
  const stated = await stateRelationship(user, { sourceId: params.id, targetId: params.targetId, relationshipType: params.type, properties: body.properties ?? [] });
  const found = await relationshipAt(user, { ...params, type: stated.relationshipType });
  if (!found) throw new Error('A relationship just stated was not read back');
  return relationshipOf(found, await termIris());
});

export const removeRelationshipHandler = apiHandler(removeRelationshipEndpoint, async ({ event, params }) => {
  await nodeFor(event, params.id, true);
  await removeRelationship(personOf(event), { sourceId: params.id, targetId: params.targetId, relationshipType: params.type });
  return null;
});

export const RELATIONSHIP_ENDPOINTS = [getRelationshipEndpoint, stateRelationshipEndpoint, removeRelationshipEndpoint] as const;
