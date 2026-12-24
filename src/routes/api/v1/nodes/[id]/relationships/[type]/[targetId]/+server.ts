// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

export {
  getRelationshipHandler as GET,
  stateRelationshipHandler as PUT,
  removeRelationshipHandler as DELETE,
} from '#lib/shell/api/relationshipEndpoints.server.ts';
