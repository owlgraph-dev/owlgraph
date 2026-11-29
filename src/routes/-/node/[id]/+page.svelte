<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2026 Alexander Rensch
  This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.
-->
<!--
  A node's IRI never renders a page of its own: its load sends the reader to
  the node's address, or answers as an address no node has. The component is
  here because a page route needs one; its not-found is then the app's own.
-->
