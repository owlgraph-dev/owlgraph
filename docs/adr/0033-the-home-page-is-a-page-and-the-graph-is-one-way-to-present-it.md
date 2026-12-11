---
status: proposed
date: 2026-12-01
---

# 0033. The home page is a page, and the graph is one way to present it

## Context

The site's root, `/`, shows the home page: an admin chooses one page in
Settings, and `/` leads to its address. Without one, or for a visitor who
may not read it, `/` welcomes an anonymous visitor and lists the pages a
signed-in user can read ([spec 007](../features/007-home-page.md)).

A site whose content is a knowledge graph wants the graph as its front door:
the whole window, a short introduction beside it, one node marked as the place
to start, and the rest of the graph to explore from there. The introduction
is writing — a heading and a few paragraphs with links — which its authors
change as the site grows, in the site's languages.

Writing has a home already. A page is written in the editor, kept in versions,
read and written by agents, visible by its node's rules, and rendered by one
path that the strict style policy, the per-page stylesheet and the editor's
parity are built around
([decision 0007](0007-styles-reach-a-page-through-a-per-page-stylesheet.md),
[decision 0011](0011-one-svelte-component-draws-a-block-everywhere.md)). It
arrives as server-rendered text, which a crawler, a screen reader and a
browser without scripts all read. The graph is the opposite: a surface the
size of the window, drawn and moved in the browser.

How the graph looks — its view, colours, labels, node size, forces — is each
browser's own choice today, starting from built-in defaults. A site that
presents itself through the graph wants to set that look, and a visitor who
goes from the front door to the graph view (`/graph`) expects the same graph.

## Decision

The home page stays one page, chosen in Settings. The site chooses how `/`
presents it:

- **as the page**: `/` leads to the page's own address, as it always has;
- **as the graph**: `/` shows the graph across the window, with the page as
  its introduction.

The graph's settings are split by what they are about:

- **What the home page's graph shows** — which nodes are on it at all, and
  which node is marked as the place to start — belongs to the home page's
  settings.
- **How the graph looks** — view, colour, labels, node size, forces — belongs
  to the site's appearance. It is the look every graph view of the site starts
  in, the home page's and `/graph`'s alike, and a viewer's own choice overrides
  it ([decision 0004](0004-null-means-inherit.md)).

## Consequences

- The introduction needs no editor, storage or permission of its own. Its
  authors write it as any page, with versions and agents, and it is rendered by
  the reader's path, as server-rendered text under the strict style policy.
- The page keeps its own address, where it reads as any page does.
- A page written as the introduction is written for a narrow column: its own
  background, widths and column layout do not apply there. A divider marks
  where the folded introduction ends, which gives that block a meaning on this
  one page.
- With the graph chosen, `/` answers with content instead of a redirect, so two
  addresses show the same text.
- `/graph` starts in the site's look instead of built-in defaults, and the
  look becomes an admin setting under the permission that covers branding. A
  site that sets nothing looks as it does today.
- A headless instance has no home page in either presentation
  ([decision 0030](0030-a-headless-instance-keeps-settings.md)).

## Alternatives considered

- **The introduction as a setting**: a heading and a text per language, kept
  beside the home page's other settings. Small, but a second way to write
  content, without the editor's blocks, versions, agents or links that follow
  a renamed node, and with sanitising of its own to keep right.
- **A graph block placed on a page**, the page's layout putting the text
  beside it. A block that shows a part of the graph would be worth having on
  any page, but the front door is a fixed surface the size of the window, and a
  page's canvas — its scroll, widths, gutters and the footer below it — works
  against that. The whole graph would also have to hydrate as an island inside
  the reader's render.
- **The graph view as the home page**, its introduction configured there: one
  surface fewer, but it gives the analytic view a front door's text, and the
  front door the analytic view's controls and remembered settings.
- **A look of its own for the home page's graph**: the front door could differ
  from `/graph`, but two looks drift apart, and a visitor who follows the graph
  from one to the other sees it change.
