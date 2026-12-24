# The public API

owlgraph's public API is versioned HTTP under `/api/<version>/`
([decision 0029](../adr/0029-the-public-api-writes-through-rest-and-queries-through-graphql.md),
[decision 0032](../adr/0032-the-public-api-runs-in-the-app.md)). Its first
version answers at `/api/v1/`, in the app's own process: the app's hooks
check a request's origin, credential and rate before its route
(`src/lib/shell/api/gate.server.ts`), and a headless instance serves it from
the same image. What the version holds is what its description lists.

## Versions

A version is part of the address. Within it a change only adds: an
endpoint, an optional input, a field in an answer, a code for a new case.
Removing or renaming one of these, changing what it means or requiring a new
input is a new version, and the one before keeps answering until the next
major release of owlgraph. That promise holds from the release that declares
a version stable; until then the version may still change while its
endpoints are added. An address under a version the instance does not serve
is not found.

## Endpoints and the description

An endpoint is declared once (`src/lib/platform/apiEndpoint.server.ts`): its
method, its address within the version, its name, whether it answers without
a credential, the shapes that check its address, its query and its JSON
body, the shape of its answer and the codes it refuses with. Its handler is
made from that declaration, and so is the description, so the two cannot
drift. Each feature declares its endpoints beside its handlers, and an
endpoint that draws on several features is declared in the shell, which
composes them (`src/lib/shell/api/`). The version's list
(`src/lib/shell/api/endpoints.ts`) is pinned to the routes under
`src/routes/api/v1/` by a test, both ways. An endpoint that makes something
answers `201`, and one with nothing to answer `204`.

**The description** answers at `/api/v1/openapi.json` without a credential:
an OpenAPI 3.1 document of every endpoint — its parameters, its body, its
answer, its credential and its refusals — the error body and the bearer
scheme. It names the release that answers and where its source is
(`x-owlgraph-release`, `x-owlgraph-source`), as the About page does
([deployment.md](../guides/deployment.md#source-code-for-network-users)).

**A request the description does not allow is refused**, with the API's error
body ([routing.md](routing.md#errors)) naming what is wrong: a query
parameter it does not declare, one given twice or out of shape
(`invalid_request` with its `field`), a body that is not sent as JSON
(`json_required`), is not JSON (`invalid_json`) or is not of the shape
(`invalid_request`, the field's path), a method the address does not take
(`method_not_allowed`, with `Allow`). A body's unknown fields are ignored, so
a client written for a later minor change still works.

`GET /api/v1/me` answers who the credential acts as: the person's id, name
and role.

## Nodes

Every node has one address, whatever its body: `/api/v1/nodes/{id}`
(`src/lib/shell/api/nodeEndpoints.server.ts`), and every node reads the same
way.

- **`GET /nodes/{id}`** answers the node: its id and IRI, its kind of body
  (`null` for a node without one), its title, slug and address, its space and
  language, its visibility — its own, `null` when it inherits its space's,
  and the one in effect — when it was made and by whom, its classes, its
  values, its tags and its relationships. A class is named by its name, with
  its IRI and label, and is stated or inferred; an inferred one says what it
  follows from. A value is named by its property's full name
  (`prefix:name`), with its IRI. The relationships are those stated with a
  type, in each direction: the first 50 each way, with how many there are.
  Each statement says where it comes from: stated directly, or by the body
  of a node, and which ([semantic-layer.md](semantic-layer.md)). Who the node
  is shared with is answered to whoever may change it, alone.
- **`POST /nodes`** makes a node without a body — its title, and if given its
  slug, space, language, visibility, classes, values and tags — and answers
  it (`201`). A node with a body is made where its kind of body is.
- **`PATCH /nodes/{id}`** changes its title and slug, its space, its
  visibility and language, who it is shared with, its classes, the values it
  states directly and its tags. Each field given replaces what it was, and a
  change is made whole or not at all: one field refused leaves every other as
  it was. Changing its classes deletes no value, and what its body states is
  changed through the body. A body's own settings are changed where its kind
  of body is. It answers the node as it now is.
- **`DELETE /nodes/{id}`** deletes the node, its body and what it states
  (`204`). The site's home page is refused (`home_page`).
- **`GET /nodes/{id}/body`** answers the body rendered for the caller, as
  `get_page_html` renders a page for an agent ([mcp.md](mcp.md)): HTML with
  no scripts and no plugin's service read live, and the stylesheet its
  `data-b` attributes point into. A document or a collection is rendered as a
  page shows it where it embeds it. With it come the values and relationships the
  body states. How a body is stored is not part of the answer. A node without
  a body answers `no_body`.

**The app is a client of these endpoints**: its editor changes and deletes
every node here. What stays at the address of a kind of body is that body's
own — a page's content and content scheme, a document's file and its
dismissed language suggestion, a collection's members — and the share links.
A page's or a document's address refuses a node's field (`invalid_request`,
naming it); a collection's address takes no change.

**A node the caller may not read is not found** on every method, in the same
words as an id no node has. One they may read but not change is `forbidden`,
and making a node takes the right to write pages
([authorization.md](authorization.md)). What rests on a node they may not
read is left out of what another node answers — a relationship with it, a
value its body states — and out of its counts.

## Relationships

A relationship stated with a type has one address: the node it starts at,
its type and the node it leads to,
`/api/v1/nodes/{id}/relationships/{type}/{targetId}`
(`src/lib/shell/api/relationshipEndpoints.server.ts`). The type is named by
its own name; an inverse name is none, and a relationship read from its
other end is read at the node it starts at. A node's answer lists the first
50 each way; the rest are the queries' ([dynamic-rendering.md](dynamic-rendering.md#the-graphql-api)).

- **`GET`** answers it once, as a node's answer lists it: its type with its
  IRI and label, the node it leads to, and each statement of it — stated
  directly, or by the body of a node, and which
  ([semantic-layer.md](semantic-layer.md#where-a-statement-comes-from)) —
  with the values each gives. A relationship nothing states, or none the
  caller may read, is `relationship_not_found`.
- **`PUT`** states it directly, from a node the caller may change to a node
  they may read, with its values (`properties`), and answers it as it now
  is. Stated again, its values replace those it had. A value under a name
  with no definition is text, as anywhere
  ([semantic-layer.md](semantic-layer.md#vocabularies)); one under
  `parameter`, a template's, is dropped. A collection's membership
  (`contains`) is changed through the collection
  (`relationship_type_reserved`).
- **`DELETE`** removes its direct statement (`204`).

**What a body states changes through the body.** Saving a body never
changes a relationship stated directly, and removing a relationship directly
never changes a body: what a body states of it stays beside it. Removing one
only a body states is refused (`409`, `stated_by_body`), with the body's
`origin`.

**The address is checked as a node's is**: a node it starts at that the
caller may not read is not found, one they may read but not change is
`forbidden`, and a node it leads to that they may not read is
`target_not_found`, as one there is not. A type there is not is
`relationship_type_not_found`, and a node is not related to itself
(`self_relationship`).

## Credentials

**A bearer token** — one a person made under Settings → API tokens, the
token the agents' server takes ([mcp.md](mcp.md)) — acts as that person in
full: their role as it is now and their access to each node, as in the app
([authorization.md](authorization.md)). A token that is unknown, expired or
revoked, or whose person may no longer sign in, names nobody.

**Without a token, the session counts only for the app's own pages**: a
request with no `Origin`, or the app's own, and no `Sec-Fetch-Site` other
than `same-origin` or `none`. A request from another origin, another site's
link or a neighbouring site acts as nobody, whatever cookie it carries.

A request that names nobody, to an endpoint that needs someone, is answered
`401` with `unauthorized` and `WWW-Authenticate: Bearer`.

## Origins

A browser on another origin may call the API only if the operator allows
that origin (`API_ALLOWED_ORIGINS`, [deployment.md](../guides/deployment.md#the-public-apis-origins)).
Its preflight is answered, and every answer to it carries
`Access-Control-Allow-Origin` with its origin — never
`Access-Control-Allow-Credentials`, so no other origin is sent a session's
authority: such a client calls with a token. A browser on an origin not
allowed is refused (`403`, `origin_not_allowed`) with nothing its page may
read. A client that sends no `Origin` — a server, a script — is not a
browser and needs no allowing.

## Limits

Until a credential is known — a token being looked up, a request with none
— a client address may make 30 requests a minute; a person's tokens may make
60 a minute together, from wherever they come. Both are the agents' server's
numbers, in memory and per process. Over a limit the answer is `429`
(`rate_limited`) with `Retry-After`. The app's own signed-in requests are not
counted. The size of a body is the app's (`BODY_SIZE_LIMIT`,
[deployment.md](../guides/deployment.md#request-body-limit)).

## What is public

Every endpoint of a version is designated public in the Plugin Interface
([plugins.md](plugins.md#the-plugin-interface),
[decision 0014](../adr/0014-agpl-with-a-plugin-exception.md)): a client that
uses only these is a separate work.
