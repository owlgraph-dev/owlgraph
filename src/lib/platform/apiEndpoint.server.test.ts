// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RequestEvent } from '@sveltejs/kit';
import { apiHandler, defineApiEndpoint, describeApi } from './apiEndpoint.server';
import { CodedError } from './codedError';

const echo = defineApiEndpoint({
  version: 'v1',
  method: 'POST',
  path: '/things/{id}',
  operationId: 'postThing',
  summary: 'Echo',
  description: 'Echoes what it was given.',
  params: z.object({ id: z.uuid() }),
  query: z.object({ mode: z.enum(['a', 'b']).optional() }),
  body: z.object({ title: z.string(), tags: z.array(z.string()).optional() }),
  result: z.object({ id: z.string(), mode: z.string().nullable(), title: z.string() }),
  errors: ['forbidden'],
});
const ID = '0b4f6b8e-5d0a-4c1e-9f3a-2e7d8c9b1a60';

const handler = apiHandler(echo, ({ params, query, body }) => {
  if (body.title === 'refuse') throw new CodedError('forbidden', 'no');
  return { id: params.id, mode: query.mode ?? null, title: body.title };
});

async function call(path: string, init: { id?: string; body?: string; contentType?: string } = {}) {
  const url = new URL(`http://owlgraph.test/api/v1${path}`);
  const request = new Request(url, { method: 'POST', body: init.body, headers: init.contentType === undefined ? { 'content-type': 'application/json' } : init.contentType ? { 'content-type': init.contentType } : {} });
  const res = await handler({ url, request, params: { id: init.id ?? ID } } as unknown as RequestEvent);
  return { status: res.status, body: await res.json() };
}

describe('a declared endpoint’s handler', () => {
  it('answers what its run returns, from the address, the query and the body checked against the declaration', async () => {
    expect(await call(`/things/${ID}?mode=b`, { body: JSON.stringify({ title: 'Hello' }) })).toEqual({ status: 200, body: { id: ID, mode: 'b', title: 'Hello' } });
  });

  it('refuses a query parameter it does not declare, or one given twice, or out of shape, naming it', async () => {
    const body = JSON.stringify({ title: 'x' });
    for (const [query, field] of [['?extra=1', 'extra'], ['?mode=a&mode=b', 'mode'], ['?mode=c', 'mode']]) {
      const res = await call(`/things/${ID}${query}`, { body });
      expect(res.status, query).toBe(400);
      expect(res.body.error, query).toMatchObject({ code: 'invalid_request', field });
    }
  });

  it('refuses a body that is not JSON, not sent as JSON, or not of the shape, naming the field', async () => {
    expect((await call(`/things/${ID}`, { body: 'title=x', contentType: 'application/x-www-form-urlencoded' })).body.error.code).toBe('json_required');
    expect((await call(`/things/${ID}`, { body: '{nope' })).body.error.code).toBe('invalid_json');
    const wrong = await call(`/things/${ID}`, { body: JSON.stringify({ title: 'x', tags: [1] }) });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatchObject({ code: 'invalid_request', field: 'tags.0' });
    expect((await call(`/things/${ID}`, { body: JSON.stringify({ title: 'x', extra: true }) })).status).toBe(200);
  });

  it('answers an address out of shape as not found, and a model’s refusal in the error body', async () => {
    expect((await call('/things/nope', { id: 'nope', body: JSON.stringify({ title: 'x' }) })).body.error.code).toBe('not_found');
    expect(await call(`/things/${ID}`, { body: JSON.stringify({ title: 'refuse' }) })).toMatchObject({ status: 403, body: { error: { code: 'forbidden' } } });
  });

  it('answers with the status its declaration names: 201 with what it made, 204 with nothing', async () => {
    const event = { url: new URL('http://owlgraph.test/api/v1/made'), request: new Request('http://owlgraph.test/api/v1/made'), params: {} } as unknown as RequestEvent;
    const make = defineApiEndpoint({ version: 'v1', method: 'POST', path: '/made', operationId: 'make', summary: 'Make', description: 'Makes.', result: z.object({ ok: z.boolean() }), status: 201 });
    const made = await apiHandler(make, () => ({ ok: true }))(event);
    expect([made.status, await made.json()]).toEqual([201, { ok: true }]);
    const remove = defineApiEndpoint({ version: 'v1', method: 'DELETE', path: '/made', operationId: 'remove', summary: 'Remove', description: 'Removes.', result: z.null(), status: 204 });
    const removed = await apiHandler(remove, () => null)(event);
    expect([removed.status, await removed.text()]).toEqual([204, '']);
  });
});

describe('a version’s description', () => {
  const open = defineApiEndpoint({ version: 'v1', method: 'GET', path: '/open', operationId: 'getOpen', public: true, summary: 'Open', description: 'Open to all.', result: z.object({ ok: z.boolean() }) });
  const doc = describeApi('v1', [echo, open], { release: '9.9.9', source: { url: 'https://example.org/src', revision: null } });

  it('is OpenAPI 3.1 under the version’s address, naming the release and the source', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.servers).toEqual([{ url: '/api/v1' }]);
    expect(doc.info).toMatchObject({ version: 'v1', 'x-owlgraph-release': '9.9.9', 'x-owlgraph-source': { url: 'https://example.org/src', revision: null } });
  });

  it('describes each endpoint from its declaration: its parameters, its body, its answer, its credential and its refusals', () => {
    const post = doc.paths['/things/{id}'].post;
    expect(post.operationId).toBe('postThing');
    expect(post.security).toEqual([{ bearer: [] }]);
    expect(post.parameters).toEqual([
      expect.objectContaining({ name: 'id', in: 'path', required: true }),
      expect.objectContaining({ name: 'mode', in: 'query', required: false }),
    ]);
    expect(post.requestBody?.content['application/json'].schema).toMatchObject({ type: 'object', required: ['title'] });
    expect(post.responses['200'].content?.['application/json'].schema).toMatchObject({ type: 'object' });
    expect(Object.keys(post.responses)).toEqual(['200', '400', '401', '403', '404', '415', '429']);
    expect((post.responses as Record<string, { description: string }>)['403'].description).toBe('Refused: forbidden, origin_not_allowed.');

    const get = doc.paths['/open'].get;
    expect(get.security).toEqual([]);
    expect(Object.keys(get.responses)).toEqual(['200', '400', '403', '429']);
  });

  it('describes an endpoint that makes something as answering 201, and one that answers nothing as 204 without content', () => {
    const base = { version: 'v1', path: '/made', summary: 'Made', description: 'Made.' } as const;
    const made = defineApiEndpoint({ ...base, method: 'POST', operationId: 'make', result: z.object({ ok: z.boolean() }), status: 201 });
    const removed = defineApiEndpoint({ ...base, method: 'DELETE', operationId: 'remove', result: z.null(), status: 204 });
    const paths = describeApi('v1', [made, removed], { release: '9.9.9', source: { url: 'https://example.org/src', revision: null } }).paths['/made'];
    expect(paths.post.responses['201']).toMatchObject({ description: 'Made.', content: { 'application/json': { schema: { type: 'object' } } } });
    expect(paths.post.responses['200']).toBeUndefined();
    expect(paths.delete.responses['204']).toEqual({ description: 'Done; nothing to answer.' });
  });
});
