/**
 * The Express application behind `GET /api/v1/**` (05 §5.1).
 *
 * Read-only, JSON only, published content only. The app is assembled from
 * explicit dependencies so the whole surface can be exercised in tests without
 * Firestore, Storage or an emulator.
 */

import express, { type Express, type Router } from 'express';

import {
  QUALITY_TIERS,
  RUNTIME_FORMATS,
  isQualityChoice,
  onlyQuality,
  type QualityChoice,
  glitchReference,
  isRuntimeFormat,
  type AnimationsResponse,
  type HealthResponse,
  type RigsResponse,
  type RuntimeFormat,
} from '@holo/shared';

import type { CatalogVersionSource } from '../lib/catalog-version';
import type { CatalogBuildResult } from '../lib/catalog-builder';
import { asyncHandler, badRequest, errorHandler, notFound, notFoundHandler } from './errors';

export interface ApiDependencies {
  catalogVersion: CatalogVersionSource;
  /** Builds the catalog for a version, optionally narrowed to one format. */
  loadCatalog?(catalogVersion: number, format?: RuntimeFormat): Promise<CatalogBuildResult>;
  /** Streams a published file. Absent in tests that do not need it. */
  serveFile?: express.RequestHandler;
  catalogEtag?(catalogVersion: number, format?: RuntimeFormat): string;
  /** An effect track's JSON and hash (decision 0027). */
  loadEffectTrack?(modelId: string, animationId: string): Promise<{ track: string; contentHash: string } | null>;
  /** A model's contact points and their hash (decision 0028). */
  loadContactPoints?(modelId: string): Promise<{ points: string; contentHash: string } | null>;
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

  /**
   * `?format=` (05 §5.2). An unknown value is BAD_REQUEST rather than ignored:
   * an app asking for a format the service does not have would otherwise get
   * files it cannot open, and no signal that it asked for something wrong.
   */
  function readFormat(raw: unknown): RuntimeFormat | undefined {
    if (raw === undefined) return undefined;
    if (typeof raw !== 'string' || !isRuntimeFormat(raw)) {
      throw badRequest(`Unknown format: ${String(raw)}. Expected one of ${RUNTIME_FORMATS.join(', ')}.`);
    }
    return raw;
  }

  /** `?quality=` (decision 0038): one GLB per model — the largest not above the tier; absent = every GLB, original first */
  function readQuality(raw: unknown): QualityChoice | undefined {
    if (raw === undefined) return undefined;
    if (!isQualityChoice(raw)) {
      throw badRequest(`Unknown quality: ${String(raw)}. Expected one of original, ${QUALITY_TIERS.join(', ')}.`);
    }
    return raw;
  }

  if (deps.loadCatalog) {
    const load = deps.loadCatalog;
    const etagOf = deps.catalogEtag ?? ((version: number) => `"c${version}"`);

    router.get(
      '/catalog',
      asyncHandler(async (req, res) => {
        const format = readFormat(req.query['format']);
        const quality = readQuality(req.query['quality']);
        const version = await deps.catalogVersion.currentVersion();
        const etag = quality ? etagOf(version, format).replace(/"$/, `.q-${quality}"`) : etagOf(version, format);

        res.set('ETag', etag);
        res.set('Cache-Control', NO_CACHE);

        // 05 §5.3 — the whole point of the counter: nothing changed, so the
        // phone stops here.
        //
        // Express would answer 304 by itself at send time, having compared the
        // ETag it was given. That happens *after* the catalog has been queried
        // and built. Returning here is what makes a 304 cost nothing, which is
        // the case the phone hits on every foreground (05 §5.5).
        if (req.headers['if-none-match'] === etag) {
          res.status(304).end();
          return;
        }

        const { catalog, skipped } = await load(version, format);

        // Dropping an entry that claims to be published is an invariant
        // violation (03 §3.5), not a client error. It is left out so the rest
        // keeps working, and logged so it does not stay hidden.
        for (const entry of skipped) {
          console.error(`[catalog] skipped ${entry.kind}/${entry.id}: ${entry.reason}`);
        }

        res.json(quality ? { ...catalog, models: catalog.models.map((model) => onlyQuality(model, quality)) } : catalog);
      }),
    );

    router.get(
      '/models/:id',
      asyncHandler(async (req, res) => {
        const version = await deps.catalogVersion.currentVersion();
        const { catalog } = await load(version, readFormat(req.query['format']));
        const model = catalog.models.find((entry) => entry.id === req.params['id']);

        // A draft or unpublished entity is reported exactly like one that does
        // not exist (05 §5.4).
        if (!model) throw notFound('Model not found or not published');
        const quality = readQuality(req.query['quality']);

        res.set('Cache-Control', NO_CACHE).json(quality ? onlyQuality(model, quality) : model);
      }),
    );

    router.get(
      '/animations',
      asyncHandler(async (req, res) => {
        const rigId = req.query['rig_id'];
        if (rigId !== undefined && typeof rigId !== 'string') {
          throw badRequest('rig_id must be a single value.');
        }
        const modelId = req.query['model_id'];
        if (modelId !== undefined && typeof modelId !== 'string') {
          throw badRequest('model_id must be a single value.');
        }

        const version = await deps.catalogVersion.currentVersion();
        const { catalog } = await load(version, readFormat(req.query['format']));

        let animations = rigId
          ? catalog.animations.filter((entry) => entry.rig_id === rigId)
          : catalog.animations;
        // The animations an operator approved for one model (decision 0026),
        // in the order approved.
        if (modelId) {
          const model = catalog.models.find((entry) => entry.id === modelId);
          if (!model) throw notFound('Model not found or not published');
          const byId = new Map(animations.map((entry) => [entry.id, entry]));
          animations = model.approved_animations
            .map((approved) => byId.get(approved.animation_id))
            .filter((entry): entry is (typeof animations)[number] => entry !== undefined);
        }

        const body: AnimationsResponse = { animations };
        res.set('Cache-Control', NO_CACHE).json(body);
      }),
    );

    router.get(
      '/rigs',
      asyncHandler(async (req, res) => {
        const version = await deps.catalogVersion.currentVersion();
        const { catalog } = await load(version, readFormat(req.query['format']));

        const body: RigsResponse = { rigs: catalog.rigs };
        res.set('Cache-Control', NO_CACHE).json(body);
      }),
    );
  }

  if (deps.loadCatalog && deps.loadEffectTrack) {
    const load = deps.loadCatalog;
    const loadTrack = deps.loadEffectTrack;
    /**
     * Where an effect goes for an animation on a model (decision 0027). Only
     * a track the catalog lists: a model not published, an effect turned
     * off, a track computed from files since replaced — all 404.
     */
    router.get(
      '/effect-tracks/:modelId/:animationId',
      asyncHandler(async (req, res) => {
        const modelId = req.params['modelId'] as string;
        const animationId = req.params['animationId'] as string;
        const version = await deps.catalogVersion.currentVersion();
        const { catalog } = await load(version);
        const ref = catalog.models
          .find((entry) => entry.id === modelId)
          ?.effects.flatMap((effect) => effect.tracks)
          .find((track) => track.animation_id === animationId);
        if (!ref) throw notFound('No effect track for this model and animation');

        const found = await loadTrack(modelId, animationId);
        if (!found || found.contentHash !== ref.content_hash) {
          throw notFound('No effect track for this model and animation');
        }
        const etag = `"${found.contentHash.replace('sha256:', '').slice(0, 32)}"`;
        res.set('Cache-Control', NO_CACHE).set('ETag', etag);
        if (req.headers['if-none-match'] === etag) {
          res.status(304).end();
          return;
        }
        res.type('application/json').send(found.track);
      }),
    );
  }

  if (deps.loadCatalog && deps.loadContactPoints) {
    const load = deps.loadCatalog;
    const loadPoints = deps.loadContactPoints;
    /**
     * The model's contact points, for the live contact glitch (decision
     * 0028). Only those the catalog lists: of the published file, the effect on.
     */
    router.get(
      '/contact-points/:modelId',
      asyncHandler(async (req, res) => {
        const modelId = req.params['modelId'] as string;
        const version = await deps.catalogVersion.currentVersion();
        const { catalog } = await load(version);
        const ref = catalog.models
          .find((entry) => entry.id === modelId)
          ?.effects.map((effect) => effect.contact_points)
          .find((points) => points !== null);
        if (!ref) throw notFound('No contact points for this model');
        const found = await loadPoints(modelId);
        if (!found || found.contentHash !== ref.content_hash) throw notFound('No contact points for this model');
        const etag = `"${found.contentHash.replace('sha256:', '').slice(0, 32)}"`;
        res.set('Cache-Control', NO_CACHE).set('ETag', etag);
        if (req.headers['if-none-match'] === etag) {
          res.status(304).end();
          return;
        }
        res.type('application/json').send(found.points);
      }),
    );
  }

  /**
   * Worked examples of the glitch's arithmetic, for checking an app's
   * implementation against the service's (decision 0028).
   */
  router.get(
    '/effects/:effectId/reference',
    asyncHandler(async (req, res) => {
      if (req.params['effectId'] !== 'holo_glitch') throw notFound('No reference for this effect');
      res.set('Cache-Control', NO_CACHE).json(glitchReference());
    }),
  );

  if (deps.serveFile) {
    router.get('/files/:kind/:id/v:version/:filename', deps.serveFile);
  }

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
