import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApi } from '../src/api/app';
import { FakeCatalogVersion } from './support/fakes';

function app(version = 0) {
  const catalogVersion = new FakeCatalogVersion(version);
  return { api: createApi({ catalogVersion }), catalogVersion };
}

describe('GET /api/v1/health', () => {
  it('answers with ok and the current catalog version (05 §5.1)', async () => {
    const response = await request(app(17).api).get('/api/v1/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, catalog_version: 17 });
  });

  it('answers 0 before anything has ever been published', async () => {
    const response = await request(app().api).get('/api/v1/health');

    expect(response.body).toEqual({ ok: true, catalog_version: 0 });
  });

  it('is JSON and not cached (05 §5.3)', async () => {
    const response = await request(app().api).get('/api/v1/health');

    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.headers['cache-control']).toBe('no-cache');
  });

  // The function can also be hit directly on port 5001 while debugging, where
  // Hosting is not there to prepend /api.
  it('is reachable at /v1/health too', async () => {
    const response = await request(app(3).api).get('/v1/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, catalog_version: 3 });
  });
});

describe('errors (05 §5.4)', () => {
  it('returns the JSON envelope for an unknown path, never HTML', async () => {
    const response = await request(app().api).get('/api/v1/nope');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'No such endpoint' },
    });
    expect(response.text).not.toContain('<html');
  });

  it('returns the JSON envelope for a path outside the API, never HTML', async () => {
    const response = await request(app().api).get('/');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.text).not.toContain('<html');
  });

  it('turns an unexpected failure into INTERNAL without leaking the reason', async () => {
    const { api, catalogVersion } = app();
    catalogVersion.failWith(new Error('FIRESTORE_UNAVAILABLE at 10.0.0.1:8080'));

    const response = await request(api).get('/api/v1/health');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL', message: 'Internal error' },
    });
    expect(response.text).not.toContain('FIRESTORE_UNAVAILABLE');
    expect(response.text).not.toContain('10.0.0.1');
  });

  it('uses only the closed set of error codes', async () => {
    const responses = await Promise.all([
      request(app().api).get('/api/v1/nope'),
      request(app().api).get('/'),
    ]);

    for (const response of responses) {
      expect(['NOT_FOUND', 'BAD_REQUEST', 'INTERNAL']).toContain(response.body.error.code);
    }
  });
});
