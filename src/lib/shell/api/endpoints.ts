// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Every endpoint of the public API's first version (docs/architecture/api.md):
// the description is made from this list, and endpoints.test.ts pins it to
// the routes under src/routes/api/v1/. Each feature declares its own beside
// its handler; those that draw on several features are declared in this
// folder, as the description's own is here.
import { z } from 'zod';
import { defineApiEndpoint, type ApiEndpoint } from '#lib/platform/apiEndpoint.server.ts';
import { endpoint as me } from '#lib/features/auth/routes/apiV1.me.server.ts';
import { NODE_ENDPOINTS } from './nodeEndpoints.server';
import { RELATIONSHIP_ENDPOINTS } from './relationshipEndpoints.server';

export const descriptionEndpoint = defineApiEndpoint({
  version: 'v1',
  method: 'GET',
  path: '/openapi.json',
  operationId: 'getDescription',
  public: true,
  summary: 'This description',
  description: 'The version’s machine-readable description (OpenAPI 3.1): every endpoint, its input and its answer, and the release and source that serve it.',
  result: z.record(z.string(), z.unknown()),
});

export const API_V1_ENDPOINTS: readonly ApiEndpoint[] = [descriptionEndpoint, me, ...NODE_ENDPOINTS, ...RELATIONSHIP_ENDPOINTS];
