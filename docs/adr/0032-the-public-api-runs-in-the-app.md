---
status: proposed
date: 2026-11-29
---

# 0032. The public API runs in the app, takes a token or the app's own session, and is open to the origins an operator allows

## Context

[Decision 0029](0029-the-public-api-writes-through-rest-and-queries-through-graphql.md)
gives the public API its styles, its versions and its description, and makes
it the one API the app's own browser code uses. It leaves open where the API
runs, how a request proves who it acts as, how a browser on another origin
reaches it, and how a client's requests are limited.
[Spec 004](../features/004-headless-graph-backend.md) asks that a headless
instance runs from the published image, that a token acts as its person, that
an allowed origin's browser can call with a token while no other origin is
sent the session cookie's authority, and that the limits the app and the
agents' server set hold here too. Today the agents' server runs as a process
of its own and limits a request by its address before the token, then by its
person; the app's own API limits by address only, and only a few of its
routes.

## Decision

- **The API runs in the app's process**, under `/api/<version>/`. The app's
  hooks check a request's origin, its credential and its rate before its
  route.
- **A bearer token acts as the person who made it**, in full: the tokens a
  person makes under Settings, which the agents' server takes too.
  **Without one, the session counts only for the app's own pages** — a
  request whose origin is the app's, and that no other site sent. A request
  that names nobody, where someone is needed, is refused.
- **The origins whose browsers may call the API are set by the operator**,
  in the environment (`API_ALLOWED_ORIGINS`). An allowed origin's browser
  calls with a token; no answer ever lets a cookie count across origins.
  Any other origin is refused.
- **Requests are limited per client address until a credential is known,
  and per person after a token's**, with the agents' server's numbers. The
  app's own signed-in requests are not counted.
- **The description is public**, as the About page is: documentation, the
  same for everyone, holding no data.
- **A version's promise — within it a change only adds — holds from the
  release that declares it stable.** Until then the version may still change,
  while its endpoints are added; a guard that the served description keeps
  everything it held comes with the declaration.

## Consequences

- One image, one port and one set of checks: a headless instance serves the
  API as it is, and the app's browser code reaches it without crossing an
  origin.
- The app's pages and outside clients share one API, each with the
  credential that fits it: a session where the app's own page asks, a token
  everywhere else.
- A client behind a shared address is not limited by its neighbours once
  its token is known, and one busy person cannot crowd others out.
- Changing the allowed origins means a restart, as for any variable; no
  Settings page carries it.
- The limits live in memory per process, as all of the app's limits do; an
  instance run as several processes counts per process.
- Anyone can learn what an instance's API offers, as anyone can learn it
  from the source.
- A client written against a version before it is declared stable may have
  to follow a change. Declaring a version stable is a release's step, and
  from it on a breaking change is a new version.

## Alternatives considered

- **A process of its own**, as the agents' server: separate limits and
  restarts, at the price of a second service in every deployment and of the
  app's browser code calling across to it.
- **Tokens only**, the session never: the app's own pages would need a token
  of their own to use the API.
- **Limits per address only**, as the app's own API: clients behind one
  address would share one limit, and a person's token would not be limited
  by who it acts as.
- **The allowed origins in Settings**: changed without a restart, at the
  price of a table, a page and its permission.
- **A description only for a token's holder**: an outsider could not see the
  endpoints, but tools would need a token to read documentation.
- **The promise from the first release that serves a version**, kept by a
  committed copy of the description from the start: a client could rely on
  the version at once, while every change that grows it meant refreshing the
  copy by hand, before anyone could depend on it.
