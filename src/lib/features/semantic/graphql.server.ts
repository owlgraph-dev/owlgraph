// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The schema catalogues' query fields and NodeProperty; the host schema registers them.
import { GraphQLError } from 'graphql';
import { builder } from '#lib/features/query/graphql/builder.server.ts';
import { can } from '#lib/features/auth/server.ts';
import { getPropertySuggestions, listRelationshipTypes, listNodeClasses, listTags, listVocabularies, getShape, type RelationshipType, type PropertySuggestionRow, type NodeClassListRow, type NodePropertyValue, type VocabularyRow, type ShapeFieldRow } from '#lib/features/semantic/server.ts';
import type { StatementOrigin } from '#lib/features/nodes/index.ts';
import { locales, type Locale } from '#lib/paraglide/runtime.js';
import { localize, hasText, type LocalizedText } from '#lib/platform/i18n/localizedText.ts';
import { SUPPORTED_LOCALES } from '#lib/platform/i18n/siteLocales.ts';

// Every label comes twice: `label(locale)`, one string by the fallback chain,
// and `labels`, every translation (docs/architecture/languages.md). Identifiers never localize.
export const LocaleType = builder.enumType('Locale', {
  description: 'A configured locale (EN = en, DE = de).',
  values: Object.fromEntries(locales.map((locale) => [locale.toUpperCase(), { value: locale }])) as Record<string, { value: Locale }>,
});

const LocalizedStringType = builder.objectRef<{ locale: Locale; text: string }>('LocalizedString').implement({
  description: 'One translation of a schema label or description.',
  fields: (t) => ({
    locale: t.field({ type: LocaleType, resolve: (s) => s.locale }),
    text: t.exposeString('text'),
  }),
});

function translations(text: LocalizedText | null | undefined): { locale: Locale; text: string }[] {
  if (!text) return [];
  return SUPPORTED_LOCALES.flatMap((locale) => {
    const value = text[locale]?.trim();
    return value ? [{ locale, text: value }] : [];
  });
}

const LOCALE_ARG_DESCRIPTION = "The locale to resolve for; the request's interface language (the viewer's chosen language, else Accept-Language among the enabled languages, else the site default language) when omitted.";

// Global vocabulary, gated like the property catalogue: both are semantic schema.
const VocabularyType = builder.objectRef<VocabularyRow>('Vocabulary').implement({
  description:
    "A vocabulary (managed under Settings, see /settings/schema/vocabularies): a prefix and a namespace IRI that properties, relationship types and classes are named under — `prefix:name`, or the bare name in the instance's own vocabulary, whose prefix is empty. A term's IRI is its vocabulary's namespace IRI followed by its name without the prefix.",
  fields: (t) => ({
    prefix: t.exposeString('prefix', { description: "The prefix its terms' names start with; empty for the instance's own vocabulary. It never changes." }),
    iri: t.string({
      description: "The namespace IRI: the one set for it (a published vocabulary's, say), else one under the instance's base IRI.",
      resolve: (v) => v.namespace,
    }),
    label: t.string({
      args: { locale: t.arg({ type: LocaleType, description: LOCALE_ARG_DESCRIPTION }) },
      resolve: (v, { locale }) => localize(v.label, v.prefix, locale ?? undefined),
    }),
    labels: t.field({ type: [LocalizedStringType], resolve: (v) => translations(v.label) }),
    description: t.string({
      args: { locale: t.arg({ type: LocaleType, description: LOCALE_ARG_DESCRIPTION }) },
      resolve: (v, { locale }) => localize(v.description, '', locale ?? undefined),
    }),
    descriptions: t.field({ type: [LocalizedStringType], resolve: (v) => translations(v.description) }),
  }),
});

const PropertyDefinitionType = builder.objectRef<PropertySuggestionRow>('PropertyDefinition').implement({
  description:
    'A discoverable property — either registered in property_definitions (label/datatype set) or an ad hoc name in use on the nodes you may read (no translations, label resolves to the name, datatype empty, treated as "text", no parent or domain).',
  fields: (t) => ({
    name: t.exposeString('name'),
    label: t.string({
      args: { locale: t.arg({ type: LocaleType, description: LOCALE_ARG_DESCRIPTION }) },
      resolve: (d, { locale }) => localize(d.label, d.name, locale ?? undefined),
    }),
    labels: t.field({ type: [LocalizedStringType], resolve: (d) => translations(d.label) }),
    datatype: t.exposeString('datatype'),
    parent: t.exposeString('parent_name', {
      nullable: true,
      description: 'The property above it: a value of this one counts as a value of the parent too, unless a query asks for what is stated alone (inference: false). Null at the top.',
    }),
    domainClassId: t.exposeID('domain_class_id', {
      nullable: true,
      description: 'The class of whatever has it (see nodeClasses). A suggestion unless domainInfers: pickers offer the property first on nodes of that class, and nothing is refused for it.',
    }),
    domainInfers: t.exposeBoolean('domain_infers', { description: 'Whether its domain is an inference rather than a suggestion: whatever has the property is of the domain class.' }),
  })
});

const RelationshipTypeType = builder.objectRef<RelationshipType>('RelationshipType').implement({
  description: 'A controlled relationship type (managed under Settings, see /settings/schema/relationships) — the typed-edge analogue of a property definition.',
  fields: (t) => ({
    slug: t.exposeString('slug'),
    label: t.string({
      args: { locale: t.arg({ type: LocaleType, description: LOCALE_ARG_DESCRIPTION }) },
      resolve: (r, { locale }) => localize(r.label, r.slug, locale ?? undefined),
    }),
    labels: t.field({ type: [LocalizedStringType], resolve: (r) => translations(r.label) }),
    description: t.string({
      args: { locale: t.arg({ type: LocaleType, description: LOCALE_ARG_DESCRIPTION }) },
      resolve: (r, { locale }) => localize(r.description, '', locale ?? undefined),
    }),
    descriptions: t.field({ type: [LocalizedStringType], resolve: (r) => translations(r.description) }),
    inverseLabel: t.string({
      nullable: true,
      description: 'The edge read from its target (e.g. "is authored by"); null when the type has none.',
      args: { locale: t.arg({ type: LocaleType, description: LOCALE_ARG_DESCRIPTION }) },
      resolve: (r, { locale }) => (hasText(r.inverse_label) ? localize(r.inverse_label, '', locale ?? undefined) : null),
    }),
    inverseLabels: t.field({ type: [LocalizedStringType], resolve: (r) => translations(r.inverse_label) }),
    inverseName: t.exposeString('inverse_name', {
      nullable: true,
      description: 'Its name read from the node it ends at, in its vocabulary. Asking for a relationship by it (a step or condition, get_relationships) finds the edges of this type read backwards. Null when it has none.',
    }),
    parent: t.exposeString('parent_slug', {
      nullable: true,
      description: 'The relationship type above it: a relationship of this type counts as one of the parent too, unless a query asks for what is stated alone (inference: false). Null at the top.',
    }),
    domainClassId: t.exposeID('domain_class_id', { nullable: true, description: 'The class of the node a relationship of this type starts at (see nodeClasses). A suggestion unless domainInfers.' }),
    domainInfers: t.exposeBoolean('domain_infers', { description: 'Whether its domain is an inference: the node it starts at is of the domain class.' }),
    rangeClassId: t.exposeID('range_class_id', { nullable: true, description: 'The class of the node it ends at. A suggestion unless rangeInfers.' }),
    rangeInfers: t.exposeBoolean('range_infers', { description: 'Whether its range is an inference: the node it ends at is of the range class.' }),
  })
});

const FieldKindType = builder.enumType('FieldKind', {
  description: 'What a shape field is: a PROPERTY (a value of a datatype) or a RELATIONSHIP (to another node).',
  values: { PROPERTY: { value: 'property' }, RELATIONSHIP: { value: 'relationship' } } as const,
});

const ShapeFieldType = builder.objectRef<ShapeFieldRow>('ShapeField').implement({
  description:
    "A field of a shape: a property or a relationship type its nodes should carry. A node that lacks a required field, or holds more values than maxCount, is saved all the same; the MCP get_node_fields tool reports it to whoever may change the node.",
  fields: (t) => ({
    name: t.exposeString('term', { description: "The property's name or the relationship type's slug." }),
    kind: t.field({ type: FieldKindType, resolve: (f) => f.kind }),
    required: t.exposeBoolean('required'),
    maxCount: t.exposeInt('maxCount', { nullable: true, description: 'At most this many values; null for any number.' }),
  }),
});

// Global vocabulary, so no viewer scoping.
const NodeClassType = builder.objectRef<NodeClassListRow>('NodeClass').implement({
  description: 'A class in the single-parent class hierarchy (managed under Settings, see /settings/schema/classes): what a node is, never what it holds. A class has one parent or none. A node has any number of classes, or none, whatever its kind of body (see ContentNode.classes). Filter by a class with an IntrinsicCondition on CLASS_ID using the class\'s `id`: it matches a node when one of its classes is that class or one below it.',
  fields: (t) => ({
    id: t.exposeID('id'),
    slug: t.exposeString('slug'),
    label: t.string({
      args: { locale: t.arg({ type: LocaleType, description: LOCALE_ARG_DESCRIPTION }) },
      resolve: (c, { locale }) => localize(c.label, c.slug, locale ?? undefined),
    }),
    labels: t.field({ type: [LocalizedStringType], resolve: (c) => translations(c.label) }),
    description: t.string({
      args: { locale: t.arg({ type: LocaleType, description: LOCALE_ARG_DESCRIPTION }) },
      resolve: (c, { locale }) => localize(c.description, '', locale ?? undefined),
    }),
    descriptions: t.field({ type: [LocalizedStringType], resolve: (c) => translations(c.description) }),
    parentId: t.exposeID('parent_id', { nullable: true, description: 'The parent class; null for a class at the top.' }),
    fields: t.field({
      type: [ShapeFieldType],
      description: "The class's shape, in order: what its nodes and its subclasses' nodes should carry. A node is offered the fields of all its classes, their ancestors and its kind of body, each once.",
      resolve: (c) => getShape({ classId: c.id }),
    }),
  })
});

// Content vocabulary, not schema: gated by page:read like list_tags, not like
// the schema catalogs.
const TagType = builder.objectRef<{ tag: string; count: number }>('Tag').implement({
  description: 'A tag on the nodes you may read, with how many of them carry it. Filter by tag with a NodeFilter `tag` condition (case-insensitive).',
  fields: (t) => ({
    tag: t.exposeString('tag'),
    count: t.exposeInt('count')
  })
});

const OriginKind = builder.enumType('StatementOriginKind', {
  description: 'Where a statement comes from: DIRECT (stated through the API or the app) or BODY (stated by the body of a node, a page\'s content say).',
  values: { DIRECT: { value: 'direct' }, BODY: { value: 'body' } } as const,
});

export const StatementOriginType = builder.objectRef<StatementOrigin>('StatementOrigin').implement({
  description: 'Where a statement — a property value, a class of a node, a relationship — comes from. A statement made from two origins carries both.',
  fields: (t) => ({
    kind: t.field({ type: OriginKind, resolve: (o) => o.kind }),
    nodeId: t.id({ nullable: true, description: 'BODY: the node whose body states it.', resolve: (o) => (o.kind === 'body' ? o.nodeId : null) }),
    plugin: t.string({ nullable: true, description: 'BODY: the plugin its kind of body comes from; null for a kind the core holds itself.', resolve: (o) => (o.kind === 'body' ? o.plugin : null) }),
  }),
});

export const NodeProperty = builder.objectRef<NodePropertyValue>('NodeProperty').implement({
  description: 'A single semantic property value on a ContentNode, once, with every origin it is stated from.',
  fields: (t) => ({
    name: t.exposeString('name'),
    value: t.exposeString('value'),
    origins: t.field({ type: [StatementOriginType], resolve: (p) => p.origins }),
  })
});

export function registerSemanticQueryFields(): void {
  builder.queryFields((t) => ({
    vocabularies: t.field({
      type: [VocabularyType],
      description: "Every vocabulary, the instance's own first: the prefixes property, relationship-type and class names start with, and their namespace IRIs. Requires property:read (editor/admin).",
      resolve: (_root, _args, ctx) => {
        if (!can(ctx.user, 'property:read')) {
          throw new GraphQLError('forbidden', { extensions: { code: 'FORBIDDEN' } });
        }
        return listVocabularies();
      }
    }),
    propertyDefinitions: t.field({
      type: [PropertyDefinitionType],
      description:
        'Discoverable property names for building a NodeFilter — merges every property_definitions registration with the ad hoc names in use on the nodes you may read. Requires property:read (editor/admin).',
      resolve: (_root, _args, ctx) => {
        if (!can(ctx.user, 'property:read')) {
          throw new GraphQLError('forbidden', { extensions: { code: 'FORBIDDEN' } });
        }
        return getPropertySuggestions(ctx.user);
      }
    }),
    relationshipTypes: t.field({
      type: [RelationshipTypeType],
      description: 'The controlled relationship-type catalog, for building a link filter condition or an authoring UI. Requires relationship:read (editor/admin).',
      resolve: (_root, _args, ctx) => {
        if (!can(ctx.user, 'relationship:read')) {
          throw new GraphQLError('forbidden', { extensions: { code: 'FORBIDDEN' } });
        }
        return listRelationshipTypes();
      }
    }),
    nodeClasses: t.field({
      type: [NodeClassType],
      description: 'The class catalog in tree order, for building a CLASS_ID intrinsic condition (by class id) or an authoring UI. Requires property:read (editor/admin).',
      resolve: async (_root, _args, ctx) => {
        if (!can(ctx.user, 'property:read')) {
          throw new GraphQLError('forbidden', { extensions: { code: 'FORBIDDEN' } });
        }
        return listNodeClasses();
      }
    }),
    tags: t.field({
      type: [TagType],
      description: 'Every distinct tag on the nodes you may read, with how many of them carry it — the vocabulary for a NodeFilter `tag` condition. Requires page:read.',
      resolve: (_root, _args, ctx) => {
        if (!can(ctx.user, 'page:read')) {
          throw new GraphQLError('forbidden', { extensions: { code: 'FORBIDDEN' } });
        }
        return listTags(ctx.user);
      }
    })
  }));
}
