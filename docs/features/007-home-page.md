---
status: draft
issue:
adrs: ['0002', '0004', '0007', '0011', '0030', '0033']
updated: 2026-12-01
---

# 007. Home page

## Problem

A visitor's first address is the site's root. Whoever runs the site decides
what it shows there: a page they wrote, or something sensible until they have
one.

A site whose content is a knowledge graph is best shown by the graph itself.
Its front door is then the whole window: the graph to explore, a short
introduction beside it, and one node marked as a place to start for someone
who has never seen the site. A growing site's graph soon holds more than a
first look can take in, so the site also chooses which part of it the front
door shows.

## Scope

- **A home page.** An admin chooses one page as the home page. Without one,
  or for a visitor who may not read it, `/` welcomes an anonymous visitor and
  lists the pages a signed-in user can read.
- **Two presentations.** The home page is shown as the page, `/` leading to
  its address, or as the graph, with the page as its introduction
  ([decision 0033](../adr/0033-the-home-page-is-a-page-and-the-graph-is-one-way-to-present-it.md)).
  As the page is the default.
- **The introduction** is the home page's title and content, in a panel over
  the graph's lower left corner. Folded, it shows the content up to its first
  divider; unfolded, all of it. On a narrow window it lies across the bottom,
  below the graph.
- **The graph** fills the window under the app bar, is laid out in the room the
  introduction leaves, and opens at rest, the same way on every visit. It starts
  in the site's look ([spec 008](008-graph-view.md)). The visitor explores it
  as in the graph view, with fewer settings: the view, the labels, the node
  size, and a filter by class that lists each class with its count — the
  legend too, where the graph is coloured by class. Nothing they change is kept.
- **A scope.** The site chooses which nodes the home page's graph holds, in the
  graph view's filter terms: kinds of body, classes, spaces, relationship
  types, and whether unconnected nodes are left out. Without a scope the graph
  holds every node the visitor may read.
- **A place to start.** One node can be marked, with a label beside it:
  "Start here", unless the site writes its own in its languages. Following the
  label brings the node into view and opens its card. Once a visitor has used
  it, it goes for the rest of their visit.
- **Maintained in Settings → Home page**, under the permission that covers the
  home page today: the page, the presentation, the scope, the marked node and
  its label, with the graph view's own pickers for the scope. Settings says
  when the marked node lies outside the scope.

## Non-goals

- How the graph looks, and where that is set: [spec 008](008-graph-view.md).
- The node card's content, such as a short description and a link text per
  class.
- The app bar's menu as a wide strip of columns, and a footer that folds away.
  Each changes the app's frame for every page and gets a spec of its own.
- A colour chosen for each class.
- A graph on any other page, such as a block that shows a part of the graph.
- More than one marked node, or a tour from one node to the next.
- Grouping the graph by class.
- A home page per space; [spec 003](003-space-navigation.md) gives a space
  one of its own.

## Acceptance criteria

The home page:

1. With a home page shown as the page, `/` answers a temporary redirect to the
   page's address for a visitor who may read it.
2. Without a home page, or for a visitor who may not read it, `/` names nothing
   of it, whichever presentation is chosen: an anonymous visitor gets a welcome
   with a way to sign in, a signed-in user the pages they may read.
3. On that list, a user who may create pages is offered to create one, and a
   user who may choose the home page is offered the way to that setting. Others
   get the list alone.
4. Only a page can be the home page. The server refuses any other node.
5. While a page is the home page it cannot be deleted, by any way in. The
   refusal says to choose another home page first.

The graph presentation:

6. With the graph chosen, `/` answers the graph and the introduction itself,
   without a redirect. The home page's own address shows it as a page, as
   before.
7. The introduction shows the home page's title as its heading and its content
   below, with the same blocks, links and query results the page shows the
   same visitor, and without the page's own background, widths or column
   layout. It is in the served HTML before any script runs, its heading is the
   document's main heading, and it comes before the graph in reading order.
8. Every visit starts with the introduction folded. Folded, it shows the
   content up to its first top-level divider, and never takes more than half
   the graph's height, a third in the compact chrome and the phone shell; what
   does not fit is cut and faded. A button beside the heading unfolds it when
   there is more to show, folds it again, and says which it is.
9. Unfolded, the introduction shows all of the content. Where that is taller
   than the graph's area, or than two thirds of it in the compact chrome and
   the phone shell, it scrolls inside itself.
10. Wider than the compact chrome, the introduction sits in the lower left
    corner and the graph is laid out to its right. In the compact chrome and
    the phone shell, the introduction spans the width at the bottom and the
    graph is laid out above it.
11. When the graph opens, and after the introduction is folded or unfolded, no
    node and no label lies under it. Where the visitor pans or zooms the graph
    under it, the introduction's text keeps a surface of its own, so its
    contrast stays as it is.
12. The graph is at rest when it first shows: no node moves until the visitor
    acts. The same graph in a window of the same size opens in the same
    arrangement on every visit.
13. The graph starts in the site's look. The visitor can change the view, the
    labels and the node size, and filter by class, each class listed with how
    many of its nodes are on the graph. No other setting is offered, and what
    they change is neither kept when they leave the home page nor shared with
    `/graph`.
14. A list of the graph's nodes, each a link to its node, is offered to
    assistive technology in place of the drawing.
15. When the graph holds no node the visitor may read, the introduction stands
    beside a message that says so, not beside an empty drawing.
16. The footer's links, and the offer of the source code among them, can be
    reached from the home page with a mouse, by touch and by keyboard.

The scope:

17. A node outside the scope is not on the home page's graph, nor is an edge
    with an end outside it, and the page is sent nothing of either.
18. The scope narrows what the visitor may read and never widens it. Without a
    scope, the graph holds every node the visitor may read.
19. The scope's terms mean what the graph view's filters mean: a class admits
    the classes below it, a relationship type the types below it, and leaving
    out unconnected nodes drops every node without an edge on the graph.
20. The visitor's filter narrows the scope's graph. No filter brings in a node
    outside it.

The place to start:

21. The marked node shows its label beside it and is drawn to stand out from
    the other nodes. For a visitor who asked for reduced motion, nothing about
    it moves.
22. The label reads "Start here" in the visitor's interface language unless the
    site wrote its own, which shows in the visitor's language as the site's
    other localized text does.
23. The label is a button, reached by keyboard and named for the node it leads
    to. Using it brings the node to the middle of the graph's area, focuses it
    and opens its card; for a visitor who asked for reduced motion the view
    moves there without animation.
24. Once the visitor has used the label, or chosen the marked node themselves,
    the label does not show again for the rest of their visit in that tab.
25. The label shows only while the marked node is on the graph the visitor
    sees. A visitor who may not read the node, or whose graph the scope leaves
    it out of, is sent nothing of it: not its title, not its id, not the label.
26. When the marked node is deleted, the home page has no marked node.

Maintaining it:

27. A user with the home page permission chooses the home page, the
    presentation, the scope, the marked node and its label in Settings → Home
    page. Without it the section is absent and the server refuses every change.
28. Each change to these settings is in the audit log, with who made it.

## Affected components

- [Architecture overview](../architecture/overview.md): the `site` feature,
  which owns the home page, and the shell around `/`.
- [Routing](../architecture/routing.md): `/` answering content instead of a
  redirect.
- [A request, from address to page](../architecture/request-lifecycle.md): the
  home page rendered by the reader's path outside its own route.
- [Graph view](../architecture/graph-view.md): a chrome for the home page, the
  scope applied on the server, the marked node, the arrangement that does not
  change between visits.
- [Settings](../architecture/settings.md): the Home page section.
- [Authorization and visibility](../architecture/authorization.md): the scope
  and the marked node answered for the visitor.
- [Responsive behaviour](../architecture/responsive.md): the introduction in
  the compact chrome and the phone shell.
- [Languages](../architecture/languages.md): the label as localized text.
- [Logging](../architecture/logging.md): the audit subset.
- [Blocks](../architecture/blocks/overview.md): what a divider means in the
  introduction.

## Decisions and constraints

- **The home page is a page; the graph presents it**
  ([decision 0033](../adr/0033-the-home-page-is-a-page-and-the-graph-is-one-way-to-present-it.md)).
- **Filtered on the server, for the visitor**
  ([decision 0002](../adr/0002-authorization-is-server-enforced-and-viewer-scoped.md)).
  The scope is applied where the graph is read, not in the browser, and the
  marked node is withheld from whoever may not read it or does not have it on
  their graph.
- **One render path, one style policy**
  ([decision 0011](../adr/0011-one-svelte-component-draws-a-block-everywhere.md),
  [decision 0007](../adr/0007-styles-reach-a-page-through-a-per-page-stylesheet.md)).
  The introduction is rendered by the function that renders every page for its
  reader. `/` stays under the strict style policy
  ([overview.md](../architecture/overview.md#content-security-policy)): no
  inline style, the page's rules through its stylesheet.
- **One graph component.** The home page's graph is the graph view's component
  with a chrome of its own, not a second drawing of the graph.
- **Absent means the default**
  ([decision 0004](../adr/0004-null-means-inherit.md)). The page presentation,
  no scope, no marked node and the default label are nothing stored.
- **A scope survives renames.** It names its classes, spaces and relationship
  types by what stays when one is renamed; one that is deleted drops out of it.
- **The existing breakpoints.** The narrow layout follows the compact chrome and
  the phone shell
  ([responsive.md](../architecture/responsive.md#two-kinds-of-breakpoint)),
  with no breakpoint of its own.
- **The busiest address.** `/` is what most visitors open first. A graph of a
  few hundred nodes opens at rest without holding up the first paint of the
  introduction.
- **Headless.** A headless instance answers `/` as not found, whatever is set
  ([spec 004](004-headless-graph-backend.md), criterion 1).

## Open questions

None blocks the work.

- Two addresses show the introduction's text. Should `/` name the page's own
  address to search engines as the same content, or the other way round?
- Should the marked node be marked on `/graph` too?
- Is a third of the height enough for the folded introduction on a phone, with
  the app bar at the bottom?
- Should the home page's graph lead to `/graph`, for a visitor who wants every
  setting?

## Implementation notes
