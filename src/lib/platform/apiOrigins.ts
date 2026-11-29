// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The origins whose browsers may call the public API (API_ALLOWED_ORIGINS,
// docs/guides/deployment.md; docs/architecture/api.md, "Origins"): a list of
// http(s) origins, separated by commas or spaces. An entry that is not an
// origin — a path, a query, a wildcard — is left out, never widened.

export interface AllowedOrigins {
  origins: ReadonlySet<string>;
  /** Entries left out: none of them an origin. */
  unfit: number;
}

export function parseAllowedOrigins(raw: string | undefined): AllowedOrigins {
  const origins = new Set<string>();
  let unfit = 0;
  for (const entry of (raw ?? '').split(/[\s,]+/).filter(Boolean)) {
    let url: URL | null = null;
    try {
      url = new URL(entry);
    } catch {
      url = null;
    }
    // A wildcard host parses as a name; it is never one origin.
    const fit = url && (url.protocol === 'https:' || url.protocol === 'http:') && !url.hostname.includes('*') && entry.replace(/\/$/, '') === url.origin;
    if (fit) origins.add(url!.origin);
    else unfit++;
  }
  return { origins, unfit };
}

let cached: { raw: string | undefined; value: AllowedOrigins } | null = null;

/** The allowed origins, read from the environment (parsed once per value). */
export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): AllowedOrigins {
  const raw = env.API_ALLOWED_ORIGINS;
  if (!cached || cached.raw !== raw) cached = { raw, value: parseAllowedOrigins(raw) };
  return cached.value;
}

/** For the startup summary: the origins in use, and how many entries were left out. */
export function allowedOriginsSummary(env: NodeJS.ProcessEnv = process.env): string {
  const { origins, unfit } = allowedOrigins(env);
  const list = origins.size ? [...origins].join(' ') : '(none)';
  return unfit ? `${list} (${unfit} unfit)` : list;
}
