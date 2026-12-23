# Contributing to owlgraph

Thank you for helping. This page is the short version; how the system works
is in [`docs/`](docs/), indexed in [docs/README.md](docs/README.md).

## Before you start

**Prerequisites:**

- **Node.js 26 or later** (`.nvmrc`; `npm` refuses an older one).
- **PostgreSQL 16**, reachable from your machine, with the `pgcrypto`
  extension available (any standard Postgres package or image has it): a
  Postgres of your own, or the Docker stack's, which its development layer
  publishes on your machine (below).
- **For the tests:**
  - The gate resets a database of its own on the same server. By default
    that is `postgres://user:password@localhost:5432/owlgraph_test`: a role
    `user` with password `password` that may create databases and roles. To
    use another, set `DATABASE_URL` to a database whose name contains `test`.
  - Playwright's browser: `npx playwright install --with-deps chromium`.

  [docs/guides/testing.md](docs/guides/testing.md) has the details.
- **Network on install:** `npm ci` fetches packages from npm and, to compile
  the interface messages, two inlang plugins from the jsDelivr CDN.

**Set up:**

```bash
npm ci                  # also prepares SvelteKit's types and compiles the interface messages
cp .env.example .env    # set DATABASE_URL to your Postgres
npm run db:migrate      # creates the database if missing, then runs pending migrations
npm run create-admin -- you@example.com "Your Name"   # prompts for a password
npm run dev             # the app at http://localhost:5173
npm run mcp             # the MCP server at http://localhost:3030/mcp
```

**With the stack's database:** the development layer, `docker-compose.dev.yml`,
publishes the Docker stack's Postgres on `127.0.0.1:5432`. The dev server and
the stack's app then use one database, and the tests make theirs beside it, on
the same server. In `.env`:

- uncomment the layer's `COMPOSE_FILE` line and fill in both passwords;
- give the stack's superuser a name of its own, such as
  `POSTGRES_USER=postgres`: the tests connect as `user` with the password
  `password`, which the stack's migrate refuses for its superuser;
- point `DATABASE_URL` at the stack's database as its superuser:
  `postgres://postgres:<POSTGRES_PASSWORD>@localhost:5432/owlgraph`.

Start the database before `npm run db:migrate`:

```bash
docker compose up -d postgres   # a new volume also gets the tests' role `user` (scripts/test-role.sql)
```

On a volume made before the layer, add that role once by hand:

```bash
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < scripts/test-role.sql
```

`docker compose up -d` then runs the stack's app beside the dev server, on the
same data.

**Before you start a change:**

- **Talk first about anything large.** Open an issue describing what you want
  to change and why before writing a big change; a small fix can go straight
  to a pull request.
- **Security problems** are reported privately — see [SECURITY.md](SECURITY.md).

## Making a change

- **A branch and a pull request per change.** Branch `feature/…` or `fix/…`
  from `main`. The pull request's title is a lowercase
  [Conventional Commit](https://www.conventionalcommits.org/), such as
  `feat: add subgraph export` or `fix: handle an empty class`; squash merging,
  which makes it the commit message, is recommended. Release branches, tags and how a fix reaches a release are
  in [docs/guides/branches-and-releases.md](docs/guides/branches-and-releases.md).
- **The gate is the definition of done.** `npm run gate` runs the build,
  `npm run check` (types, the architecture boundaries, the UI conventions,
  no stray `console`, the paths the docs and comments name, the licence headers), the unit and integration tests and the
  journeys against test databases it creates ([docs/guides/testing.md](docs/guides/testing.md)). It must be
  green before a pull request is merged; CI runs the same. The component tests
  and the other end-to-end specs are not in it: run the ones covering what you
  change before you push, or all of them with `npm run gate:full`.
- **Follow the rules in [AGENTS.md](AGENTS.md)** — they apply to people as much
  as to coding agents: migrations are forward-only and never edited once
  applied, authorization is enforced on the server for the current viewer,
  what reaches HTML is sanitized, and the editor and the public page render
  the same.
- **UI work** follows [docs/architecture/design-system/overview.md](docs/architecture/design-system/overview.md) and its
  procedure, [docs/guides/building-ui.md](docs/guides/building-ui.md).
- **User-visible text** goes through the message catalogues (`messages/en.json`
  and `messages/de.json`, both), never hard-coded.
- **Docs describe what is and why**, not how it got there — no changelog in
  `docs/`.

## Licence and sign-off

owlgraph is licensed under the AGPL-3.0-only with the
[plugin exception](PLUGIN-EXCEPTION.md); a contribution is accepted under the
same terms.

- **Every source file starts with the licence header.** `npm run
  license-headers` adds it to a new file; `npm run check` and CI fail a file
  without it. The script never writes into a migration: a new one carries
  the header from its first commit, before it is applied, since an applied
  migration is never edited.
- **Sign off every commit** (`git commit -s`), certifying the
  [Developer Certificate of Origin 1.1](https://developercertificate.org/):
  that you wrote the change, or otherwise have the right to submit it under
  the project's licence. A check on the pull request asks for it, and
  `git rebase --signoff main` adds a missing one to every commit of the
  branch.
- **Third-party code or assets** (an icon, a snippet) are allowed when their
  licence is compatible with the AGPL; say where they come from in
  [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). A new dependency's
  licence lands in `static/licenses.txt` through `npm run notices`, which CI
  checks is current.
- **Publishing checks.** `node scripts/check-publication.mjs` must stay
  green: no backups or generated files, secrets, personal paths or private
  addresses in what git tracks.
