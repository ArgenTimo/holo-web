/**
 * Every route the API serves is in the OpenAPI description the Swagger UI page
 * shows (docs/SHARING.md), and nothing is described that is not served.
 *
 * Read from the router's source rather than from a running Express app: the
 * routes are registered conditionally on dependencies, and a test that built
 * the app without one would silently lose its routes from the comparison.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');

function servedRoutes(): string[] {
  const source = readFileSync(resolve(ROOT, 'functions/src/api/app.ts'), 'utf8');
  return [...source.matchAll(/router\.get\(\s*'([^']+)'/g)]
    .map((match) => match[1]!.replace(/:(\w+)/g, '{$1}'))
    .sort();
}

function describedRoutes(): string[] {
  const document = JSON.parse(
    readFileSync(resolve(ROOT, 'web/public/api-docs/openapi.json'), 'utf8'),
  );
  return Object.keys(document.paths).sort();
}

describe('openapi.json covers the router', () => {
  it('finds the routes in the source at all', () => {
    expect(servedRoutes()).toContain('/catalog');
  });

  it('describes exactly the routes that are served', () => {
    expect(describedRoutes()).toEqual(servedRoutes());
  });
});
