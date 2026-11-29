// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { afterAll, describe, expect, it } from 'vitest';
import { createApiToken, createUser } from '#lib/features/auth/server.ts';
import { call, cookieFor, startApp, type ServedApp } from '#tests/integration/http.ts';

// The public API's limits (gate.server.ts): per client address until a
// credential is known, then per person. This file's app has limiters of its own.

const app = await startApp();

describe.skipIf(app.skipped)('the public API’s limits', () => {
  const served = app as ServedApp;
  afterAll(() => served.close());

  const me = (from: string, headers: Record<string, string> = {}) => call(served, '/api/v1/me', { from, headers });

  it('allow 30 requests a minute from an address before a credential is known, a token’s lookup included', async () => {
    const from = '203.0.113.10';
    for (let i = 0; i < 30; i++) expect((await me(from, { authorization: 'Bearer cms_guess' })).status, `request ${i + 1}`).toBe(401);
    const limited = await me(from, { authorization: 'Bearer cms_guess' });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
    expect(((await limited.json()) as { error: { code: string } }).error.code).toBe('rate_limited');
    // Another address is counted on its own.
    expect((await me('203.0.113.11', { authorization: 'Bearer cms_guess' })).status).toBe(401);
  });

  it('allow 60 requests a minute for a person’s tokens, from wherever they come', async () => {
    const person = await createUser({ email: 'api-limit@test', name: 'Limited', password: 'e2e-seed-password', role: 'viewer' });
    const { token } = await createApiToken(person.id, 'limited');
    const authorization = `Bearer ${token}`;
    let answered = 0;
    // Three addresses, so the per-address limit is never what stops it.
    for (let i = 0; i < 60; i++) {
      const res = await me(`203.0.113.${20 + (i % 3)}`, { authorization });
      if (res.status === 200) answered++;
    }
    expect(answered).toBe(60);
    const limited = await me('203.0.113.23', { authorization });
    expect(limited.status).toBe(429);
  });

  it('leave the app’s own signed-in requests as they are', async () => {
    const from = '203.0.113.30';
    const cookie = await cookieFor('viewer');
    for (let i = 0; i < 35; i++) expect((await call(served, '/api/v1/me', { from, cookie })).status, `request ${i + 1}`).toBe(200);
  });
});
