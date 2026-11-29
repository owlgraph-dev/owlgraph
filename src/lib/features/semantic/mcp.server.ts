// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The find_pages_by_* lookups aren't viewer-scoped: these tools filter their
// rows to the readable pages.
import { z } from 'zod';
import type { ToolRegistry } from '../../../mcp/registry';
import { errText, text } from '../../../mcp/registry';
import { readablePageIds } from '#lib/features/pages/server.ts';
import { isUuid } from '#lib/features/nodes/index.ts';
import { getNode, userCanReadNode } from '#lib/features/nodes/server.ts';
import {
  getNodeTags,
  setNodeTags,
  findPagesByTag,
  listTags,
  getNodeProperties,
  findPagesByProperty,
  listPropertyNames,
  listPropertyDefinitions,
  getNodeFields,
  getNodeFieldReport,
} from '#lib/features/semantic/server.ts';
import { localize } from '#lib/platform/i18n/localizedText.ts';

export function registerSemanticTools({ user, tool, pageTool }: ToolRegistry): void {
  pageTool(
    'get_node_properties',
    { title: 'Get node properties', description: "List a page's semantic property values, each once with its `origins`: {kind:'body', nodeId, plugin} for one its content states ({{{name:value}}} annotations), {kind:'direct'} for one set on the page itself.", inputSchema: { pageId: z.string() } },
    'read',
    async (page) => text(JSON.stringify(await getNodeProperties(page.id, user), null, 2))
  );

  tool(
    'get_node_fields',
    {
      title: 'Get node fields',
      description:
        "The node's `classes` — those it states, then those it is of by inference, by a domain or a range or as a class above one it has (`inferred: true`, with `inferredFrom`, what each follows from: {kind:'class', classId}, {kind:'property', name} or {kind:'relationship', type, end}) — and the fields its shapes offer it — every class's it has, stated before inferred, each before its ancestors', then its kind of body's — in order, each once: `name`, `kind` ('property' or 'relationship'), `label`, `datatype`, `required`, `maxCount` (null: any number), `from` (the class or kind of body whose shape names it), and what it holds: a property's `values`, a relationship's `related` nodes (outgoing; id, title, url). When you may change the node, `report` lists what falls short — a required field with no value ('missing'), or more values than allowed ('too_many'); a node that falls short is saved all the same. Counted from what you may read. Works for any node: a page, a document, a collection or one without a body.",
      inputSchema: { nodeId: z.string() },
    },
    'page:read',
    async ({ nodeId }) => {
      const node = isUuid(nodeId) ? await getNode(nodeId) : null;
      if (!node || !(await userCanReadNode(user, node))) return errText('Node not found');
      const [fields, values, report] = await Promise.all([getNodeFields(node.id, user), getNodeProperties(node.id, user), getNodeFieldReport(node.id, user)]);
      const out = {
        classes: [
          ...(fields?.classes ?? []).map((c) => ({ id: c.id, slug: c.slug, name: c.label, inferred: false })),
          ...(fields?.inferredClasses ?? []).map((c) => ({
            id: c.id,
            slug: c.slug,
            name: c.label,
            inferred: true,
            inferredFrom: c.from.map(({ label: _label, ...ground }) => ground),
          })),
        ],
        fields: (fields?.fields ?? []).map((f) => ({
          name: f.name,
          kind: f.kind,
          label: f.label,
          datatype: f.datatype || undefined,
          required: f.required,
          maxCount: f.maxCount,
          from: f.from.classId ? { classId: f.from.classId, name: f.from.label } : { body: node.body, name: f.from.label },
          ...(f.kind === 'property' ? { values: values.filter((v) => v.name === f.name).map((v) => v.value) } : { related: f.related }),
        })),
        ...(report ? { report } : {}),
      };
      return text(JSON.stringify(out, null, 2));
    }
  );

  tool(
    'find_pages_by_property',
    {
      title: 'Find pages by property',
      description: "Cross-page query over semantic properties. Given a property name (e.g. 'status' or 'deadline') and an optional value, return the pages that declare it, with the matching value(s). Omit value to get every page that has the property at all. Use list_property_names first to discover which properties exist. Only pages you can read are returned.",
      inputSchema: { name: z.string(), value: z.string().optional() },
    },
    'page:read',
    async ({ name, value }) => {
      const readable = await readablePageIds(user);
      const rows = (await findPagesByProperty(name, value, user)).filter((r) => readable.has(r.id));
      return text(JSON.stringify(rows, null, 2));
    }
  );

  tool(
    'list_property_names',
    { title: 'List property names', description: 'List every distinct semantic-property name used on the nodes you may read, with how many times each occurs on them. Useful for discovering the de-facto set of properties before querying.', inputSchema: {} },
    'page:read',
    async () => text(JSON.stringify(await listPropertyNames(user), null, 2))
  );

  pageTool(
    'get_node_tags',
    { title: 'Get node tags', description: 'List the page-level tags (categories) on a page.', inputSchema: { pageId: z.string() } },
    'read',
    async (page) => text(JSON.stringify(await getNodeTags(page.id), null, 2))
  );

  pageTool(
    'set_node_tags',
    { title: 'Set node tags', description: 'Replace a page\'s tags (categories) with the given list. Tags are page-level metadata used to categorize pages (like MediaWiki categories or Obsidian tags), distinct from inline semantic properties. Pass the full desired set — this overwrites existing tags.', inputSchema: { pageId: z.string(), tags: z.array(z.string()) } },
    'write',
    async (page, { tags }) => text(JSON.stringify(await setNodeTags(page.id, tags), null, 2))
  );

  tool(
    'find_pages_by_tag',
    { title: 'Find pages by tag', description: 'Return the pages you can read that carry a given tag.', inputSchema: { tag: z.string() } },
    'page:read',
    async ({ tag }) => {
      const readable = await readablePageIds(user);
      const rows = (await findPagesByTag(tag)).filter((r) => readable.has(r.id));
      return text(JSON.stringify(rows, null, 2));
    }
  );

  tool(
    'list_tags',
    { title: 'List tags', description: 'List every distinct tag on the nodes you may read, with how many of them carry each.', inputSchema: {} },
    'page:read',
    async () => text(JSON.stringify(await listTags(user), null, 2))
  );

  tool(
    'list_property_definitions',
    {
      title: 'List property definitions',
      description:
        "List the centrally-defined semantic properties (name, vocabulary, human label, datatype, description, parent, domain). A name is its vocabulary's prefix and its own (`core:deadline`), or bare in the instance's own vocabulary (`vocabulary` empty). `parent` is the property above it: a value of this one counts as a value of the parent too, so a condition on the parent finds it (unless a query asks for what is stated alone, inference: false). `domainClassId` is the class of whatever has it — a suggestion of where it belongs, which refuses nothing, unless `domainInfers`. Consult this to use consistent property names and the expected datatype when annotating pages. `label`/`description` are resolved for your request's interface language (your language preference, else Accept-Language among the enabled languages, else the site default language); `labels`/`descriptions` hold every translation. Annotate with the name, never a label.",
      inputSchema: {},
    },
    'property:read',
    async () =>
      text(
        JSON.stringify(
          (await listPropertyDefinitions()).map((d) => ({
            name: d.name,
            vocabulary: d.vocabulary,
            label: localize(d.label, d.name),
            labels: d.label,
            datatype: d.datatype,
            description: localize(d.description, ''),
            descriptions: d.description,
            parent: d.parent_name,
            domainClassId: d.domain_class_id,
            domainInfers: d.domain_infers,
          })),
          null,
          2
        )
      )
  );
}
