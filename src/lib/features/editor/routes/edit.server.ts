// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter, re-exported by src/routes/[[space=space]]/[slug]/edit/+page.server.ts.
import { redirect } from '@sveltejs/kit';
import { notFound } from '#lib/features/auth/routes/requireAction.server.ts';
import { getNodeBySlug } from '#lib/features/nodes/server.ts';
import { resolveSpaceParam, listSpacesForUser, getSpaceMembers } from '#lib/features/spaces/server.ts';
import {
  getPage,
  listPagesForUser,
  userCanWritePage,
} from '#lib/features/pages/server.ts';
import { getHomePageId } from '#lib/features/site/server.ts';
import { listEnabledPageLayoutPresets } from '#lib/features/pages/server.ts';
import { collectAssetIds, type JsonNode } from '#lib/features/content/index.ts';
import { getAssetSizes } from '#lib/features/media/server.ts';
import { getNodeTags, listTags } from '#lib/features/semantic/server.ts';
import { listDocumentsForUser, getDocument, userCanWriteDocument } from '#lib/features/documents/server.ts';
import { getCollection, membersWithBasis, userCanWriteCollection } from '#lib/features/collections/server.ts';
import { describeCollectionSource, enabledPlugins } from '#lib/features/pluginHost/server.ts';
// Labels arrive resolved for the request's locale (docs/architecture/languages.md).
import { getManualProperties, listPropertySuggestionOptions, listVocabularyOptions } from '#lib/features/semantic/server.ts';
// nodeClasses is every class: the class picker and the query builder offer all of them.
import { listNodeClassOptions, getNodeFields } from '#lib/features/semantic/server.ts';
import type { NodeFields } from '#lib/features/semantic/index.ts';
import { listUsers } from '#lib/features/auth/server.ts';
import { latestVersionId } from '#lib/features/pages/server.ts';
import { getContentSchemeDefault } from '#lib/features/content/server.ts';
import { can } from '#lib/features/auth/server.ts';
import { getNodeShares, listShareLinks } from '#lib/features/nodes/server.ts';
import type { ServerLoadEvent } from '@sveltejs/kit';

type Params = { space?: string; slug: string };

/** The node's classes for its editor: their fields, and the ids its class picker reads. */
async function classesOf(nodeId: string, user: App.Locals['user']): Promise<{ nodeFields: NodeFields | null; nodeClassIds: string[] }> {
  const nodeFields = await getNodeFields(nodeId, user);
  return { nodeFields, nodeClassIds: nodeFields?.classes.map((c) => c.id) ?? [] };
}

// A viewer, who changes no node, is sent home before any lookup, whatever the
// address. Past that the asker is an editor or an admin, who changes every node
// they may read (docs/adr/0027-one-rule-says-who-may-change-a-node.md): a node
// they may not change is one they may not read, answered as one that does not
// exist (docs/features/002-visibility-and-spaces.md, criterion 5).
export const load = async ({ params, locals }: ServerLoadEvent<Params>) => {
  if (!can(locals.user, 'page:write')) throw redirect(303, '/');
  const space = await resolveSpaceParam(params.space);
  if (!space) notFound();
  const node = await getNodeBySlug(space.id, params.slug);
  if (!node) notFound();

  if (node.body === 'document') {
    const doc = await getDocument(node.id);
    if (!doc) notFound();
    if (!(await userCanWriteDocument(locals.user, doc))) notFound();
    const allUsers = await listUsers();
    const spaceMembers =
      doc.space_access_level === 'restricted'
        ? (await getSpaceMembers(doc.space_id))
            .map((id) => allUsers.find((u) => u.id === id))
            .filter((u): u is NonNullable<typeof u> => !!u)
            .map((u) => ({ id: u.id, name: u.name, email: u.email }))
        : [];
    return {
      kind: 'document' as const,
      doc,
      tags: await getNodeTags(doc.id),
      // Unfiltered: the document editor splits off the class's group itself.
      manualProperties: await getManualProperties(doc.id),
      propSuggestions: await listPropertySuggestionOptions(locals.user),
      vocabularies: await listVocabularyOptions(),
      tagSuggestions: (await listTags(locals.user)).map((t) => t.tag),
      ...(await classesOf(doc.id, locals.user)),
      locale: doc.locale,
      localeSuggestion: doc.detected_locale,
      nodeClasses: await listNodeClassOptions(),
      // As stored: null inherits the space's access level.
      visibility: doc.visibility,
      spaceAccessLevel: doc.space_access_level,
      spaceMembers,
      shares: await getNodeShares(doc.id),
      users: allUsers.map((u) => ({ id: u.id, name: u.name, email: u.email })),
      shareLinks: (await listShareLinks(doc.id)).map((l) => ({ id: l.id, label: l.label, createdAt: l.created_at })),
      spaces: (await listSpacesForUser(locals.user)).map((n) => ({ id: n.id, name: n.name, slug: n.slug, isDefault: n.is_default })),
    };
  }

  if (node.body === 'collection') {
    const collection = await getCollection(node.id);
    if (!collection) notFound();
    if (!(await userCanWriteCollection(locals.user, collection))) notFound();
    const allUsers = await listUsers();
    const spaceMembers =
      collection.space_access_level === 'restricted'
        ? (await getSpaceMembers(collection.space_id))
            .map((id) => allUsers.find((u) => u.id === id))
            .filter((u): u is NonNullable<typeof u> => !!u)
            .map((u) => ({ id: u.id, name: u.name, email: u.email }))
        : [];
    const { members, basis: membersBasis } = await membersWithBasis(collection.id, locals.user);
    return {
      kind: 'collection' as const,
      collection,
      // When an integration mirrors it (docs/architecture/plugins.md, "Sources").
      source: await describeCollectionSource(collection, { user: locals.user, locale: locals.locale, log: locals.log }),
      members,
      // The order's basis as read, which a rearrangement names.
      membersBasis,
      tags: await getNodeTags(collection.id),
      manualProperties: await getManualProperties(collection.id),
      propSuggestions: await listPropertySuggestionOptions(locals.user),
      vocabularies: await listVocabularyOptions(),
      tagSuggestions: (await listTags(locals.user)).map((t) => t.tag),
      ...(await classesOf(collection.id, locals.user)),
      locale: collection.locale,
      nodeClasses: await listNodeClassOptions(),
      visibility: collection.visibility,
      spaceAccessLevel: collection.space_access_level,
      spaceMembers,
      shares: await getNodeShares(collection.id),
      users: allUsers.map((u) => ({ id: u.id, name: u.name, email: u.email })),
      spaces: (await listSpacesForUser(locals.user)).map((n) => ({ id: n.id, name: n.name, slug: n.slug, isDefault: n.is_default })),
    };
  }

  // A node without a body has nothing to edit here yet: no address of its own.
  if (node.body !== 'page') notFound();
  const page = await getPage(node.id);
  if (!page) notFound();
  if (!(await userCanWritePage(locals.user, page))) notFound();
  const all = await listPagesForUser(locals.user);
  // Load-time id -> path snapshots for the in-doc link hrefs. A document's
  // plugin picks the block a quick link to it becomes (docs/architecture/blocks/node-embeds.md, "A quick link becomes a block").
  const documents = (await listDocumentsForUser(locals.user)).map((d) => ({
    id: d.id,
    slug: d.slug,
    spaceSlug: d.space_slug,
    title: d.title,
    plugin: d.plugin,
  }));
  const allUsers = await listUsers();
  // Shown read-only when the page inherits a restricted space. The share
  // list only narrows; membership is managed under space:manage.
  const spaceMembers =
    page.space_access_level === 'restricted'
      ? (await getSpaceMembers(page.space_id))
          .map((id) => allUsers.find((u) => u.id === id))
          .filter((u): u is NonNullable<typeof u> => !!u)
          .map((u) => ({ id: u.id, name: u.name, email: u.email }))
      : [];
  return {
    kind: 'page' as const,
    page,
    pages: all
      .filter((p) => p.id !== page.id)
      .map((p) => ({ ...p, spaceSlug: p.space_slug })),
    documents,
    spaces: (await listSpacesForUser(locals.user)).map((n) => ({ id: n.id, name: n.name, slug: n.slug, isDefault: n.is_default })),
    tags: await getNodeTags(page.id),
    manualProperties: await getManualProperties(page.id),
    propSuggestions: await listPropertySuggestionOptions(locals.user),
    vocabularies: await listVocabularyOptions(),
    tagSuggestions: (await listTags(locals.user)).map((t) => t.tag),
    ...(await classesOf(page.id, locals.user)),
    locale: page.locale,
    nodeClasses: await listNodeClassOptions(),
    visibility: page.visibility,
    spaceAccessLevel: page.space_access_level,
    spaceMembers,
    shares: await getNodeShares(page.id),
    users: allUsers.map((u) => ({ id: u.id, name: u.name, email: u.email })),
    shareLinks: (await listShareLinks(page.id)).map((l) => ({ id: l.id, label: l.label, createdAt: l.created_at })),
    me: locals.user ? { id: locals.user.id, name: locals.user.name, role: locals.user.role } : null,
    baseVersionId: await latestVersionId(page.id),
    pageLayoutPresets: await listEnabledPageLayoutPresets(),
    // docs/architecture/blocks/node-embeds.md, "One family in the editor".
    enabledPlugins: await enabledPlugins(),
    // By which the page's images offer their copies (assetSizeRegistry.ts).
    assetSizes: page.doc ? await getAssetSizes(collectAssetIds(page.doc as JsonNode)) : {},
    // null = the site default, sent too so the editor shows what "inherit" resolves to.
    contentScheme: page.content_scheme,
    contentSchemeDefault: await getContentSchemeDefault(),
    isHomePage: page.id === (await getHomePageId()),
  };
};

/** What the edit route's load gives, by the node's kind; the route adapter component types its data with it. */
export type EditPageData = Awaited<ReturnType<typeof load>>;
