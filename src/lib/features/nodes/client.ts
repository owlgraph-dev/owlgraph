// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Browser client for a node's fields: the public API's node, at one address
// whatever its body (docs/architecture/api.md, "Nodes"). A body's own
// settings and its share links are at its kind's address.
import { apiErrorText, readApiError } from '#lib/platform/readApiError.ts';

export type NodeApiKind = 'pages' | 'documents' | 'collections';

export interface NodeMetaProperty {
  name: string;
  value: string;
}

/** The node as the public API answers it, as far as the editor reads it. */
interface NodeAnswer {
  title: string;
  slug: string;
  visibility: string | null;
  tags: string[];
  shares?: string[];
  properties: { name: string; value: string; origins: { kind: string }[] }[];
  classes: { name: string; inferred: boolean }[];
}

/** The classes a node is of by inference, by name and sorted: what the editor compares to know when its fields change. */
export function inferredClassNames(node: { classes: readonly { name: string; inferred: boolean }[] }): string[] {
  return node.classes.filter((c) => c.inferred).map((c) => c.name).sort();
}

export type RenameResult = { ok: true; title: string; slug: string } | { ok: false; error: string };
export type SetTagsResult = { ok: true; tags: string[] } | { ok: false };
/** `inferredClasses`: the classes the node is of by inference afterwards, by name, for the writer. */
export type SetPropertiesResult = { ok: true; properties: NodeMetaProperty[]; inferredClasses: string[] } | { ok: false };
export type SetVisibilityResult = { ok: true; visibility: string | null } | { ok: false };
export type SetSharesResult = { ok: true; shares: string[] } | { ok: false };
export type OkOrError = { ok: true } | { ok: false; error: string };
export type ShareLinkResult =
  | { ok: true; id: string; token: string; label: string; createdAt: string }
  | { ok: false; error: string };

function patchJson(url: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function nodeMetaClient(kind: NodeApiKind, id: string) {
  const node = `/api/v1/nodes/${id}`;
  // Each write answers the node as it now is.
  const change = async (fields: Record<string, unknown>): Promise<{ ok: true; node: NodeAnswer } | { ok: false; res: Response }> => {
    const res = await patchJson(node, fields);
    return res.ok ? { ok: true, node: (await res.json()) as NodeAnswer } : { ok: false, res };
  };
  return {
    async rename(changes: { title?: string; slug?: string }): Promise<RenameResult> {
      const changed = await change(changes);
      if (!changed.ok) return { ok: false, error: await apiErrorText(changed.res) };
      return { ok: true, title: changed.node.title, slug: changed.node.slug };
    },

    async setTags(tags: string[]): Promise<SetTagsResult> {
      const changed = await change({ tags });
      return changed.ok ? { ok: true, tags: changed.node.tags } : { ok: false };
    },

    // Answers the values the node states directly; those its body states stay as they were.
    async setManualProperties(properties: NodeMetaProperty[]): Promise<SetPropertiesResult> {
      const changed = await change({ properties });
      if (!changed.ok) return { ok: false };
      const direct = changed.node.properties.filter((p) => p.origins.some((o) => o.kind === 'direct'));
      return { ok: true, properties: direct.map(({ name, value }) => ({ name, value })), inferredClasses: inferredClassNames(changed.node) };
    },

    // Every class the node is to state, by name; none leaves it none.
    async setNodeClasses(classes: string[]): Promise<OkOrError> {
      const changed = await change({ classes });
      return changed.ok ? { ok: true } : { ok: false, error: await apiErrorText(changed.res) };
    },

    async setLocale(locale: string): Promise<OkOrError> {
      const changed = await change({ locale });
      return changed.ok ? { ok: true } : { ok: false, error: await apiErrorText(changed.res) };
    },

    // A document's own: the author dismissed the detected-language suggestion.
    async dismissLocaleSuggestion(): Promise<{ ok: boolean }> {
      const res = await patchJson(`/api/${kind}/${id}`, { dismissLocaleSuggestion: true });
      return { ok: res.ok };
    },

    // null inherits the space's access level; the answer is what was stored.
    async setVisibility(visibility: string | null): Promise<SetVisibilityResult> {
      const changed = await change({ visibility });
      return changed.ok ? { ok: true, visibility: changed.node.visibility } : { ok: false };
    },

    // A page's own: 'light' | 'dark' | 'adaptive', or null for the site default.
    async setContentScheme(contentScheme: string | null): Promise<{ ok: boolean }> {
      const res = await patchJson(`/api/${kind}/${id}`, { contentScheme });
      return { ok: res.ok };
    },

    async setShares(shares: string[]): Promise<SetSharesResult> {
      const changed = await change({ shares });
      return changed.ok ? { ok: true, shares: changed.node.shares ?? [] } : { ok: false };
    },

    async setSpace(spaceId: string): Promise<OkOrError> {
      const changed = await change({ spaceId });
      return changed.ok ? { ok: true } : { ok: false, error: await apiErrorText(changed.res) };
    },

    async createShareLink(label: string): Promise<ShareLinkResult> {
      const res = await fetch(`/api/${kind}/${id}/share-links`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ label }),
      });
      if (!res.ok) return { ok: false, error: await apiErrorText(res) };
      const link = await res.json();
      return { ok: true, ...link };
    },

    async revokeShareLink(linkId: string): Promise<{ ok: boolean }> {
      const res = await fetch(`/api/${kind}/${id}/share-links/${linkId}`, { method: 'DELETE' });
      return { ok: res.ok };
    },

    // The node kinds word the fallback message differently.
    async remove(fallbackError: string): Promise<OkOrError> {
      const res = await fetch(node, { method: 'DELETE' });
      if (!res.ok) {
        const error = await readApiError(res);
        return { ok: false, error: error.code === 'unknown' ? fallbackError : error.message };
      }
      return { ok: true };
    },
  };
}

export type NodeMetaClient = ReturnType<typeof nodeMetaClient>;
