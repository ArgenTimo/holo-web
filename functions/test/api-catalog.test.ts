/**
 * The catalog endpoints (05 §5.1, §5.2, §5.3, §5.4).
 *
 * Against a fake catalog source rather than Firestore: what is being checked
 * here is the HTTP contract — caching, filtering, error shapes — and the
 * builder has its own tests.
 */
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import type { RuntimeFormat } from '@holo/shared';

import { createApi } from '../src/api/app';
import { buildCatalog, type CatalogBuildResult } from '../src/lib/catalog-builder';
import { ProxyFileUrlStrategy } from '../src/lib/file-url-strategy';
import { catalogEtag } from '../src/lib/catalog-source';
import { aPublishedAnimation, aPublishedModel, aRig, withUsdz } from './support/fixtures';
import { FakeCatalogVersion } from './support/fakes';

const fileUrls = new ProxyFileUrlStrategy('http://192.168.1.20:5000');

const POINTS = JSON.stringify({ format: 'holo-contact-points', version: 1, bones: ['Hips'], points: [0, 0, 1, 0, 0, 0, 1] });
const POINTS_HASH = 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TRACK = JSON.stringify({ format: 'holo-effect-track', version: 1, clips: [] });
const TRACK_HASH = 'sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

function fakeSource(version: number, format?: RuntimeFormat): Promise<CatalogBuildResult> {
  const model = aPublishedModel({ id: 'mdl_both' });
  return Promise.resolve(
    buildCatalog({
      catalogVersion: version,
      generatedAt: new Date('2026-09-21T14:03:11Z'),
      rigs: [aRig()],
      models: [
        {
          ...model,
          // The glitch on for mdl_both, with a track for anim_sit (decision 0027).
          enabledEffects: ['holo_glitch'],
          publishedFiles: withUsdz(
            model.publishedFiles!,
            'published/models/mdl_both/v3/model.usdz',
          ),
        },
        aPublishedModel({ id: 'mdl_glb_only' }),
      ],
      animations: [aPublishedAnimation({ id: 'anim_sit' }), aPublishedAnimation({ id: 'anim_wave' })],
      // mdl_both has anim_wave approved (decision 0026); mdl_glb_only nothing.
      reviews: [
        {
          id: 'mdl_both__anim_wave',
          modelId: 'mdl_both',
          animationId: 'anim_wave',
          verdict: 'approved',
          modelRigId: 'rig_humanoid_f_v1',
          animationRigId: 'rig_humanoid_f_v1',
          retargeted: false,
          reviewedAt: { toMillis: () => 1, toDate: () => new Date(1) },
          reviewedBy: 'uid',
          history: [],
        },
      ],
      effectTracks: [
        {
          id: 'mdl_both__anim_sit',
          modelId: 'mdl_both',
          animationId: 'anim_sit',
          effect: 'holo_glitch',
          algorithm: 1,
          modelHash: model.publishedFiles!.canonical!.contentHash,
          animationHash: aPublishedAnimation().publishedFiles!.canonical!.contentHash,
          track: null,
          contentHash: TRACK_HASH,
          sizeBytes: TRACK.length,
          volumeCount: 0,
          peak: 0,
          error: null,
          computedAt: null,
        },
      ],
      contactPoints: [
        {
          id: 'mdl_both',
          modelId: 'mdl_both',
          modelHash: model.publishedFiles!.canonical!.contentHash,
          algorithm: 1,
          points: null,
          contentHash: POINTS_HASH,
          sizeBytes: POINTS.length,
          pointCount: 1,
          error: null,
          computedAt: null,
        },
      ],
      fileUrls,
      ...(format ? { format } : {}),
    }),
  );
}

function app(version = 17, storedHash = TRACK_HASH) {
  const catalogVersion = new FakeCatalogVersion(version);
  return createApi({
    catalogVersion,
    loadCatalog: (v, format) => fakeSource(v, format),
    catalogEtag,
    loadContactPoints: (modelId) =>
      Promise.resolve(modelId === 'mdl_both' ? { points: POINTS, contentHash: POINTS_HASH } : null),
    loadEffectTrack: (modelId, animationId) =>
      Promise.resolve(
        modelId === 'mdl_both' && animationId === 'anim_sit' ? { track: TRACK, contentHash: storedHash } : null,
      ),
  });
}

describe('GET /api/v1/catalog', () => {
  it('returns the catalog at the current version', async () => {
    const response = await request(app(17)).get('/api/v1/catalog');

    expect(response.status).toBe(200);
    expect(response.body.manifest_version).toBe(1);
    expect(response.body.catalog_version).toBe(17);
    expect(response.body.models.map((m: { id: string }) => m.id)).toEqual([
      'mdl_both',
      'mdl_glb_only',
    ]);
  });

  it('sets the ETag from the catalog version (05 §5.3)', async () => {
    const response = await request(app(17)).get('/api/v1/catalog');

    expect(response.headers['etag']).toBe('"c17s4"');
    expect(response.headers['cache-control']).toBe('no-cache');
  });

  // The whole point of the counter: nothing changed, so the phone stops here.
  it('answers 304 with an empty body on a matching If-None-Match', async () => {
    const response = await request(app(17))
      .get('/api/v1/catalog')
      .set('If-None-Match', '"c17s4"');

    expect(response.status).toBe(304);
    expect(response.text).toBeFalsy();
  });

  // A client cached the catalog before the contract grew a field (0031): same
  // catalog_version, but it must get the new document, not a 304.
  it('answers 200 to an ETag from before a catalog shape change', async () => {
    const response = await request(app(17)).get('/api/v1/catalog').set('If-None-Match', '"c17"');

    expect(response.status).toBe(200);
  });

  // Decision 0034: `effect_presets` is new in shape 4; a client holding the
  // shape-3 ETag of the same catalog_version must get it.
  it('answers 200 to an ETag from before effect_presets', async () => {
    const response = await request(app(17)).get('/api/v1/catalog').set('If-None-Match', '"c17s3"');

    expect(response.status).toBe(200);
  });

  // The case the phone hits on every foreground: it must not cost a Firestore
  // query and a catalog build.
  it('does not build the catalog at all for a 304', async () => {
    let builds = 0;
    const api = createApi({
      catalogVersion: new FakeCatalogVersion(17),
      loadCatalog: (v, format) => {
        builds += 1;
        return fakeSource(v, format);
      },
      catalogEtag,
    });

    await request(api).get('/api/v1/catalog').set('If-None-Match', '"c17s4"');
    expect(builds).toBe(0);

    await request(api).get('/api/v1/catalog');
    expect(builds).toBe(1);
  });

  it('answers 200 when the version has moved on', async () => {
    const response = await request(app(18))
      .get('/api/v1/catalog')
      .set('If-None-Match', '"c17s4"');

    expect(response.status).toBe(200);
    expect(response.headers['etag']).toBe('"c18s4"');
  });
});

describe('GET /api/v1/catalog?format=', () => {
  it('narrows files and drops entries without that format', async () => {
    const response = await request(app()).get('/api/v1/catalog?format=usdz');

    expect(response.status).toBe(200);
    expect(response.body.models.map((m: { id: string }) => m.id)).toEqual(['mdl_both']);
    expect(response.body.models[0].files.map((f: { format: string }) => f.format)).toEqual([
      'usdz',
    ]);
  });

  // decisions/0012 — the two responses are different documents at the same
  // catalog_version, so a shared validator would answer 304 to a client that
  // had switched formats.
  it('puts the format in the ETag', async () => {
    const response = await request(app(17)).get('/api/v1/catalog?format=usdz');

    expect(response.headers['etag']).toBe('"c17s4.usdz"');
  });

  it('does not answer 304 to the unfiltered ETag', async () => {
    const response = await request(app(17))
      .get('/api/v1/catalog?format=usdz')
      .set('If-None-Match', '"c17s4"');

    expect(response.status).toBe(200);
  });

  it('answers 304 to its own ETag', async () => {
    const response = await request(app(17))
      .get('/api/v1/catalog?format=usdz')
      .set('If-None-Match', '"c17s4.usdz"');

    expect(response.status).toBe(304);
  });

  it.each(['gltf', 'dae', 'blend', 'zip', ''])('rejects format=%j as BAD_REQUEST', async (format) => {
    const response = await request(app()).get(`/api/v1/catalog?format=${format}`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
  });
});

describe('GET /api/v1/models/{id}', () => {
  it('returns the entry unwrapped, exactly as the catalog carries it', async () => {
    const [fromCatalog, single] = await Promise.all([
      request(app()).get('/api/v1/catalog'),
      request(app()).get('/api/v1/models/mdl_both'),
    ]);

    expect(single.status).toBe(200);
    expect(single.body).toEqual(
      fromCatalog.body.models.find((m: { id: string }) => m.id === 'mdl_both'),
    );
  });

  // 05 §5.4 — the API does not reveal that a draft exists.
  it('answers NOT_FOUND for an id that is not published', async () => {
    const response = await request(app()).get('/api/v1/models/mdl_draft');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Model not found or not published' },
    });
  });

  it('honours ?format= and 404s an entry that lacks it', async () => {
    const response = await request(app()).get('/api/v1/models/mdl_glb_only?format=usdz');

    expect(response.status).toBe(404);
  });
});

describe('GET /api/v1/animations', () => {
  it('wraps the list under an animations key', async () => {
    const response = await request(app()).get('/api/v1/animations');

    expect(response.status).toBe(200);
    expect(response.body.animations.map((a: { id: string }) => a.id)).toEqual(['anim_sit', 'anim_wave']);
  });

  it('filters by rig_id', async () => {
    const match = await request(app()).get('/api/v1/animations?rig_id=rig_humanoid_f_v1');
    const miss = await request(app()).get('/api/v1/animations?rig_id=rig_other');

    expect(match.body.animations).toHaveLength(2);
    expect(miss.body.animations).toEqual([]);
  });

  it('rejects a repeated rig_id rather than guessing', async () => {
    const response = await request(app()).get('/api/v1/animations?rig_id=a&rig_id=b');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
  });
});

describe('GET /api/v1/animations?model_id= (decision 0026)', () => {
  it('returns the animations approved for that model, and only those', async () => {
    const response = await request(app()).get('/api/v1/animations?model_id=mdl_both');

    expect(response.status).toBe(200);
    expect(response.body.animations.map((a: { id: string }) => a.id)).toEqual(['anim_wave']);
  });

  it('returns none for a model with nothing approved', async () => {
    const response = await request(app()).get('/api/v1/animations?model_id=mdl_glb_only');
    expect(response.body.animations).toEqual([]);
  });

  it('answers NOT_FOUND for a model the catalog does not have', async () => {
    const response = await request(app()).get('/api/v1/animations?model_id=mdl_nope');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});

describe('GET /api/v1/rigs', () => {
  it('lists only rigs the published content references', async () => {
    const response = await request(app()).get('/api/v1/rigs');

    expect(response.status).toBe(200);
    expect(response.body.rigs.map((r: { id: string }) => r.id)).toEqual(['rig_humanoid_f_v1']);
    expect(response.body.rigs[0]).toEqual({
      id: 'rig_humanoid_f_v1',
      name: 'Humanoid female v1',
      bone_count: 5,
      root_bone: 'Hips',
    });
  });
});

describe('GET /api/v1/effect-tracks/{model}/{animation} (decision 0027)', () => {
  it('serves a track the catalog links to', async () => {
    const response = await request(app()).get('/api/v1/effect-tracks/mdl_both/anim_sit');

    expect(response.status).toBe(200);
    expect(response.body).toEqual(JSON.parse(TRACK));
    expect(response.headers['etag']).toBeDefined();
  });

  it('answers 304 to a client that already has it', async () => {
    const first = await request(app()).get('/api/v1/effect-tracks/mdl_both/anim_sit');
    const again = await request(app())
      .get('/api/v1/effect-tracks/mdl_both/anim_sit')
      .set('If-None-Match', first.headers['etag'] as string);
    expect(again.status).toBe(304);
  });

  it('answers NOT_FOUND for a model whose effect is off', async () => {
    const response = await request(app()).get('/api/v1/effect-tracks/mdl_glb_only/anim_sit');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  // Recomputed since the catalog was built: serving it would not match the
  // hash the app was told to expect.
  it('answers NOT_FOUND when the stored track is not the one the catalog lists', async () => {
    const response = await request(app(17, 'sha256:other')).get('/api/v1/effect-tracks/mdl_both/anim_sit');
    expect(response.status).toBe(404);
  });

  it('links the track from the model in the catalog', async () => {
    const response = await request(app()).get('/api/v1/models/mdl_both');
    expect(response.body.effects).toEqual([
      {
        effect_id: 'holo_glitch',
        settings: {
          sensitivity: 0.5,
          strength: 0.5,
          min_duration_s: 0.2,
          fade_s: 0.15,
          radius_scale: 1,
          style: 'pixels',
          contact: true,
          contact_margin_m: 0.01,
        },
        contact_points: {
          url: 'http://192.168.1.20:5000/api/v1/contact-points/mdl_both',
          content_hash: POINTS_HASH,
          size_bytes: POINTS.length,
          point_count: 1,
        },
        tracks: [
          {
            animation_id: 'anim_sit',
            url: 'http://192.168.1.20:5000/api/v1/effect-tracks/mdl_both/anim_sit',
            content_hash: TRACK_HASH,
            size_bytes: TRACK.length,
          },
        ],
      },
      // Decision 0033: the style comes with any effect.
      expect.objectContaining({ effect_id: 'holo_style' }),
    ]);
  });
});

describe('GET /api/v1/contact-points/{model} (decision 0028)', () => {
  it('serves the points the catalog links to', async () => {
    const response = await request(app()).get('/api/v1/contact-points/mdl_both');
    expect(response.status).toBe(200);
    expect(response.body).toEqual(JSON.parse(POINTS));
  });

  it('answers NOT_FOUND for a model whose effect is off', async () => {
    const response = await request(app()).get('/api/v1/contact-points/mdl_glb_only');
    expect(response.status).toBe(404);
  });
});

describe('GET /api/v1/effects/holo_glitch/reference (decision 0028)', () => {
  it('gives worked examples to check an implementation against', async () => {
    const response = await request(app()).get('/api/v1/effects/holo_glitch/reference');
    expect(response.status).toBe(200);
    expect(response.body.shown.length).toBeGreaterThan(0);
    expect(response.body.timelines[0]).toMatchObject({ name: expect.any(String), expected: expect.any(Array) });
    expect(response.body.contacts[0].expected.length).toBeGreaterThan(0);
    expect(response.body.contacts[1].expected).toEqual([]);
  });

  it('answers NOT_FOUND for an effect it does not know', async () => {
    expect((await request(app()).get('/api/v1/effects/nope/reference')).status).toBe(404);
  });
});
