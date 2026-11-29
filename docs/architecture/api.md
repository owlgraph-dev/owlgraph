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
drift. Each feature declares its endpoints beside its handlers; the version's
list (`src/lib/shell/api/endpoints.ts`) is pinned to the routes under
`src/routes/api/v1/` by a test, both ways.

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
