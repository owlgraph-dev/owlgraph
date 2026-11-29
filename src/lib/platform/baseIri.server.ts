// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

// The instance's base IRI (docs/adr/0028-a-nodes-iri-is-built-on-its-id.md):
// what the IRIs an instance gives out are built on — a vocabulary's namespace
// when it has none of its own. The operator sets it once (BASE_IRI,
// docs/guides/deployment.md, "The base IRI"); unset, it is the instance's
// origin (ORIGIN), and without one the address `npm run dev` serves. Read
// from process.env: the MCP process imports this too.

const DEV_ORIGIN = 'http://localhost:5173';

/** An http(s) IRI without a query, a fragment or credentials, with no trailing slash; null for anything else. */
export function parseBaseIri(value: string | undefined): string | null {
  const raw = (value ?? '').trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.search || url.hash || url.username || url.password) return null;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

export function baseIri(env: NodeJS.ProcessEnv = process.env): string {
  return parseBaseIri(env.BASE_IRI) ?? parseBaseIri(env.ORIGIN) ?? DEV_ORIGIN;
}

/** For the startup summary: the base IRI in use, or `(unfit)` when BASE_IRI is set to something that is none. */
export function baseIriSummary(env: NodeJS.ProcessEnv = process.env): string {
  if ((env.BASE_IRI ?? '').trim() && !parseBaseIri(env.BASE_IRI)) return '(unfit)';
  return baseIri(env);
}
