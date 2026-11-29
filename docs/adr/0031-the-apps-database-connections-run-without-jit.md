---
status: proposed
date: 2026-11-29
---

# 0031. The app's database connections run without JIT compilation

## Context

Postgres compiles a query to machine code (JIT) when the planner's estimated
cost passes `jit_above_cost`, 100,000 by default, and optimises and inlines
that code above 500,000. The estimate grows with the number of rows a query
may touch, and inference makes conditions larger: each one asks for a class
with its subclasses, a term with those below it, an inverse, a domain or a
range ([decision 0021](0021-the-semantic-layer-follows-rdfs-and-owl-and-a-class-has-a-shape.md)).

On a graph of 20,000 nodes, a class condition that ran in milliseconds took
two to three seconds, nearly all of it compiling. Reshaping the condition —
one set of the class's nodes instead of a check per node — removed most of
that, yet JIT still added about a tenth of a second to a query that ran in
two milliseconds, and the threshold is crossed again as a graph grows. The
app's queries are short and paged: a list and its count, a node's page, a
traversal within its bounds. JIT speeds up long aggregates over many rows,
which the app does not run.

## Decision

The app and the agents' server open their connections with `jit` off
(`src/lib/platform/db.server.ts`). The Postgres server's configuration is
left alone: other clients, such as `psql` or a backup, keep its setting.

## Consequences

- No query pays for compiling, whatever its estimated cost: its time follows
  the work it does.
- A query that would gain from JIT gains nothing. Should one ever be added —
  a long report over many rows — it turns JIT on for its own transaction.
- A badly shaped query no longer surfaces as a compile-time cliff, only as
  its own time. [Spec 006](../features/006-semantic-layer.md) holds queries
  with inference to a budget on a graph of reference size (criterion 38), so
  such a query still shows.

## Alternatives considered

- **Keep JIT on and reshape the queries only.** Class conditions took a
  tenth to a quarter of a second on 20,000 nodes, most of it compiling, and
  would cross the optimising threshold again on larger graphs.
- **Raise the thresholds for the app's connections.** The numbers would be
  arbitrary, and growing data crosses them anyway: the cliff moves, it does
  not go.
- **Work out the inferring terms in the app before each query**, so the SQL
  holds literal values and drops what infers nothing. Estimates get better
  but still grow with the data, and every filter builder would need the
  schema first. Worth doing only if a query proves slow with JIT off.
- **Turn JIT off in the server's configuration.** It reaches every client,
  and the database an instance runs on may not be the app's alone to
  configure.
