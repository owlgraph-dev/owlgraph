// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The GraphQL host: the query root and the filter grammar. Other features add
// fields through their `graphql.server.ts` adapters, registered in a fixed order
// below, which fixes the printed schema the MCP `schema` tool hands to agents.
import { getNodeProperties } from '#lib/features/semantic/server.ts';
import { builder, BodyKindEnum, type GraphQLContext } from './builder.server';
import { NodeProperty, StatementOriginType, registerSemanticQueryFields, LocaleType } from '#lib/features/semantic/graphql.server.ts';
import { registerSearchQueryFields } from '#lib/features/search/graphql.server.ts';
import { registerPageNodeFields } from '#lib/features/pages/graphql.server.ts';
import { getNodes, type ContentNodeHit } from './nodes.server';
import type { ClassGround, NodeClassRef } from '#lib/features/semantic/index.ts';
import { traverse } from './traverse.server';
import type { NodeFilterInput, PropertyOperator, OrderByInput, OrderByKind, OrderDirection, EdgeDirection, IntrinsicField, ClassMatch, TagOperator } from '../nodeFilter';
import type { TraversalQueryInput } from '../traversal';

export type { GraphQLContext };

const PropertyOperatorType = builder.enumType('PropertyOperator', {
  description: 'Comparison operator for a PropertyCondition. Valid operators depend on the property\'s registered datatype (see property_definitions). STARTS_WITH is a name-prefix match (e.g. name starts with "core:" selects a whole group) and is valid for every datatype.',
  values: {
    EQ: { value: 'eq' },
    NEQ: { value: 'neq' },
    CONTAINS: { value: 'contains' },
    EXISTS: { value: 'exists' },
    NOT_EXISTS: { value: 'notExists' },
    IN: { value: 'in' },
    GT: { value: 'gt' },
    GTE: { value: 'gte' },
    LT: { value: 'lt' },
    LTE: { value: 'lte' },
    STARTS_WITH: { value: 'startsWith' }
  } satisfies Record<string, { value: PropertyOperator }>
});

const PropertyConditionInputType = builder.inputType('PropertyCondition', {
  description: 'A single semantic-property condition, e.g. status = "done".',
  fields: (t) => ({
    name: t.string({ required: true, description: 'The property name (see property_definitions / listPropertyNames).' }),
    operator: t.field({ type: PropertyOperatorType, required: true }),
    value: t.string({ required: false, description: 'Comparison value. Required for all operators except EXISTS/NOT_EXISTS/IN.' }),
    values: t.stringList({ required: false, description: 'Comparison values for the IN operator.' })
  })
});

const EdgeDirectionType = builder.enumType('EdgeDirection', {
  description: 'Which side of a typed edge the filtered node must be on.',
  values: {
    OUTGOING: { value: 'outgoing' },
    INCOMING: { value: 'incoming' },
    EITHER: { value: 'either' }
  } satisfies Record<string, { value: EdgeDirection }>
});

// getNodes validates `type` against the live relationship type catalog.
const EdgeConditionInputType = builder.inputType('EdgeCondition', {
  description: 'A typed-edge condition: connected via a given relationship type, optionally narrowed by an edge property.',
  fields: (t) => ({
    type: t.string({ required: true, description: "A relationship type's slug — matching the types below it too, unless the query sets inference: false — or its inverse name, which reads the type's edges from their other end." }),
    direction: t.field({ type: EdgeDirectionType, required: true }),
    property: t.field({ type: PropertyConditionInputType, required: false, description: "A condition on the edge's own property values (edge_properties)." })
  })
});

const IntrinsicFieldType = builder.enumType('IntrinsicField', {
  description:
    'A node-level intrinsic field (slug, title, timestamps, body, space, creator, class) — a field of the node itself, as opposed to a semantic property (optional, user-defined, in node_properties). BODY is the node\'s kind of body (page, document, collection: EQ, NEQ, IN), which a node may lack: EXISTS / NOT_EXISTS (no value) ask whether it has one. CLASS_ID is the classes the node has (node_classes ids, see the `nodeClasses` query), any number of them or none, whatever its body: EQ, NEQ and IN match against them, polymorphically by default (see IntrinsicCondition.classMatch), and EXISTS / NOT_EXISTS (no value) ask whether it has a class at all. EXTERNAL_URL is a link document\'s external URL — null for a page and an uploaded document, so it takes EXISTS/NOT_EXISTS as well as EQ, NEQ, CONTAINS and STARTS_WITH. LOCALE is the language the node\'s content is in (a language code such as "de" or "en"; EQ, NEQ, IN) — not the language of the interface.',
  values: {
    SLUG: { value: 'slug' },
    TITLE: { value: 'title' },
    CREATED_AT: { value: 'createdAt' },
    UPDATED_AT: { value: 'updatedAt' },
    BODY: { value: 'body' },
    SPACE_ID: { value: 'spaceId' },
    CREATED_BY: { value: 'createdBy' },
    CLASS_ID: { value: 'classId' },
    EXTERNAL_URL: { value: 'externalUrl' },
    LOCALE: { value: 'locale' }
  } satisfies Record<string, { value: IntrinsicField }>
});

const ClassMatchType = builder.enumType('ClassMatch', {
  description:
    'How a CLASS_ID comparison reads its class id(s) against the class hierarchy, over every class a node has. IS_A (the default): one of them is the class or any of its subclasses — "is a report" includes every subclass of report. EXACT: one of them is precisely that class, no subclasses. NEQ: none of them matches.',
  values: { IS_A: { value: 'isA' }, EXACT: { value: 'exact' } } satisfies Record<string, { value: ClassMatch }>
});

const IntrinsicConditionInputType = builder.inputType('IntrinsicCondition', {
  description:
    'A single intrinsic node-field condition, e.g. body = "page" or createdAt >= "2026-01-01". Allowed operators depend on the field\'s category (text/date/body/space/creator/class) — see IntrinsicField. CLASS_ID filters the EXPLICIT class assignment (never class-implied properties) with EQ ("is a"), NEQ ("is not a") and IN ("is any of"), all polymorphic by default — see classMatch — and with EXISTS ("has a class") and NOT_EXISTS ("has no class").',
  fields: (t) => ({
    field: t.field({ type: IntrinsicFieldType, required: true }),
    operator: t.field({ type: PropertyOperatorType, required: true }),
    value: t.string({ required: false, description: 'Comparison value. Required for all operators except IN, EXISTS and NOT_EXISTS.' }),
    values: t.stringList({ required: false, description: 'Comparison values for the IN operator.' }),
    classMatch: t.field({
      type: ClassMatchType,
      required: false,
      description: 'A CLASS_ID comparison only (EQ, NEQ, IN). Omitted = IS_A (the class and its subclasses); EXACT compares the classes a node states alone.'
    })
  })
});

const TagOperatorType = builder.enumType('TagOperator', {
  description:
    'Set predicate for a TagCondition over a node\'s tags (node_tags — many per node, uncontrolled vocabulary; see the `tags` query for the catalog). HAS: carries the given tag (`value`). HAS_ANY / HAS_ALL / HAS_NONE: carries at least one / every / none of the given tags (`values`). Matching is case-insensitive.',
  values: {
    HAS: { value: 'has' },
    HAS_ANY: { value: 'hasAny' },
    HAS_ALL: { value: 'hasAll' },
    HAS_NONE: { value: 'hasNone' }
  } satisfies Record<string, { value: TagOperator }>
});

const TagConditionInputType = builder.inputType('TagCondition', {
  description: 'A tag-membership condition, e.g. HAS "2024" or HAS_ANY ["draft", "review"]. Tags are matched case-insensitively.',
  fields: (t) => ({
    operator: t.field({ type: TagOperatorType, required: true }),
    value: t.string({ required: false, description: 'The tag for HAS.' }),
    values: t.stringList({ required: false, description: 'The tags for HAS_ANY / HAS_ALL / HAS_NONE.' })
  })
});

// inputRef is usable in its own field list before .implement() runs. GraphQL
// can't say "exactly one of", so validateFilterShape checks it.
const NodeFilterInputType = builder
  .inputRef<NodeFilterInput>('NodeFilter')
  .implement({
    description:
      'A knowledge-graph node filter. Exactly one of "property", "edge", "intrinsic", "tag", "and", or "or" must be set on every node.',
    fields: (t) => ({
      property: t.field({ type: PropertyConditionInputType, required: false }),
      edge: t.field({ type: EdgeConditionInputType, required: false }),
      intrinsic: t.field({ type: IntrinsicConditionInputType, required: false }),
      tag: t.field({ type: TagConditionInputType, required: false }),
      and: t.field({ type: [NodeFilterInputType], required: false }),
      or: t.field({ type: [NodeFilterInputType], required: false })
    })
  });

const TraversalStartInputType = builder.inputType('TraversalStart', {
  description: 'The traversal\'s start set. Exactly one of "nodeIds" or "filter" must be set.',
  fields: (t) => ({
    nodeIds: t.stringList({ required: false, description: 'Explicit start node id(s).' }),
    filter: t.field({ type: NodeFilterInputType, required: false, description: 'A NodeFilter producing the start set.' })
  })
});

const TraversalStepInputType = builder.inputType('TraversalStep', {
  description:
    'One ordered hop: follow "edge" (optionally "repeat" times, for a variable-depth walk over one edge type — the cumulative reachable set across every hop, not just the deepest layer), keeping only candidates matching "targetFilter" as this step\'s output.',
  fields: (t) => ({
    edge: t.field({ type: EdgeConditionInputType, required: true }),
    targetFilter: t.field({ type: NodeFilterInputType, required: false }),
    repeat: t.int({ required: true, description: 'How many times to follow "edge" (1-5).' })
  })
});

const TraversalQueryInputType = builder.inputType('TraversalQuery', {
  description: 'A start set + ordered typed-edge steps to walk outward from it.',
  fields: (t) => ({
    start: t.field({ type: TraversalStartInputType, required: true }),
    steps: t.field({ type: [TraversalStepInputType], required: true })
  })
});

const OrderDirectionType = builder.enumType('OrderDirection', {
  description: 'Sort direction for the `nodes` query\'s orderBy argument.',
  values: {
    ASC: { value: 'asc' },
    DESC: { value: 'desc' }
  } satisfies Record<string, { value: OrderDirection }>
});

const OrderByKindType = builder.enumType('OrderByKind', {
  description: 'Whether "name" refers to a semantic property or an intrinsic node field. Defaults to PROPERTY (the original, pre-intrinsic-fields behavior) when omitted.',
  values: {
    PROPERTY: { value: 'property' },
    INTRINSIC: { value: 'intrinsic' }
  } satisfies Record<string, { value: OrderByKind }>
});

const OrderByInputType = builder.inputType('OrderBy', {
  description: 'Sort `nodes` results by a property\'s value or an intrinsic field. Absent -> most-recently-updated first (default).',
  fields: (t) => ({
    kind: t.field({ type: OrderByKindType, required: false, defaultValue: 'property' }),
    name: t.string({ required: true, description: 'The property name (kind PROPERTY) or IntrinsicField (kind INTRINSIC) to sort by.' }),
    direction: t.field({ type: OrderDirectionType, required: true })
  })
});

const ClassGroundKindType = builder.enumType('ClassGroundKind', {
  description: 'What an inferred class follows from: a CLASS the node has below it, a PROPERTY value whose domain infers it, or a RELATIONSHIP whose domain (the node starts it) or range (the node ends it) infers it.',
  values: { CLASS: { value: 'class' }, PROPERTY: { value: 'property' }, RELATIONSHIP: { value: 'relationship' } } as const,
});

const RelationshipEndType = builder.enumType('RelationshipEnd', {
  description: 'Which end of a relationship a node is at: SOURCE, where it starts, or TARGET, where it ends.',
  values: { SOURCE: { value: 'source' }, TARGET: { value: 'target' } } as const,
});

const ClassGroundType = builder.objectRef<ClassGround>('ClassGround').implement({
  description:
    "One thing an inferred class follows from. Each rests only on statements you may read: a class from a relationship whose other end you may not read, or from a value stated by a node you may not read, is not the node's for you.",
  fields: (t) => ({
    kind: t.field({ type: ClassGroundKindType, resolve: (g) => g.kind }),
    classId: t.id({ nullable: true, description: 'CLASS: the class below it that the node has.', resolve: (g) => (g.kind === 'class' ? g.classId : null) }),
    property: t.string({ nullable: true, description: 'PROPERTY: the property the value is stated with.', resolve: (g) => (g.kind === 'property' ? g.name : null) }),
    relationshipType: t.string({ nullable: true, description: 'RELATIONSHIP: the type the relationship is stated with.', resolve: (g) => (g.kind === 'relationship' ? g.type : null) }),
    end: t.field({ type: RelationshipEndType, nullable: true, description: 'RELATIONSHIP: the end the node is at.', resolve: (g) => (g.kind === 'relationship' ? g.end : null) }),
  }),
});

const NodeClassOfNode = builder.objectRef<NodeClassRef>('NodeClassOfNode').implement({
  description: "A class a node has. Its whole definition — label in every language, description, parent, overview page — is in nodeClasses under the same id.",
  fields: (t) => ({
    id: t.exposeID('id'),
    slug: t.exposeString('slug'),
    name: t.exposeString('name', {
      description: "The class's label, resolved for the request's interface language (the viewer's chosen language, else Accept-Language among the enabled languages, else the site default language), else its slug.",
    }),
    origins: t.field({ type: [StatementOriginType], description: 'Where the node\'s statement of this class comes from; empty for an inferred class.', resolve: (c) => c.origins }),
    inferred: t.boolean({
      description: "True when the node does not state it but is of it by inference: by a domain or a range that infers it, or as a class above one it has.",
      resolve: (c) => !!c.inferredFrom,
    }),
    inferredFrom: t.field({
      type: [ClassGroundType],
      description: 'For an inferred class, what it follows from; empty for a stated one.',
      resolve: (c) => c.inferredFrom ?? [],
    }),
  }),
});

const ContentNode = builder.objectRef<ContentNodeHit>('ContentNode').implement({
  description: 'A knowledge-graph node matching a NodeFilter or reached by a traversal. `id` is the node\'s id, which is also its body\'s id — the one links, MCP and every other query use. `nodes` stays page-scoped (only pages currently have a properties write-path/UI); `traverse` is node-generic, since edges connect any nodes.',
  fields: (t) => ({
    id: t.exposeID('id'),
    body: t.expose('body', { type: BodyKindEnum, nullable: true, description: 'Its kind of body; null for a node without one.' }),
    title: t.exposeString('title'),
    url: t.exposeString('url', { description: 'Relative URL at which the node can be viewed.' }),
    slug: t.exposeString('slug'),
    createdAt: t.exposeString('createdAt', { description: 'ISO timestamp.' }),
    updatedAt: t.exposeString('updatedAt', { description: 'ISO timestamp.' }),
    spaceId: t.exposeID('spaceId'),
    createdBy: t.exposeID('createdBy', { nullable: true }),
    classes: t.field({
      type: [NodeClassOfNode],
      description: "Every class the node has: those it states, in the order of their names, then — unless the query asked for what is stated alone (inference: false) — those it is of by inference, marked inferred. A node has any number of them, or none. A condition on the intrinsic field classId matches a node when one of its classes does.",
      resolve: (n) => n.classes,
    }),
    externalUrl: t.exposeString('externalUrl', {
      nullable: true,
      description:
        "A link document's external URL (http/https, never fetched by the server) — distinct from `url`, the node's own page. Null for a page and for an uploaded document."
    }),
    locale: t.field({
      type: LocaleType,
      description: "The language the node's content is in — what full-text search indexes it with and the content's `lang`. Not the interface language.",
      resolve: (n) => n.locale as 'en' | 'de'
    }),
    properties: t.field({
      type: [NodeProperty],
      description: "This node's full property set (not just the properties referenced in the filter), each value once with its origins; one stated by a body you may not read is left out.",
      resolve: async (n, _args, ctx) => getNodeProperties(n.id, ctx.user)
    })
  })
});

builder.queryType({
  fields: (t) => ({
    nodes: t.field({
      type: [ContentNode],
      description:
        'Knowledge-graph nodes (pages) matching a semantic-property filter, scoped to the requesting user\'s readability.',
      args: {
        filter: t.arg({ type: NodeFilterInputType, required: true }),
        first: t.arg.int({
          required: false,
          defaultValue: 20,
          description: 'Maximum number of results (capped server-side).'
        }),
        offset: t.arg.int({ required: false, defaultValue: 0, description: 'Result offset for paging.' }),
        orderBy: t.arg({ type: OrderByInputType, required: false }),
        inference: t.arg.boolean({
          required: false,
          defaultValue: true,
          description: 'True (the default): a condition or step on a term also finds what is stated with a term below it, a class condition the nodes of its subclasses, a relationship asked by an inverse name its edges read backwards, and the classes of each result include those it is of by subclass, marked inferred. False: what is stated alone.',
        }),
      },
      resolve: (_root, args, ctx) =>
        getNodes(ctx.user, {
          filter: args.filter as NodeFilterInput,
          first: args.first,
          offset: args.offset,
          orderBy: args.orderBy as OrderByInput | null,
          inference: args.inference,
        })
    }),
    traverse: t.field({
      type: [ContentNode],
      description:
        'Multi-hop graph traversal from a start set along ordered typed-edge steps, scoped to the requesting user\'s readability at every hop (a hidden intermediate node prunes that path silently). Node-generic: results may be any node, with any body or none.',
      args: {
        query: t.arg({ type: TraversalQueryInputType, required: true }),
        first: t.arg.int({
          required: false,
          defaultValue: 20,
          description: 'Maximum number of results (capped server-side).'
        }),
        offset: t.arg.int({ required: false, defaultValue: 0, description: 'Result offset for paging.' }),
        inference: t.arg.boolean({
          required: false,
          defaultValue: true,
          description: 'True (the default): a condition or step on a term also finds what is stated with a term below it, a class condition the nodes of its subclasses, a relationship asked by an inverse name its edges read backwards, and the classes of each result include those it is of by subclass, marked inferred. False: what is stated alone.',
        }),
      },
      resolve: (_root, args, ctx) =>
        traverse(ctx.user, {
          query: args.query as TraversalQueryInput,
          first: args.first,
          offset: args.offset,
          inference: args.inference,
        })
    })
  })
});

// Feature contributions, in the order their fields appear on the query root.
registerSemanticQueryFields();
registerSearchQueryFields();
registerPageNodeFields(ContentNode);

export const schema = builder.toSchema();
