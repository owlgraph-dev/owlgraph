// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// An endpoint of the public API's version (docs/architecture/api.md): one
// declaration — its method, its address, the shapes that check its input and
// the shape of its answer — that both its handler and the version's
// description are made from, so the two cannot drift
// (docs/adr/0029-the-public-api-writes-through-rest-and-queries-through-graphql.md).
// A request the declaration does not allow is refused with the API's error
// body, naming what is wrong: an unknown or repeated query parameter, a body
// that is not JSON or not of the shape.
import { z } from 'zod';
import type { RequestEvent, RequestHandler } from '@sveltejs/kit';
import { apiError, apiErrorFrom, API_ERRORS, type ApiErrorCode } from './apiErrors';

export type ApiVersion = 'v1';
export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiEndpoint {
  version: ApiVersion;
  method: ApiMethod;
  /** Its address within the version, in OpenAPI's form: `/me`, `/nodes/{id}`. */
  path: string;
  /** Its name in the description; part of the contract, as the path is. */
  operationId: string;
  /** Answered without a credential. */
  public?: boolean;
  summary: string;
  description: string;
  /** The address's parameters, each a string. */
  params?: z.ZodObject;
  /** The query's parameters, each a string; any other is refused. */
  query?: z.ZodObject;
  /** The JSON body it takes. */
  body?: z.ZodType;
  /** The shape of its answer; none with status 204. */
  result: z.ZodType;
  /** 201 for an endpoint that makes something, 204 for one that answers nothing; 200 otherwise. */
  status?: 201 | 204;
  /** The codes it refuses with beyond those every endpoint may. */
  errors?: readonly ApiErrorCode[];
}

/** Declares an endpoint, its types kept for its handler. */
export function defineApiEndpoint<const E extends ApiEndpoint>(endpoint: E): E {
  return endpoint;
}

type Infer<S> = S extends z.ZodType ? z.output<S> : Record<string, never>;
type Input<E extends ApiEndpoint> = {
  event: RequestEvent;
  params: Infer<E['params']>;
  query: Infer<E['query']>;
  body: E['body'] extends z.ZodType ? z.output<E['body']> : undefined;
};
type Result<E extends ApiEndpoint> = z.input<E['result']>;

/** The field a refusal names: an unknown key, or the path of the first value out of shape. */
function fieldOf(error: z.ZodError): string | undefined {
  const issue = error.issues[0];
  if (!issue) return undefined;
  if (issue.code === 'unrecognized_keys') return issue.keys[0];
  return issue.path.length ? issue.path.map(String).join('.') : undefined;
}

const EMPTY = z.object({});

function checkQuery(endpoint: ApiEndpoint, search: URLSearchParams): { ok: true; value: unknown } | { ok: false; response: Response } {
  const raw: Record<string, string> = {};
  for (const [key, value] of search) {
    if (Object.hasOwn(raw, key)) return { ok: false, response: apiError('invalid_request', { field: key }) };
    raw[key] = value;
  }
  const parsed = (endpoint.query ?? EMPTY).strict().safeParse(raw);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, response: apiError('invalid_request', { field: fieldOf(parsed.error) }) };
}

async function checkBody(endpoint: ApiEndpoint, request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  if (!endpoint.body) return { ok: true, value: undefined };
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return { ok: false, response: apiError('json_required') };
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return { ok: false, response: apiError('invalid_json') };
  }
  const parsed = endpoint.body.safeParse(json);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, response: apiError('invalid_request', { field: fieldOf(parsed.error) }) };
}

/**
 * The route handler of a declared endpoint: its input checked against the
 * declaration, its answer as JSON, a model's refusal (a CodedError) as the
 * API's error body. Who may call it is the gate's and the endpoint's own
 * business (docs/architecture/api.md, "Credentials").
 */
export function apiHandler<const E extends ApiEndpoint>(endpoint: E, run: (input: Input<E>) => Promise<Result<E>> | Result<E>): RequestHandler {
  return async (event) => {
    const params = (endpoint.params ?? EMPTY).safeParse(event.params);
    if (!params.success) return apiError('not_found');
    const query = checkQuery(endpoint, event.url.searchParams);
    if (!query.ok) return query.response;
    const body = await checkBody(endpoint, event.request);
    if (!body.ok) return body.response;
    try {
      const result = await run({ event, params: params.data, query: query.value, body: body.value } as Input<E>);
      if (endpoint.status === 204) return new Response(null, { status: 204 });
      return Response.json(result, { status: endpoint.status ?? 200 });
    } catch (e) {
      return apiErrorFrom(e);
    }
  };
}

// --- The description -------------------------------------------------------

/** The codes every endpoint may answer with, beside its own. */
function commonCodes(endpoint: ApiEndpoint): ApiErrorCode[] {
  const codes: ApiErrorCode[] = ['invalid_request', 'origin_not_allowed', 'rate_limited'];
  if (!endpoint.public) codes.push('unauthorized');
  if (endpoint.body) codes.push('json_required', 'invalid_json');
  if (endpoint.params) codes.push('not_found');
  return codes;
}

/** A JSON Schema of a shape, as OpenAPI 3.1 takes it (its dialect is the document's). */
function schemaOf(shape: z.ZodType, io: 'input' | 'output'): Record<string, unknown> {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(shape, { target: 'draft-2020-12', io }) as Record<string, unknown>;
  return schema;
}

function parametersOf(shape: z.ZodObject | undefined, place: 'path' | 'query') {
  if (!shape) return [];
  const schema = schemaOf(shape, 'input') as { properties?: Record<string, unknown>; required?: string[] };
  return Object.entries(schema.properties ?? {}).map(([name, property]) => ({
    name,
    in: place,
    required: place === 'path' || (schema.required ?? []).includes(name),
    schema: property,
  }));
}

function operationOf(endpoint: ApiEndpoint) {
  const codes = [...new Set([...commonCodes(endpoint), ...(endpoint.errors ?? [])])];
  const byStatus = new Map<number, ApiErrorCode[]>();
  for (const code of codes) byStatus.set(API_ERRORS[code].status, [...(byStatus.get(API_ERRORS[code].status) ?? []), code]);
  const refusals = Object.fromEntries(
    [...byStatus]
      .sort(([a], [b]) => a - b)
      .map(([status, list]) => [
        String(status),
        {
          description: `Refused: ${[...list].sort().join(', ')}.`,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
        },
      ])
  );
  const answer: Record<string, { description: string; content?: { 'application/json': { schema: Record<string, unknown> } } }> =
    endpoint.status === 204
      ? { '204': { description: 'Done; nothing to answer.' } }
      : {
          [String(endpoint.status ?? 200)]: {
            description: endpoint.status === 201 ? 'Made.' : 'Answered.',
            content: { 'application/json': { schema: schemaOf(endpoint.result, 'output') } },
          },
        };
  return {
    operationId: endpoint.operationId,
    summary: endpoint.summary,
    description: endpoint.description,
    security: endpoint.public ? [] : [{ bearer: [] }],
    parameters: [...parametersOf(endpoint.params, 'path'), ...parametersOf(endpoint.query, 'query')],
    ...(endpoint.body ? { requestBody: { required: true, content: { 'application/json': { schema: schemaOf(endpoint.body, 'input') } } } } : {}),
    responses: { ...answer, ...refusals },
  };
}

export interface ApiDescriptionSource {
  /** The release that answers, as the About page names it. */
  release: string;
  /** Where the source of that release is: its address and revision. */
  source: { url: string; revision: string | null };
}

/**
 * A version's machine-readable description (OpenAPI 3.1): every endpoint it
 * declares, the error body, the bearer credential, and the release and source
 * that serve it (AGPL-3.0 §13, docs/guides/deployment.md, "Source code for
 * network users").
 */
export function describeApi(version: ApiVersion, endpoints: readonly ApiEndpoint[], running: ApiDescriptionSource) {
  const paths: Record<string, Record<string, ReturnType<typeof operationOf>>> = {};
  for (const endpoint of [...endpoints].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))) {
    paths[endpoint.path] = { ...paths[endpoint.path], [endpoint.method.toLowerCase()]: operationOf(endpoint) };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'owlgraph API',
      version,
      description:
        'The public API of an owlgraph instance. Within a version a change only adds; a change that would break a client comes as a new version, and the one before keeps answering until the next major release of owlgraph.',
      'x-owlgraph-release': running.release,
      'x-owlgraph-source': running.source,
    },
    servers: [{ url: `/api/${version}` }],
    paths,
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'A token a person made under Settings → API tokens; it acts as that person.' } },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string', description: 'What a client branches on.' },
                message: { type: 'string', description: 'One sentence for a person, in the request’s language.' },
              },
              additionalProperties: true,
            },
          },
        },
      },
    },
  };
}
