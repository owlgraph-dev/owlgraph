// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Alexander Rensch
// This file is part of owlgraph. See LICENSE and PLUGIN-EXCEPTION.md.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PUBLIC_ROUTES } from '../publicRoutes';
import { API_V1_ENDPOINTS } from './endpoints';

// The declarations and the routes under src/routes/api/v1/ are one list: the
// description lists what is served, and nothing is served undescribed.

const ROOT = join(import.meta.dirname, '..', '..', '..', 'routes', 'api', 'v1');
const routeDirOf = (path: string) => join(ROOT, ...path.split('/').filter(Boolean).map((part) => part.replace(/^\{(.+)\}$/, '[$1]')));
const routeIdOf = (path: string) => `/api/v1${path.replace(/\{([^}]+)\}/g, '[$1]')}`;

function serverFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? serverFiles(full) : name === '+server.ts' ? [full] : [];
  });
}

describe('the first version’s endpoints', () => {
  it('each answer at its route, with its method exported there', () => {
    for (const endpoint of API_V1_ENDPOINTS) {
      const file = join(routeDirOf(endpoint.path), '+server.ts');
      expect(existsSync(file), `${endpoint.method} ${endpoint.path}`).toBe(true);
      expect(readFileSync(file, 'utf8'), `${endpoint.method} ${endpoint.path}`).toMatch(new RegExp(`\\b${endpoint.method}\\b`));
    }
  });

  it('are every route under /api/v1/', () => {
    const declared = new Set(API_V1_ENDPOINTS.map((e) => routeDirOf(e.path)));
    for (const file of serverFiles(ROOT)) {
      const dir = file.slice(0, -`${sep}+server.ts`.length);
      expect(declared.has(dir), relative(ROOT, file)).toBe(true);
    }
  });

  it('are public exactly where the sign-in gate lets them be, and each has a name of its own', () => {
    for (const endpoint of API_V1_ENDPOINTS) expect(PUBLIC_ROUTES.has(routeIdOf(endpoint.path)), endpoint.path).toBe(!!endpoint.public);
    const names = API_V1_ENDPOINTS.map((e) => e.operationId);
    expect(new Set(names).size).toBe(names.length);
  });
});
