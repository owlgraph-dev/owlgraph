// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// A relationship stated directly, without writing content
// (docs/features/006-semantic-layer.md, criterion 29): whoever may change a
// node states one from it to a node they may read, changes its properties and
// removes it. It sits beside whatever a body states of the same relationship,
// which only that body changes (docs/adr/0024-a-statement-records-its-origin.md).
import { db } from '#lib/platform/db.server.ts';
import type { SessionUser } from '#lib/features/auth/server.ts';
import { getNode, readableOrigin, userCanReadNode, userCanWriteNode } from '#lib/features/nodes/server.ts';
import { isUuid, originOf, type StatementOrigin } from '#lib/features/nodes/index.ts';
import { getExistingRelationshipTypeSlugs } from '#lib/features/semantic/server.ts';
import { isParameterName, MEMBERSHIP_RELATIONSHIP } from '#lib/features/semantic/index.ts';
import { CodedError } from '#lib/platform/codedError.ts';
import { applyEdgeProperties } from './edges.server';

export interface DirectRelationship {
  sourceId: string;
  targetId: string;
  relationshipType: string;
  properties: { name: string; value: string }[];
}

/**
 * The source the caller may change, the target they may read, a type that
 * exists and is not membership: a collection's members keep their own rules.
 * A node they may not read is answered as one that does not exist.
 */
async function checked(user: SessionUser, input: { sourceId: unknown; targetId: unknown; relationshipType: unknown }) {
  const sourceId = String(input.sourceId ?? '');
  const targetId = String(input.targetId ?? '');
  const relationshipType = String(input.relationshipType ?? '').trim();
  const source = isUuid(sourceId) ? await getNode(sourceId) : null;
  if (!source || !(await userCanReadNode(user, source))) throw new CodedError('not_found', 'Node not found');
  if (!(await userCanWriteNode(user, source))) throw new CodedError('forbidden', 'You may not change this node');
  const target = isUuid(targetId) ? await getNode(targetId) : null;
  if (!target || !(await userCanReadNode(user, target))) throw new CodedError('target_not_found', 'Target node not found');
  if (sourceId === targetId) throw new CodedError('self_relationship', 'A node is not related to itself.');
  if (relationshipType === MEMBERSHIP_RELATIONSHIP) {
    throw new CodedError('relationship_type_reserved', `"${MEMBERSHIP_RELATIONSHIP}" is a collection's membership, changed through the collection.`);
  }
  if (!relationshipType || !(await getExistingRelationshipTypeSlugs([relationshipType])).has(relationshipType)) {
    throw new CodedError('relationship_type_not_found', `Unknown relationship type "${relationshipType}"`);
  }
  return { sourceId, targetId, relationshipType };
}

/** The properties as given, each name once, the last value winning; the reserved parameter group is never a fact. */
function cleanProperties(properties: unknown): { name: string; value: string }[] {
  const byName = new Map<string, string>();
  for (const p of Array.isArray(properties) ? properties : []) {
    const name = String((p as { name?: unknown })?.name ?? '').trim();
    if (!name || isParameterName(name)) continue;
    byName.set(name, String((p as { value?: unknown })?.value ?? ''));
  }
  return [...byName].map(([name, value]) => ({ name, value }));
}

/** States the relationship directly, or replaces the properties of the direct statement of it. */
export async function stateRelationship(
  user: SessionUser,
  input: { sourceId: unknown; targetId: unknown; relationshipType: unknown; properties?: unknown }
): Promise<DirectRelationship> {
  const { sourceId, targetId, relationshipType } = await checked(user, input);
  const properties = cleanProperties(input.properties);
  await db.begin(async (sql) => {
    const [made] = await sql<{ id: string }[]>`
      insert into edges (source_id, target_id, relationship_type) values (${sourceId}, ${targetId}, ${relationshipType})
      on conflict (source_id, target_id, coalesce(relationship_type, ''), coalesce(origin_node_id, '00000000-0000-0000-0000-000000000000'::uuid)) do nothing
      returning id`;
    const id =
      made?.id ??
      (
        await sql<{ id: string }[]>`
          select id from edges
          where source_id = ${sourceId} and target_id = ${targetId} and relationship_type = ${relationshipType} and origin_node_id is null`
      )[0].id;
    await applyEdgeProperties(sql, id, properties);
  });
  return { sourceId, targetId, relationshipType, properties };
}

/**
 * Removes the direct statement of the relationship. One only a body states is
 * refused, naming that body, which alone changes what it states; one the caller
 * may not read, or none, is answered as missing.
 */
export async function removeRelationship(user: SessionUser, input: { sourceId: unknown; targetId: unknown; relationshipType: unknown }): Promise<void> {
  const { sourceId, targetId, relationshipType } = await checked(user, input);
  const removed = await db`
    delete from edges
    where source_id = ${sourceId} and target_id = ${targetId} and relationship_type = ${relationshipType} and origin_node_id is null
    returning id`;
  if (removed.length > 0) return;
  const [stated] = await db<{ origin_node_id: string | null; origin_plugin: string | null }[]>`
    select l.origin_node_id, l.origin_plugin from edges l
    where l.source_id = ${sourceId} and l.target_id = ${targetId} and l.relationship_type = ${relationshipType}
      and ${readableOrigin(user, 'l')}
    order by l.origin_node_id limit 1`;
  if (stated) {
    const origin: StatementOrigin = originOf(stated);
    throw new CodedError('stated_by_body', 'This relationship is stated by the body of a node: change it there.', { origin });
  }
  throw new CodedError('relationship_not_found', 'No such relationship');
}
