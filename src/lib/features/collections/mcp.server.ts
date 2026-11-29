// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Read-only for agents: members join through an integration or an editor's
// hand, never through an agent.
import { z } from 'zod';
import type { ToolRegistry } from '../../../mcp/registry';
import { text, errText } from '../../../mcp/registry';
import { getCollection, membersOf, userCanReadCollection } from '#lib/features/collections/server.ts';
import { getNodeClassRefs } from '#lib/features/semantic/server.ts';
import { classForAgent } from '#lib/features/semantic/index.ts';
import { pluginLabel } from '#lib/plugins/index.ts';

export function registerCollectionTools({ user, tool }: ToolRegistry): void {
  tool(
    'get_collection',
    {
      title: 'Get collection',
      description:
        "Get a collection — an ordered set of nodes — with its members in their order: id, title, classes (every class it has: id, slug, name, origins — where the node's statement of it comes from — and inferred; the classes it states come first, then those it is of by inference — by a domain or a range, or as a class above one it has — marked inferred: true with inferredFrom, what each follows from ({kind:'class', classId}, {kind:'property', name} or {kind:'relationship', type, end:'source'|'target'}), from what you may read), locale, visibility, plugin (the integration a mirrored collection's source belongs to, null for a curated one) and members ({id, body, title, url, position, label, plugin}, body being the member's kind of body, null for none), only the members you can access, numbered from 1 among them. A member's label is what the collection calls it, in your language (null for none); its plugin is the integration its own source belongs to (null for one of the core's own). A mirrored collection's live contents (the folder it mirrors) are not listed: only the nodes made from it are members.",
      inputSchema: { collectionId: z.string() },
    },
    'page:read',
    async ({ collectionId }) => {
      const collection = await getCollection(collectionId);
      // Not found and not readable answer alike, as everywhere.
      if (!collection || !(await userCanReadCollection(user, collection))) return errText('Collection not found');
      const members = (await membersOf(collection.id, user)).map(({ id, body, title, url, position, label, plugin }) => ({ id, body, title, url, position, label, plugin }));
      const classes = (await getNodeClassRefs(collection.id, { inferred: true, viewer: user })).map(classForAgent);
      return text(
        JSON.stringify(
          {
            id: collection.id,
            title: collection.title,
            classes,
            locale: collection.locale,
            visibility: collection.visibility ?? collection.space_access_level,
            plugin: collection.plugin,
            pluginLabel: collection.plugin ? pluginLabel(collection.plugin) : null,
            members,
          },
          null,
          2
        )
      );
    }
  );
}
