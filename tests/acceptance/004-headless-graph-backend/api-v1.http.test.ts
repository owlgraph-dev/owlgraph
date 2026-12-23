// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { JSDOM } from 'jsdom';
import { afterAll, describe, expect, it } from 'vitest';
import { createApiToken, createUser, listApiTokens, revokeApiToken, setUserActive, setUserRole } from '#lib/features/auth/server.ts';
import { ORIGIN, call, cookieFor, startApp, type CallOptions, type ServedApp } from '#tests/integration/http.ts';
import { userOf } from '#tests/integration/users.ts';

// The public API's frame: its credentials, its origins, its version and its
// description (docs/features/004-headless-graph-backend.md, criteria 3, 4, 6,
// 17, 18 and 21; docs/architecture/api.md).

const ALLOWED = 'https://client.example.org';
// Read per request: set before the first.
process.env.API_ALLOWED_ORIGINS = `${ALLOWED}, https://second-client.example.org`;

const app = await startApp();

const ROUTES = resolve(import.meta.dirname, '..', '..', '..', 'src', 'routes', 'api', 'v1');
const PASSWORD = 'e2e-seed-password';

interface Description {
  info: Record<string, unknown>;
  servers: unknown;
  paths: Record<string, Record<string, unknown>>;
}

/** Each served method under /api/v1/, as `METHOD /path`, read from the route files. */
function servedOperations(): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : name === '+server.ts' ? [full] : [];
    });
  return walk(ROUTES).flatMap((file) => {
    const path = '/' + relative(ROUTES, file.slice(0, -`${sep}+server.ts`.length)).split(sep).map((part) => part.replace(/^\[(.+)\]$/, '{$1}')).join('/');
    const methods = [...readFileSync(file, 'utf8').matchAll(/\b(GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
    return [...new Set(methods)].map((method) => `${method} ${path}`);
  });
}

describe.skipIf(app.skipped)('the public API’s first version', () => {
  const served = app as ServedApp;
  afterAll(() => served.close());

  const me = (opts: CallOptions & { token?: string } = {}) => {
    const { token, headers, ...rest } = opts;
    return call(served, '/api/v1/me', { ...rest, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
  };
  const description = async (from: string): Promise<Description> => (await call(served, '/api/v1/openapi.json', { from })).json() as Promise<Description>;

  it('004.3 a token acts as the person who made it — their role as it is now — and not once they may no longer sign in or the token is revoked', async () => {
    const from = '198.51.100.31';
    for (const role of ['admin', 'editorA', 'viewer'] as const) {
      const person = await userOf(role);
      const { token } = await createApiToken(person.id, `API v1 ${role}`);
      const res = await me({ token, from });
      expect(res.status, role).toBe(200);
      expect(await res.json(), role).toEqual({ id: person.id, name: person.name, role: person.role });
    }

    const person = await createUser({ email: 'api-v1-person@test', name: 'API person', password: PASSWORD, role: 'viewer' });
    const { token } = await createApiToken(person.id, 'API v1 person');
    expect(((await (await me({ token, from })).json()) as { role: string }).role).toBe('viewer');
    await setUserRole(person.id, 'editor');
    expect(((await (await me({ token, from })).json()) as { role: string }).role).toBe('editor');
    await setUserActive(person.id, false);
    expect((await me({ token, from })).status).toBe(401);
    await setUserActive(person.id, true);
    expect((await me({ token, from })).status).toBe(200);
    const [made] = await listApiTokens(person.id);
    await revokeApiToken(made.id, person.id);
    expect((await me({ token, from })).status).toBe(401);
  });

  it('004.4 a request with no token, or with a token that names nobody, is refused with the API’s error body', async () => {
    const from = '198.51.100.41';
    const { token: expired } = await createApiToken((await userOf('editorA')).id, 'API v1 expired', -1);
    for (const [label, headers] of [
      ['no token', {}],
      ['a token no one made', { authorization: 'Bearer cms_nobody' }],
      ['an expired token', { authorization: `Bearer ${expired}` }],
      ['no bearer token at all', { authorization: 'Basic dXNlcjpwYXNz' }],
    ] as const) {
      const res = await me({ from, headers });
      expect(res.status, label).toBe(401);
      expect(res.headers.get('www-authenticate'), label).toBe('Bearer');
      expect(res.headers.get('content-type'), label).toMatch(/^application\/json/);
      expect(await res.json(), label).toEqual({ error: { code: 'unauthorized', message: expect.any(String) } });
    }
  });

  it('004.6 a browser on an allowed origin calls with a token, any other origin is refused, and no other origin is sent a session’s authority', async () => {
    const from = '198.51.100.61';
    const { token } = await createApiToken((await userOf('viewer')).id, 'API v1 browser');

    const preflight = await call(served, '/api/v1/me', {
      from,
      method: 'OPTIONS',
      headers: { origin: ALLOWED, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(ALLOWED);
    expect(preflight.headers.get('access-control-allow-headers')).toMatch(/authorization/);
    expect(preflight.headers.get('access-control-allow-credentials')).toBeNull();
    const allowed = await me({ token, from, headers: { origin: ALLOWED } });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(ALLOWED);
    expect(allowed.headers.get('access-control-allow-credentials')).toBeNull();

    // Another origin is refused, with a token or without, and handed nothing its page may read.
    for (const [label, opts] of [
      ['a call', { headers: { origin: 'https://elsewhere.example.net' } }],
      ['a call with a token', { token, headers: { origin: 'https://elsewhere.example.net' } }],
      ['a preflight', { method: 'OPTIONS', headers: { origin: 'https://elsewhere.example.net', 'access-control-request-method': 'GET' } }],
    ] as const) {
      const res = await me({ from, ...opts });
      expect(res.status, label).toBe(403);
      expect(((await res.json()) as { error: { code: string } }).error.code, label).toBe('origin_not_allowed');
      expect(res.headers.get('access-control-allow-origin'), label).toBeNull();
    }

    // A session counts from the app's own pages alone.
    const cookie = await cookieFor('viewer');
    expect((await me({ from, cookie })).status).toBe(200);
    expect((await me({ from, cookie, headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin' } })).status).toBe(200);
    for (const [label, headers] of [
      ['from an allowed origin', { origin: ALLOWED, 'sec-fetch-site': 'cross-site' }],
      ['by another site’s link', { 'sec-fetch-site': 'cross-site' }],
      ['from a neighbouring site', { 'sec-fetch-site': 'same-site' }],
    ] as const) {
      const res = await me({ from, cookie, headers });
      expect(res.status, label).toBe(401);
      expect(res.headers.get('access-control-allow-credentials'), label).toBeNull();
    }
  });

  it('004.17 the version is part of the address: its endpoints and its description answer under it, and a version it does not serve is not found', async () => {
    const from = '198.51.100.71';
    const doc = await description(from);
    expect(doc.servers).toEqual([{ url: '/api/v1' }]);
    expect(doc.info.version).toBe('v1');
    for (const path of ['/api/v2/me', '/api/v2/openapi.json', '/api/v0/me']) {
      const unknown = await call(served, path, { from });
      expect(unknown.status, path).toBe(404);
      expect(((await unknown.json()) as { error: { code: string } }).error.code, path).toBe('not_found');
    }
  });

  it('004.18 the description names every endpoint the version serves, and a request it does not allow is refused, naming what is wrong', async () => {
    const from = '198.51.100.81';
    const doc = await description(from);
    const described = Object.entries(doc.paths).flatMap(([path, operations]) => Object.keys(operations).map((method) => `${method.toUpperCase()} ${path}`));
    expect(described.sort()).toEqual(servedOperations().sort());

    const { token } = await createApiToken((await userOf('viewer')).id, 'API v1 refusals');
    const unknownParameter = await call(served, '/api/v1/me?verbose=1', { from, headers: { authorization: `Bearer ${token}` } });
    expect(unknownParameter.status).toBe(400);
    expect(((await unknownParameter.json()) as { error: unknown }).error).toMatchObject({ code: 'invalid_request', field: 'verbose' });
    // A body out of shape, or not sent as JSON, names what is wrong.
    const { token: writer } = await createApiToken((await userOf('editorA')).id, 'API v1 body refusals');
    const writing = { authorization: `Bearer ${writer}` };
    const wrongBody = await call(served, '/api/v1/nodes', { from, json: { title: 'Out of shape', tags: [1] }, headers: writing });
    expect(wrongBody.status).toBe(400);
    expect(((await wrongBody.json()) as { error: unknown }).error).toMatchObject({ code: 'invalid_request', field: 'tags.0' });
    const notJson = await call(served, '/api/v1/nodes', { from, method: 'POST', body: 'title=x', headers: { ...writing, 'content-type': 'application/x-www-form-urlencoded' } });
    expect(notJson.status).toBe(415);
    expect(((await notJson.json()) as { error: { code: string } }).error.code).toBe('json_required');
    const wrongMethod = await me({ token, from, method: 'DELETE' });
    expect(wrongMethod.status).toBe(405);
    expect(((await wrongMethod.json()) as { error: { code: string } }).error.code).toBe('method_not_allowed');
    expect(wrongMethod.headers.get('allow')).toMatch(/\bGET\b/);
  });

  it('004.21 the description names the release and the source of the version it runs, as the About page does', async () => {
    const from = '198.51.100.91';
    const { info } = (await description(from)) as unknown as { info: { 'x-owlgraph-release': string; 'x-owlgraph-source': { url: string; revision: string | null } } };
    const about = new JSDOM(await (await call(served, '/-/about', { from })).text()).window.document;
    expect(about.body.textContent).toContain(info['x-owlgraph-release']);
    expect([...about.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain(info['x-owlgraph-source'].url);
    if (info['x-owlgraph-source'].revision) expect(about.body.textContent).toContain(info['x-owlgraph-source'].revision);
  });
});
