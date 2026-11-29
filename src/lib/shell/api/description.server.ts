// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter for GET /api/v1/openapi.json, re-exported by
// src/routes/api/v1/openapi.json/+server.ts: the first version's description,
// public, naming the release and the source that serve it
// (docs/features/004-headless-graph-backend.md, criteria 18 and 21).
import { apiHandler, describeApi } from '#lib/platform/apiEndpoint.server.ts';
import { appVersion } from '#lib/platform/logger.server.ts';
import { sourceHref, sourceInfo } from '#lib/platform/source.server.ts';
import { API_V1_ENDPOINTS, descriptionEndpoint } from './endpoints';

/** The description as this process serves it: built once, its release and source fixed for the process. */
let built: ReturnType<typeof describeApi> | null = null;
export function apiV1Description(): ReturnType<typeof describeApi> {
  if (!built) {
    const source = sourceInfo();
    built = describeApi('v1', API_V1_ENDPOINTS, {
      release: appVersion(),
      source: { url: sourceHref(source), revision: source.revision === 'dev' ? null : source.revision },
    });
  }
  return built;
}

export const GET = apiHandler(descriptionEndpoint, () => apiV1Description());
