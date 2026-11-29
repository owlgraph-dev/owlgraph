// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { describe, expect, it } from 'vitest';
import { allowedOriginsSummary, parseAllowedOrigins } from './apiOrigins';

describe('the allowed origins', () => {
  it('are http(s) origins, separated by commas or spaces, each once, a trailing slash dropped', () => {
    const { origins, unfit } = parseAllowedOrigins('https://app.example.org, http://localhost:5173  https://app.example.org/');
    expect([...origins]).toEqual(['https://app.example.org', 'http://localhost:5173']);
    expect(unfit).toBe(0);
  });

  it('leave out what is no origin — a path, a query, a wildcard, another scheme — and never widen it', () => {
    const { origins, unfit } = parseAllowedOrigins('https://example.org/app https://example.org?x=1 * https://*.example.org ftp://example.org https://ok.example.org');
    expect([...origins]).toEqual(['https://ok.example.org']);
    expect(unfit).toBe(5);
  });

  it('are none when unset, and the startup summary says so', () => {
    expect(parseAllowedOrigins(undefined).origins.size).toBe(0);
    expect(allowedOriginsSummary({})).toBe('(none)');
    expect(allowedOriginsSummary({ API_ALLOWED_ORIGINS: 'https://a.example.org nope' })).toBe('https://a.example.org (1 unfit)');
  });
});
