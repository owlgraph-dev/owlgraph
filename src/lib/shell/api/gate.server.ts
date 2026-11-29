// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// What a request under /api/v1/ meets before its route (docs/architecture/api.md),
// called by src/hooks.server.ts:
//
// - Origins. A browser on an origin neither the app's own nor allowed
//   (API_ALLOWED_ORIGINS) is refused; an allowed one's preflight is answered.
//   No answer ever lets a cookie count across origins.
// - Credentials. A bearer token acts as the person who made it; a token that
//   names nobody is refused. Without one, the session counts for the app's own
//   pages alone: a request from another origin, or another site's navigation,
//   acts as nobody.
// - Limits. Per client address until a credential is known — a token's
//   lookup, a request with none — and per person after a token's.
import type { RequestEvent } from '@sveltejs/kit';
import { getUserByToken, type SessionUser } from '#lib/features/auth/server.ts';
import { apiError, type ApiErrorCode } from '#lib/platform/apiErrors.ts';
import { allowedOrigins } from '#lib/platform/apiOrigins.ts';
import { logEvent } from '#lib/platform/logger.server.ts';
import { RateLimiter } from '#lib/platform/rateLimit.ts';

export const API_V1_PREFIX = '/api/v1/';

export function isApiV1(pathname: string): boolean {
  return pathname.startsWith(API_V1_PREFIX);
}

// The agents' server's numbers (src/mcp/server.ts). In memory, per process.
const preAuthLimiter = new RateLimiter(30, 60_000);
const personLimiter = new RateLimiter(60, 60_000);

const METHODS = 'GET, POST, PUT, PATCH, DELETE';

export type ApiV1Gate =
  | { answer: Response }
  | { answer: null; user: SessionUser | null; viaToken: boolean; crossOrigin: string | null };

/** The browser's origin when it is not the app's own; null for the app's pages and for clients that send none. */
export function crossOriginOf(event: RequestEvent): string | null {
  const origin = event.request.headers.get('origin');
  return origin && origin !== event.url.origin ? origin : null;
}

/** A request from the app's own pages, or typed into the address bar: the only ones a session counts for. */
function fromOwnPages(event: RequestEvent): boolean {
  const origin = event.request.headers.get('origin');
  const site = event.request.headers.get('sec-fetch-site');
  return (!origin || origin === event.url.origin) && (!site || site === 'same-origin' || site === 'none');
}

/**
 * The headers every answer under /api/v1/ carries: it varies by origin, and an
 * allowed origin's browser may read it. Never `access-control-allow-credentials`:
 * no other origin is sent a session's authority.
 */
export function applyApiV1Headers(headers: Headers, crossOrigin: string | null): void {
  const vary = headers.get('vary');
  if (!vary || !/\borigin\b/i.test(vary)) headers.set('vary', vary ? `${vary}, Origin` : 'Origin');
  if (crossOrigin) {
    headers.set('access-control-allow-origin', crossOrigin);
    headers.set('access-control-expose-headers', 'retry-after, www-authenticate');
  }
}

export async function gateApiV1(
  event: RequestEvent,
  ctx: { ip: () => string; anonymousLocale: () => Promise<string>; readSession: () => Promise<SessionUser | null> }
): Promise<ApiV1Gate> {
  const log = event.locals.log;
  const resourceId = event.route.id ?? undefined;
  const crossOrigin = crossOriginOf(event);

  if (crossOrigin && !allowedOrigins().origins.has(crossOrigin)) {
    logEvent(log, 'authz.denied', { action: 'origin:allowed', resourceType: 'route', resourceId, via: 'api' });
    // No CORS headers: the page on that origin learns nothing of the answer.
    const refused = apiError('origin_not_allowed', {}, { locale: await ctx.anonymousLocale() });
    applyApiV1Headers(refused.headers, null);
    return { answer: refused };
  }

  if (crossOrigin && event.request.method === 'OPTIONS') {
    return {
      answer: new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': crossOrigin,
          'access-control-allow-methods': METHODS,
          'access-control-allow-headers': 'authorization, content-type',
          'access-control-max-age': '600',
          vary: 'Origin',
        },
      }),
    };
  }

  const refuse = async (code: ApiErrorCode, headers: Record<string, string> = {}) => {
    const refused = apiError(code, {}, { headers, locale: await ctx.anonymousLocale() });
    applyApiV1Headers(refused.headers, crossOrigin);
    return { answer: refused };
  };
  const limited = async (limiter: string, retryAfterMs: number) => {
    logEvent(log, 'auth.rate_limited', { limiter, retryAfterMs });
    return refuse('rate_limited', { 'retry-after': String(Math.ceil(retryAfterMs / 1000)) });
  };

  const authorization = event.request.headers.get('authorization');
  if (authorization !== null) {
    const before = preAuthLimiter.check(ctx.ip());
    if (!before.allowed) return limited('api-preauth', before.retryAfterMs);
    const match = /^bearer\s+(\S+)\s*$/i.exec(authorization);
    const user = match ? await getUserByToken(match[1], log) : null;
    if (!user) {
      // Not even a prefix of the token is logged: a rejected one identifies nothing.
      logEvent(log, 'authz.denied', { action: 'token:required', resourceType: 'route', resourceId, via: 'api' });
      return refuse('unauthorized', { 'www-authenticate': 'Bearer' });
    }
    const after = personLimiter.check(user.id);
    if (!after.allowed) return limited('api-person', after.retryAfterMs);
    return { answer: null, user, viaToken: true, crossOrigin };
  }

  const session = fromOwnPages(event) ? await ctx.readSession() : null;
  if (!session) {
    const before = preAuthLimiter.check(ctx.ip());
    if (!before.allowed) return limited('api-preauth', before.retryAfterMs);
  }
  return { answer: null, user: session, viaToken: false, crossOrigin };
}
