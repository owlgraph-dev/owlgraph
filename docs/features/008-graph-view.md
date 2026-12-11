---
status: draft
issue:
adrs: ['0002', '0004', '0024', '0033']
updated: 2026-12-01
---

# 008. Graph view

## Problem

A knowledge base is more than its pages: what makes it one is how its nodes
relate. A reader needs to see that, both the whole of it, to find their way and
spot what stands apart, and the part around the page they are on, to see where
to go next. Whoever runs the site wants the graph to look like the site from a
visitor's first look, while a reader who prefers another look keeps theirs.

## Scope

- **The graph view**, `/graph`, draws every node the viewer may read and the
  links between them, across the window.
- **Beside a page**, a panel draws the page's neighbourhood and leads to its
  neighbours.
- **Two views**: Standard, where structure emerges from the links alone, and
  Cluster, which groups closely linked nodes and outlines each group.
- **Exploring**: zoom, pan and drag a node; hovering shows a node's
  neighbourhood; a click keeps it in focus and opens a card about the node; a
  double-click or Enter opens it.
- **Filters** by kind of body, class, space and relationship type, and a switch
  that leaves out unconnected nodes.
- **Display**: colour by kind of body, class or space, with a legend; labels on
  zoom, always or never; node size by connections or uniform; labels on typed
  links; four forces that shape the layout.
- **The site's look.** An admin sets the look the graph starts in: the view,
  the colour, the labels, the node size, the link labels and the forces. A
  viewer's own choices win, in their browser, for what they changed, and they
  can go back to the site's look.
- **On a phone** the settings open in a sheet.

## Non-goals

- A colour chosen for each class or space.
- Grouping by class as a view.
- Changing the graph from the view: no links drawn, no nodes made.
- Graphs of thousands of nodes. The view is built for a few hundred.
- The home page's graph, its scope, its place to start and its fewer settings:
  [spec 007](007-home-page.md).
- A graph block on a page.

## Acceptance criteria

What a viewer is sent:

1. The graph holds the nodes the viewer may read, and the edges whose both ends
   and whose statement they may read. A relationship stated from two origins is
   one edge. The page is sent nothing else.
2. Filtering, colouring and the legend only narrow what the viewer was sent.

The graph view:

3. A node's shape shows its kind of body whatever it is coloured by: a page,
   and a node without a body, a circle, a document a square, a collection a
   diamond.
4. Coloured by class or by space, each category keeps its colour when a filter
   changes and in every language. A node with several classes takes the colour
   of that combination, and categories beyond the palette share one neutral
   *Other*.
5. The legend lists only what is on screen.
6. At overview zoom only the most connected nodes are labelled, and zooming in
   brings in the others. The focused node, its neighbours and the hovered node
   are always labelled. Labels can be set to show on zoom, always or never.
7. Hovering a node highlights it and its neighbours and dims the rest. A click
   keeps that focus and opens a card with the node's title, kind of body,
   classes, space, number of connections and a way to open it. Escape or a
   click on empty space clears the focus. A double-click, or Enter on a node,
   opens the node.
8. Every node can be reached by keyboard.
9. A kind filter admits only nodes with that kind of body. A class filter
   admits a node with that class or a class below it. A relationship-type filter
   admits the edges of that type and the types below it, never an untyped one.
   An edge shows only while both its ends do, and leaving out unconnected nodes
   drops every node without a visible edge.
10. While a filter is active, the graph says how many of its nodes are visible
    out of how many.
11. Switching between Standard and Cluster, or changing a filter, draws each
    node once and moves the picture into its new shape rather than scattering
    it.
12. Cluster groups the same graph the same way every time.
13. Changing a force reshapes the running layout without starting it again.
14. Filters last for the visit and are never remembered.

On a phone:

15. In a window 640 px wide or less, the settings open in a sheet. It keeps the
    focus inside, closes with Esc, its close button or a tap above it, and its
    header says how many filters are active. A filter set in it applies at once.
16. Every control in the sheet is finger-sized, and nothing in it overflows
    sideways.
17. In a wider window the settings are a panel beside the graph.

Beside a page:

18. The panel beside a page draws the page and its neighbours, the page marked,
    labels always on, with zoom and reset as its only controls. A click on a
    node opens it.
19. The panel follows the reader's colour scheme, not the page's.

The site's look:

20. A user with the permission that covers branding sets the graph's look in
    Settings → Appearance: the view, the colour, the labels, the node size, the
    link labels and the forces. Without it the section is absent and the server
    refuses every change.
21. A site that sets nothing looks as the graph view does without this
    section: Standard, coloured by kind of body, labels on zoom, size by
    connections, link labels on, the forces at their defaults.
22. A viewer who has changed nothing sees the site's look.
23. A viewer keeps what they changed, in that browser. Every setting they have
    not changed follows the site's, also after the site changes it.
24. The settings offer the viewer a way back to the site's look, which forgets
    what they changed.
25. Each change to the site's look is in the audit log, with who made it.

## Affected components

- [Graph view](../architecture/graph-view.md): the component, its chromes, its
  settings and what each browser remembers.
- [Settings](../architecture/settings.md): a section under Appearance.
- [Authorization and visibility](../architecture/authorization.md): the graph
  answered for its viewer, and the permission that covers branding.
- [Semantic layer](../architecture/semantic-layer.md): the classes and
  relationship types below another, which the filters follow.
- [Dynamic rendering](../architecture/dynamic-rendering.md): the query model
  whose terms the filters share.
- [Responsive behaviour](../architecture/responsive.md): the sheet on a phone.
- [Theming](../architecture/theming.md): the panel beside a page in the
  reader's scheme.
- [Logging](../architecture/logging.md): the audit subset.

## Decisions and constraints

- **Answered for the viewer, on the server**
  ([decision 0002](../adr/0002-authorization-is-server-enforced-and-viewer-scoped.md)).
  An edge is sent only when its ends and its statement are readable
  ([decision 0024](../adr/0024-a-statement-records-its-origin.md)).
- **The look is the site's appearance**
  ([decision 0033](../adr/0033-the-home-page-is-a-page-and-the-graph-is-one-way-to-present-it.md)),
  shared by every graph view the site shows, the home page's included.
- **What a viewer never changed is absent**
  ([decision 0004](../adr/0004-null-means-inherit.md)). A browser remembers
  only the settings its viewer changed; the rest come from the site's look,
  and what the site never set from the built-in defaults.
- **One component** draws every graph, behind a layout engine of its own; a
  consumer chooses its chrome, not a second drawing.
- **Categorical colours** come from the one validated palette, which stays
  readable for colour-vision deficiencies on the app's surfaces.
- **A few hundred nodes**, laid out in the browser. A larger graph moves the
  layout off the main thread, behind the same engine.

## Open questions

None blocks the work.

- Should the panel beside a page take the site's colour too? It colours by kind
  of body now.
- Should `/graph` offer the list of its nodes to assistive technology, as the
  home page does ([spec 007](007-home-page.md))?
- Should the site's look also say which of the settings' sections start
  folded?

## Implementation notes
