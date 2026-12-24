# The semantic layer: properties, relationships, classes

What a node **is** and what it **holds** are kept apart. What it holds is its
**body**, of one kind — a page, a document, a collection — or none
([overview.md](overview.md#the-node-model)). What it is, its **classes** say:
work package, person, invoice — places in a hierarchy modelled on the RDFS/OWL
vocabulary (class, subClassOf, property inheritance). A class says nothing of
what a node holds, and any class can be given to any node.

The semantic layer is built from three primitives:

| Primitive | What it is | Storage |
|---|---|---|
| **Property** | An attribute of a node, named `prefix:name` (e.g. `core:status`) | `property_definitions`, values in `node_properties` |
| **Relationship** | A typed edge between two nodes | `relationship_types`, `edges.relationship_type`, `edge_properties` |
| **Class** | What kinds of thing the node is — positions in the class hierarchy, each with a shape of the fields its nodes should carry | `node_classes` (a single-parent tree), `node_class_statements`, `shape_fields` |

Each is a term of a [vocabulary](#vocabularies). Properties and
relationships are documented where they are used
([dynamic-rendering.md](dynamic-rendering.md) for how queries read them);
this page is mostly about the third leg.

The **property catalogue** — the names a property condition or an annotation
may use — is two lists in one. Every registered definition
(`property_definitions`) is schema and is listed whole to whoever may read
the schema; a name in use without one comes only from the nodes the caller
may read. GraphQL's `propertyDefinitions`, the catalogue the MCP `schema` tool
appends and the editor's and the query builder's suggestions offer both; the
MCP `list_property_names` tool names the names in use on those nodes, each
with how many times it occurs on them. A name only content hidden from the
caller carries is neither named nor counted, as with
[tags](#querying-by-tag).

## Vocabularies

Every term — a property, a relationship type, a class — belongs to one
**vocabulary**: a **prefix** and a **namespace IRI**
([decision 0021](../adr/0021-the-semantic-layer-follows-rdfs-and-owl-and-a-class-has-a-shape.md),
[decision 0028](../adr/0028-a-nodes-iri-is-built-on-its-id.md)). A term is
named `prefix:name` — `core:status`, `schema:author` — or by its name alone
in the **instance's own vocabulary**, whose prefix is empty: `contains`,
`topic`. A prefix and a name keep to letters, digits, hyphens and
underscores, so a name stays fit for an IRI
(`src/lib/features/semantic/vocabulary.ts`). Within a vocabulary no two
classes share a name, and a property and a relationship type never do;
terms of two vocabularies may.

`vocabularies` holds one row per prefix
(`src/lib/features/semantic/vocabularies.server.ts`). A term keeps its full
name where it always was — `property_definitions.name`,
`relationship_types.slug`, `node_classes.slug` — with its vocabulary beside
it, and a check ties the two, so every name stored in content, a filter or a
template means what it meant. A vocabulary has a label and a description in
each of the site's languages ([Labels](#labels)).

**The namespace IRI** is the one a schema manager sets — a published
vocabulary's, such as Dublin Core's (`http://purl.org/dc/terms/`) or
schema.org's, so the instance's terms are those terms — or, when none is
set, one under the instance's base IRI
([deployment.md](../guides/deployment.md#the-base-iri)):
`<base>/-/vocabulary/<prefix>#`, and `<base>/-/vocabulary#` for the
instance's own. A term's IRI is its vocabulary's namespace IRI followed by
its name without the prefix, so changing a namespace IRI changes the IRI of
every term under it. Nothing answers at these addresses yet.

**Managing them.** Whoever may manage the schema (`vocabulary:manage`) makes
a vocabulary under Settings → Semantic schema → Vocabularies and changes its
label, description and IRI; the prefix never changes. A prefix that is
taken, malformed or reserved is refused, and so is an IRI another
vocabulary has. A vocabulary that holds a term, or whose prefix a value on
a node or an edge still uses, is not deleted; the instance's own never is. A term takes its vocabulary
when it is made and keeps it.

**A name with no definition** keeps working: it is stored, shown and found
like any other, valued as text, and belongs to no [shape](#shapes). Its prefix
needs no vocabulary — writing the name makes none, and a name in a stored
filter or template holds none — and it is listed and counted only from the
nodes its reader may read (the property catalogue above).

**Two prefixes have a job.** `collection` is the vocabulary of the two
properties a collection's `contains` edges carry ([Collections](#collections)).
`parameter` is no vocabulary: it is reserved for a query template's
parameters ([dynamic-rendering.md](dynamic-rendering.md#template-parameters)).
No vocabulary, term or value — on a node or an edge — uses it, so a
template's parameters appear in no list of the schema.

**Datatypes.** A property is `text`, `longtext`, `number`, `date`,
`boolean` or `url` (`src/lib/features/semantic/propertyDatatypes.ts`); a name
without a definition is text. A value that names a node is a relationship,
never a property.

## A term's relations

A property and a relationship type relate to other terms as RDFS and OWL
relate them
([decision 0021](../adr/0021-the-semantic-layer-follows-rdfs-and-owl-and-a-class-has-a-shape.md)),
each relation a column of the term
(`src/lib/features/semantic/properties.server.ts`,
`src/lib/features/semantic/relationships.server.ts`):

- **A parent** of its own kind (`rdfs:subPropertyOf`): a property's
  `parent_name`, a relationship type's `parent_slug`. A term is never its
  own ancestor, and one that other terms sit below is not deleted. A
  statement made with a term holds for each of its ancestors — a deadline is
  a date ([Inference](#inference)).
- **An inverse name** (`owl:inverseOf`), for a relationship type: its name
  read from the node it ends at — `authored-by` for `authored`. It is a name
  of the type's vocabulary that no other term has, and never the type's own.
  The edge is still stored once, in the direction it was stated; the inverse
  name is how a query or an agent asks for it from the other end. The
  inverse **label** names it on the target's page with or without one.
- **A domain**, for both, and **a range**, for a relationship type: the
  class of the node that has the value or starts the relationship, and the
  class of the node the relationship ends at. Each is declared as a
  **suggestion**, the default, or as an **inference**. A suggestion decides
  what a picker offers first and nothing else: no statement is refused for
  it, and nothing follows from it. Declared as an inference, it gives a
  class: whatever has the property, or starts the relationship, is of the
  domain's class, and whatever the relationship ends at is of the range's
  ([Inference](#inference)); it orders the pickers too. A class that a term
  names as its domain or range is not deleted.

**What a picker offers first.** The editor's property pickers — the
properties dialog and the toolbar's — offer first the properties whose
domain is a class the node has or one above it, reordering as its classes
change (`src/lib/features/semantic/termSuggestions.ts`). A quick link's
relationship picker offers first the types whose domain and range fit the
classes of the page and of the node it points at, asked of
`/api/relationship-types?node=&target=`, which marks them `suggested`; a
node the asker may not read has no class for them, so the order tells
nothing of it. Every term stays on offer.

**Managing them.** The forms under Settings → Semantic schema → Properties
and Relationship types set a term's parent — the picker offers every term
of the kind but the term itself and those below it — its domain and, for a
relationship type, its range, each from the class tree, with whether it
infers, and a relationship type's inverse name, typed without the prefix.
Both catalogues show each term's parent, the relationship types' its
inverse name beside its inverse label.

## Where a statement comes from

A **statement** is one fact the graph holds: a property value, a
relationship, a class a node states. Each has exactly one **origin**
([decision 0024](../adr/0024-a-statement-records-its-origin.md)):

- **direct** — stated by someone through the app or the API: a page-wide
  value, a class given to a node, a curated collection's member, a
  relationship stated through the API ([api.md](api.md#relationships)) or
  with MCP's `set_relationship`;
- **a node's body** — stated by what the node holds, recorded as that node
  and the plugin its kind of body comes from, none for a kind the core holds
  itself. A page's body states the values its content marks
  (`{{{name:value}}}`) and the links its content makes; a mirrored
  collection's body, its integration's, states its members. No body states a
  class: every class a node states is direct.

`node_properties`, `edges` and `node_class_statements` record it beside each
row: `origin_node_id` (null when direct) and `origin_plugin`
(`src/lib/features/nodes/origin.ts` reads and writes the pair). The same
statement from two origins is two rows, and one origin states it once.

- **Saving a body replaces what that body stated, and nothing else**
  (`syncProperties`, `syncEdges`): a direct statement on the same node
  stays, one that says the same as the body included.
- **A statement stated twice is one fact.** It is shown once with every
  origin — a property value's `origins`, a relationship's `statements` in
  `get_relationships` — and a filter, a traversal, the graph and every count
  take it once.
- **A body's statement changes through its body.** Removing a relationship a
  body stated directly is refused (`stated_by_body`), as is changing a
  mirrored collection's members (`mirrored`), and the refusal names the
  origin.
- **It rests on its origin.** A statement is read only by whoever may read
  every node it rests on — the node it is about, a relationship's other end,
  the node whose body stated it
  ([authorization.md](authorization.md#what-a-statement-rests-on)). Deleting
  that node removes what its body stated; a plugin that is gone leaves its
  bodies' statements in place, with their origin.

## The class hierarchy

The classes are the instance's own, in a single-parent tree: a class has
one parent or none (`node_classes.parent_id`, a foreign key onto the class
above it), to any depth, and one with none is at the top. An admin defines
them; no class is made by a migration, protected, or bound to a kind of
body.

### A node's classes

**A node has any number of classes, or none** — each one a statement of its
own in `node_class_statements` — whatever its kind of body: a page, a
document, a collection and a node without a body take the same classes.
Giving a class and taking one away never deletes a property value or a
relationship: a class only decides which fields are offered. Everything that
reads a node's classes reads a set — the node header, a query's conditions
and results, the API, the agents' tools — and copes with an empty one. The
set is the classes it states and, after them, those it is of by inference —
by a domain or a range, or as a class above one it has — marked inferred
([Inference](#inference)). Where
a node with no class is named by what it is — its header, a search card, a
document's page — its kind of body stands in ("Page"), and a node without a
body is a "Node".

### Collections

A **collection** is an ordered set of nodes: pages, documents and
collections someone put in a sequence, or a folder another service holds,
mirrored through an integration ([plugins.md](plugins.md)). It is a node like
any other — classes, properties, tags, an access level and a share list, a
place in search, the graph and
queries — and is changed like every node: by any editor who may read it
([authorization.md](authorization.md#two-checks)).

Its row (`collections`) says where its members come from — its **membership
source**, derived, never stored as such:

- **curated** (no `plugin`): its editors choose the members and their
  order — made empty from the Create menu, arranged in its editor;
- **plugin** (a `plugin`): it mirrors a source that integration holds,
  and the integration's record of it (`source_ref`: a path, an id, what it
  last saw) is the integration's alone — never a credential, which is stored
  sealed apart ([authorization.md](authorization.md#secrets)). Its members are
  the nodes made from that source — an integration's block turns a file into
  a document and a member at once — and an editor's change to them is
  refused;
- a query's results, kept live, are a membership source the model reserves
  but nothing makes yet.

Spaces and classes structure the graph; a collection is a curated,
sequenced set across it — a reading list, a dossier, the parts of a
course — and a query derives a set from what nodes are. Reach for a
collection where the order and the choice are someone's.

**Its members** are `contains` relationships from the collection to each
member, each carrying the member's place as the `collection:position`
property (a whole number) and, when an editor gave it one, what the
collection calls it as `collection:label` — one text per language, which
every surface that shows the edge resolves for its reader (the collection's
page, `get_collection`, `get_relationships`, the graph). A member is in a
collection once. The relationship type, its vocabulary (`collection`)
and the properties are ordinary schema rows — an admin sees, labels and
describes them like any other, but defines no other property in the
vocabulary and changes what none of them holds — made when the first member joins rather
than by a migration, so they return after an admin deletes the unused type
or a test run empties the catalog. A quick link never types an edge
`contains`: membership is the collection's own.

A curated collection's editor adds a member — any node they may read, a
collection included, found by its title across every space, or made
there under the title they searched for: a page, a collection or a document
in the collection's own space ([search.md](search.md#the-node-picker)) —
at the end, gives it a label, moves the members, takes one out (the node stays),
each a request of its own (`/api/collections/<id>/members`) that the editor
shows the answer of. A member moves by its handle — dragged, or with ↑ and ↓
while it has the focus (`SortableList`,
[design-system/overview.md](design-system/overview.md)) — or from its menu, which a finger
reaches more surely than a drag. What they rearrange is the order of the
members they may read, against the order they read: a rearrangement made
after someone else's change is refused rather than applied over it, and a
member they may not read keeps its slot. Every list of members — the
collection's page, its editor, `get_collection` — numbers the members its
reader may read from 1, so a gap never gives a hidden member away
([authorization.md](authorization.md#a-collections-members)).

**Collections nest**: a collection may be a member of another, never of
itself, at any depth. Adding one collection to another first walks up the
holder's ancestry — every collection holding it, whoever may read them — and
refuses a member found there; the walk goes 32 collections up and refuses
what it could not see the end of. Nestings are made one at a time, so two
collections added into each other at once cannot both pass.

Members are listed in position order, then by title; `get_collection` gives
them to an agent, and `traverse` walks the `contains` edges like any typed
relationship. Deleting a collection deletes its edges, never its members.

A page embeds a curated collection with a **collection block**: its members
as the collection's own page lists them, as each of the page's readers may
read them, and the way to the collection's page for the rest
([blocks/node-embeds.md](blocks/node-embeds.md#collection-and-document-blocks)). A mirrored
collection is shown by its integration's own block.

### A node's page

A collection's own page opens with the **node header**
(`reader/routes/NodeHeader.svelte`), read from the node and its graph for the
viewer by the read route:

- where it sits — its space, then its title — and its title, in the
  node's language;
- what it is, where its source is and who may read it: its classes — those
  it states, then those it is of by inference, each in a neutral badge
  titled with what it follows from ("Inferred from its property Born") —
  each a link to the class's
  overview page when it has one, the integration that mirrors
  its source with how it can be read ("Nextcloud · Share") — the integration
  says so ([plugins.md](plugins.md#node-views)) — and its effective
  visibility;
- its classes' fields that are set — the short ones as rows, the long ones as
  sections — its tags, and what it holds ("5 entries · 2 linked documents"), counted
  over what the viewer may read;
- its **relationships**: every edge the viewer may follow — the node at its
  other end readable, as everywhere — grouped by relationship type and
  direction and named from the node's side: a type's label going out, its
  inverse label coming in ("is in"), else the label marked incoming; untyped
  links coming in are "Referenced by". An edge counts under each type above
  its own too, marked "inferred" there ([Inference](#inference)). A collection's own `contains` edges
  are its members, the body below, not relationships; coming in, `contains`
  counts from a collection only. A group lists its first ten by title and
  says how many more there are;
- what its source offers to do with it (open it in the other service, for a
  viewer connected there).

Editing it is the app bar's, as on any page. Below the header, a curated
collection lists its members — each a row with its kind and, for one an
integration mirrors, that integration; a member the collection labels goes
by its label, in the reader's language, its own title below it — and one an
integration mirrors shows that source's contents as the integration draws
them, its members beside them as its linked documents.

### A node's body is not a class

A node's **kind of body** (`page`, `document`, `collection`, or none) is its
own, set when it is made and kept on its row (`nodes.body`, null for none),
so routing and dispatch stay a single indexed lookup
([routing.md](routing.md)). Nothing in the schema ties a class to a kind: a
class moves freely in the tree whatever nodes have it, and a node keeps its
classes whatever its body. A class a node has cannot be deleted, nor one
another class sits below.

### Giving a node its classes

The editor's class picker — a multi-select — offers every class, any number
of them, and reads "No class" when none is chosen. Below it, read-only, are
the classes the node has by inference, each with what it follows from; a
save after which they differ — a value, or a link in a page's content —
loads the fields again. Assignment is an ordinary
content write (`page:write` and the node check), sent as `classes` — the
classes' names — in a change of the node at the public API
([api.md](api.md#nodes)), every class the node is to have; an empty list
leaves it none. Admins define classes (vocabulary and key, label,
description, **parent**, optional overview page) under
`/settings/schema/classes`, gated by `class:manage` — the same
schema-vs-content split as vocabularies and relationship types. The four
schema catalogues (vocabularies, properties, relationship types, classes)
form the "Semantic schema" group of the
Settings under `/settings/schema/*` (see [settings.md](settings.md)
and [design-system/overview.md](design-system/overview.md), "Settings pages"), each section
its own route with its own `:manage` permission — the set a future
knowledge-manager role would hold. The catalogue is the tree itself: rows come depth-first,
indented by level, each showing its shape's fields and how many it
inherits from above; the parent picker offers none — the top — and every
class but the class itself and its subtree. A class with subclasses, or one
that nodes still carry, cannot be deleted; a class cannot be moved under
itself or one of its subclasses.

### Shapes

A class's fields are a **shape**, in SHACL's sense
([decision 0021](../adr/0021-the-semantic-layer-follows-rdfs-and-owl-and-a-class-has-a-shape.md)):
the properties and relationship types its nodes should carry, each
**required** or not, with **how many values** it may have (any number when
unset) and its **place in the order** (`shape_fields`,
`src/lib/features/semantic/shapes.server.ts`). A kind of body may have a
shape too ([decision 0026](../adr/0026-a-node-has-at-most-one-body-named-by-its-kind.md)):
every document shows the document fields by the document kind's. A field is
a defined property or relationship type — a name with no definition belongs
to no shape — named once in a shape; a collection's `contains` is its
membership, never a field. Deleting a term takes it out of every shape that
named it.

**What a node is offered.** A node is offered the fields of every class it
has, of each of their ancestors and of its kind of body: each class it
states, in the order of their names, its own shape before its ancestors',
nearest first; then each class it has by a domain or a range, the same way;
and then its kind of body's. A field several shapes name is
offered once, where it is first met, with the strictest of them — required
if one requires it, the lowest maximum. An invoice under report shows the
invoice fields and the report's; a document shows the document fields
whatever its classes. With more than one shape contributing, the fields are
captioned by the class or kind of body each comes from.

**What falls short.** A node that lacks a required field, or holds more
values than a field allows, is saved all the same; a shape never refuses a
save. What falls short is reported with the node to whoever may change it,
from what they may read ([authorization.md](authorization.md#what-a-statement-rests-on)):
a property's distinct values, a relationship's nodes, a value or a node they
may not read counting as absent. The editor shows the report above the
fields, updated as a value is typed; agents read it with `get_node_fields`
([mcp.md](mcp.md)). Changing a shape changes what is offered and reported
from then on; it changes no node and deletes no value.

**In the editor.** A shape's properties are *presets over the existing
property mechanisms*, not a third store: each becomes a slot — a field
prefilled from the node's page-wide value when one is set, blank otherwise
(`classPropertySlots` in `src/lib/features/semantic/classFields.ts`) — shown
in a collapsed **Fields** section of the properties dialog, right under the
class selector and above the content-derived and page-wide lists, a
required one marked. Collapsed, because marking a property in the content is
the preferred way and a shape may name many. A property the content already
asserts through a semantic mark (`{{{name:value}}}`) is content-derived and
gets no slot: content has priority. If a stale page-wide value exists for
such a property, the content entry shows a warning with the page-wide value
and a button to remove it; nothing is dropped automatically. A relationship
field lists the nodes it leads to and is stated elsewhere — by a link in a
page's content, or by an agent. Changing a node's classes never deletes
values: former slots become ordinary page-wide entries again. The document
and collection editors show the same fields as a form in their canvas, and
their dialog hides them so they never appear twice. A field's description,
when it has one, is its hint where it is edited — `documents:source`, for
instance, says it is the bibliographic source and not the document's link.
A class with an empty shape is a pure type — useful for querying alone.

**Editing a shape.** Settings → Semantic schema → Classes opens a class's
shape from its row (Fields), and below the classes, the shapes of the three
kinds of body: the fields in order, moved by their handle, each with
Required and At most, added by searching the defined properties and
relationship types. The shapes are schema, edited under `class:manage`.

### Querying by class

The class is an **intrinsic query condition** (`classId`, next to
`body`/`spaceId`/`createdBy` — see
[dynamic-rendering.md](dynamic-rendering.md)), available wherever a node
filter is: the query builder's field conditions, the GraphQL `nodes` and
`traverse` queries, and the MCP tools. It matches a node when **one of its
classes** does: those it states (`node_class_statements`) and, unless the
query asks for what is stated alone, those it has by a domain or a range
that infers ([Inference](#inference)). Carrying a shape's properties gives no
class; a property gives one only where its domain is declared to infer.
The builder shows class names (the picker lists every class as an indented
tree, since classes are global vocabulary); the stored value is the class
id, so a filter in a query block survives a class being renamed. The
`nodeClasses` GraphQL query (and the MCP `schema` catalogue) resolve names
to ids for API clients and expose each class's `parentId`. In the other
direction, every query result in the API and the agents' tools carries its
node's `classes` — each with its id, slug and name, those it states in the
order of their names, then those it is of by inference, marked inferred with
what each follows from. A label that is rendered — a query block's class
label and its template's `class` mapping source, their names joined by a
comma and empty for a node with none (see
[dynamic-rendering.md](dynamic-rendering.md#authoring-the-query-builder)), a
search card, the graph's colours — names the classes a node states and those
it has by a domain or a range, unmarked, and leaves out a class it is of only
by being above another.

The class condition is **polymorphic by default** (RDFS subclass
entailment): "is a X" matches X and every class below it. The opt-out is the
condition's `classMatch` (`IS_A`, the default and therefore never stored, or
`EXACT`), shown in the builder as "incl. subclasses" / "exactly":

| Operator | Reads as | `IS_A` (default) | `EXACT` |
|---|---|---|---|
| `EQ` | is a X | one of its classes is X or a subclass of X | one of its classes is precisely X |
| `NEQ` | is not a X | none of its classes is in X's subtree | none of its classes is X |
| `IN` | is any of X, Y | one of its classes is in the union of their subtrees | one of its classes is one of them |
| `EXISTS` | has a class | it has one at all | — |
| `NOT_EXISTS` | has no class | it has none | — |

What a node holds is no class: "every page" is a condition on `body`
(`EQ page`), and "a page with no class" that condition beside `NOT_EXISTS`.
Subtree expansion is a
recursive query over `node_classes` (a tiny, indexed table), exact in every
process. A class condition composes with property, link and other intrinsic
conditions like any other leaf, and has no effect on visibility: the
viewer's permissions are applied outside the filter tree, so a class filter
only narrows what the viewer could read anyway. Sorting or grouping by class
is not offered (filter-only): a node's classes are a set, so an ordering by
`classId` is refused.

### Documents are a consumer, not a special case

Document metadata (author, source, description, abstract) is the
`documents` vocabulary's properties, which the document kind of body's shape
offers every document. It reaches the document editor and read view through
exactly the shapes above: a new document, uploaded or linked
([documents.md](documents.md)), has no class, and an editor may give it
classes (say, an invoice and a report), each with its own shape. Nothing in
the field-rendering path knows about documents. The page and collection
kinds have empty shapes until a schema manager gives them fields.

### Tags coexist

Tags and classes are different things and both stay:

| | Tag | Class |
|---|---|---|
| Who defines it | anyone, ad hoc | admins |
| Cardinality | many per node, or none | many per node, or none |
| Implies structure | no | yes (a shape, a place in the hierarchy) |
| Purpose | informal, cross-cutting labels ("interesting", "2024") | explicit typing |

### Querying by tag

A tag is a query condition wherever a node filter is (the query builder's
Tags source, the GraphQL `nodes`/`traverse` queries, the MCP tools), as a
`tag` leaf next to `property`, `edge` and `intrinsic`. Because a node
carries many tags and the vocabulary is open, the operators are set
predicates, not comparisons:

| Operator | Reads as | Takes |
|---|---|---|
| `HAS` | carries the tag | `value` |
| `HAS_ANY` | carries at least one of | `values` |
| `HAS_ALL` | carries every one of | `values` |
| `HAS_NONE` | carries none of | `values` |

Matching is case-insensitive on both sides — the tag editor already treats
"Foo" and "foo" as the same tag on one node, so a query does too. A tag
condition composes with every other leaf under `and`/`or` and, like the
class condition, has no effect on visibility: the viewer's permissions are
applied outside the filter tree. The `tags` GraphQL query (and the MCP
`list_tags` tool, and the `schema` tool's appended catalogue) list the tags
on the nodes the caller may read, each with how many of those carry it —
which is what the builder's and the editor's autocomplete offer. A tag only
content hidden from the caller carries is neither named nor counted. Sorting
or grouping by tag is not offered.

### Overview pages emerge from queries

There is no separate "category page" concept. A MediaWiki-style overview of
everything in a class is a page with a query block filtering by that class.
A class may optionally point at such a page (`overview_node_id`,
`on delete set null`) purely as a convenience link — sugar over the query
mechanism, not a primitive of its own.

## Inference

What a node is and holds is more than what is stated of it: owlgraph infers
by **subclass**, by a **term's parent**, by an **inverse name** and by a
**domain or range** declared to infer
([decision 0021](../adr/0021-the-semantic-layer-follows-rdfs-and-owl-and-a-class-has-a-shape.md)).
Inference happens when a query runs
(`src/lib/features/semantic/inference.server.ts`): each expansion is a
recursive rewrite of the query over the schema's small tables, and nothing
inferred is stored. A change to the schema — a class's or a term's parent,
an inverse name, a domain, a range — changes what follows at the next read,
with no node touched, and removing a statement removes at once whatever
followed from it alone.

- **By subclass.** A node of a class is also of each of the class's
  ancestors. A class condition finds the nodes of its subclasses
  ([Querying by class](#querying-by-class)), and a node's classes are those
  it states and, after them, those it is of by inference, each marked
  inferred with what it follows from: here, the class below it.
- **By a term's parent.** A value stated with a property counts as a value
  of each of the property's ancestors, and a relationship stated with a type
  as one of each of the type's ancestors: a condition on `date` finds a
  `deadline`, a step along `related` walks a `cites` edge.
- **By an inverse name.** A relationship asked for by its type's inverse
  name is the type's edge read from its other end: from the book,
  `authored-by` finds the writer from whom `authored` finds the book. The
  types below that type read backwards under it too.
- **By a domain or a range.** A node that has a value of a property whose
  domain infers a class — or of a property below it — is of that class; so
  is a node that starts a relationship whose type's domain infers one, or
  ends one whose type's range does, a type below it included. A property on
  an edge gives no class, and neither does a suggestion. The class's
  ancestors follow by subclass, and its grounds name the property, or the
  relationship type with the end the node is at.

**It counts wherever a statement does** — in a condition, a traversal step,
a count, a node's classes and relationships, and a shape: a node is offered
the fields of the classes it is of by inference, and a value of a property
below a field's property fills that field. Every answer says which is
which: in the API and the agents' tools a node's classes carry `inferred`
and `inferredFrom`, and its relationships `inferred`, with each statement
saying the type it was made with (`statedAs`) and whether it is read
backwards. On a node's page an inferred class is a neutral badge and an
inferred relationship is marked "inferred".

**What a query costs.** A condition on a class asks whether a node is among
one set of the class's nodes — those that state it and those that have it by
a domain or a range — built once from the matching statements, never a check
per node; a part whose terms infer nothing is skipped, and each walk over
the terms runs once per query. The app's connections run without JIT
compilation ([decision 0031](../adr/0031-the-apps-database-connections-run-without-jit.md)), and spec 006
holds a query with inference to a budget
([criterion 38](../features/006-semantic-layer.md#acceptance-criteria)).

**Stated alone.** The GraphQL `nodes` and `traverse` queries and the MCP
`traverse` and `get_relationships` tools take `inference: false` (default
`true`): a condition or a step then finds what is stated with the very term
it names, a class condition only the nodes that state the class itself, a
node's classes are those it states, and an inverse name finds nothing —
reading an edge backwards is itself an inference. A name is checked all the same: one
that names no term is refused either way.

**For the viewer.** Inference reads only what the viewer may read. A
relationship inferred from a stated one rests on the nodes that statement
rests on ([authorization.md](authorization.md#what-a-statement-rests-on)); a
class from a domain or a range rests on the value or the relationship it
follows from — the node at the relationship's other end and the body that
stated it — and a class above another on what that one rests on. A node that
is of a class only by the range of a relationship from a node the viewer may
not read is not of that class for them in any answer: not shown, not
matched, not counted, its fields not offered.

## Labels

Every vocabulary, property definition, class and relationship type has an
identifier (prefix, name, slug) and human-readable names — a label, a
description, and for a relationship type an inverse label. The names are
localized text, one string per language, resolved for the viewer by one
fallback chain; the identifier never changes with the language, so queries,
mappings and marks never depend on a label ([languages.md](languages.md)).

## Naming

"Class" is the user-facing term. In code the identifiers are `nodeClass` /
`nodeClassIds` / `node_classes` (never a bare `class`), to stay clear of the
CSS/JS keyword. A node's kind of body is its `body` in code, in the API and
in stored filters (`BodyKind`), never its `type`: RDF keeps that word for a
node's classes. The interface calls it the node's "Kind" ("Art").

## Related pages

- [architecture/overview.md](overview.md) — the node model this hierarchy classifies.
- [routing.md](routing.md) — how the kind of body drives dispatch.
- [authorization.md](authorization.md) — `class:manage` and why assignment is a plain write.
- [dynamic-rendering.md](dynamic-rendering.md) — how queries read properties and relationships.
- [languages.md](languages.md) — schema labels as localized text.
