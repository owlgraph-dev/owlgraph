// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// Route adapter for GET /api/v1/me, re-exported by src/routes/api/v1/me/+server.ts:
// who the request's credential acts as — a person's token acts as that person
// in full, with their current role (docs/features/004-headless-graph-backend.md,
// criterion 3).
import { z } from 'zod';
import { apiHandler, defineApiEndpoint } from '#lib/platform/apiEndpoint.server.ts';
import { ROLES } from '../types';

export const endpoint = defineApiEndpoint({
  version: 'v1',
  method: 'GET',
  path: '/me',
  operationId: 'getMe',
  summary: 'Who the credential acts as',
  description: 'The person the request acts as: a token acts as the person who made it, with their role as it is now.',
  result: z.object({
    id: z.uuid(),
    name: z.string(),
    role: z.enum(ROLES as [string, ...string[]]),
  }),
});

export const GET = apiHandler(endpoint, ({ event }) => {
  // The gate let no request without a person through (src/lib/shell/api/gate.server.ts).
  const user = event.locals.user!;
  return { id: user.id, name: user.name, role: user.role };
});
