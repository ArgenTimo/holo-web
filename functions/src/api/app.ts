/**
 * The Express application behind `GET /api/v1/**` (05 §5.1).
 *
 * Read-only, JSON only, published content only. The app is assembled from
 * explicit dependencies so the whole surface can be exercised in tests without
 * Firestore, Storage or an emulator.
 */

import express, { type Express, type Router } from 'express';

import type { HealthResponse } from '@holo/shared';

import type { CatalogVersionSource } from '../lib/catalog-version';
import { asyncHandler, errorHandler, notFoundHandler } from './errors';

export interface ApiDependencies {
  catalogVersion: CatalogVersionSource;
}

/** `05` §5.3 — everything that is not the catalog or a file. */
const NO_CACHE = 'no-cache';

function buildV1Router(deps: ApiDependencies): Router {
  const router = express.Router();

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const body: HealthResponse = {
        ok: true,
        catalog_version: await deps.catalogVersion.currentVersion(),
      };
      res.set('Cache-Control', NO_CACHE).json(body);
    }),
  );

  return router;
}

export function createApi(deps: ApiDependencies): Express {
  const app = express();

  // Nothing here writes, and the phone sends no credentials; a permissive CORS
  // policy is correct for a read-only local API and is item 5 on the
  // pre-deployment checklist (07 §7.2).
  app.use((_req, res, next) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'If-None-Match, Content-Type');
    res.set('Access-Control-Expose-Headers', 'ETag');
    next();
  });

  app.disable('x-powered-by');
  // The API returns JSON; a stray `?callback=` must not turn it into a script.
  app.set('json escape', true);

  const v1 = buildV1Router(deps);

  // Hosting rewrites `/api/**` to this function and passes the original path,
  // so `/api/v1` is the real mount point (05 §5.1). `/v1` is mounted too so the
  // function can be hit directly on port 5001 while debugging, without the
  // path differing between the two routes.
  app.use('/api/v1', v1);
  app.use('/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
