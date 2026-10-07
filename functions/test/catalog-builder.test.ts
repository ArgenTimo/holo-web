import { describe, expect, it } from 'vitest';

import { buildCatalog, toIsoSeconds } from '../src/lib/catalog-builder';
import { ProxyFileUrlStrategy } from '../src/lib/file-url-strategy';
import {
  T_PUBLISHED,
  aDraftModel,
  aFileRef,
  aPublishedAnimation,
  aPublishedModel,
  aRig,
  anEffectPreset,
  ts,
  withUsdz,
} from './support/fixtures';

const LAN_BASE = 'http://192.168.1.20:5000';
const GENERATED_AT = new Date('2026-09-21T14:03:11Z');

function build(input: Partial<Parameters<typeof buildCatalog>[0]> = {}) {
  return buildCatalog({
    catalogVersion: 17,
    generatedAt: GENERATED_AT,
    rigs: [aRig()],
    models: [aPublishedModel()],
    animations: [aPublishedAnimation()],
    fileUrls: new ProxyFileUrlStrategy(LAN_BASE),
    ...input,
  });
}

describe('buildCatalog — what the phone is allowed to see', () => {
  it('serves only published entities', () => {
    const { catalog } = build({
      models: [
        aPublishedModel({ id: 'mdl_published' }),
        aDraftModel({ id: 'mdl_draft' }),
        aPublishedModel({ id: 'mdl_unpublished', status: 'unpublished' }),
      ],
    });

    expect(catalog.models.map((m) => m.id)).toEqual(['mdl_published']);
  });

  it('serves only published animations', () => {
    const { catalog } = build({
      animations: [
        aPublishedAnimation({ id: 'anim_live' }),
        aPublishedAnimation({ id: 'anim_draft', status: 'draft' }),
        aPublishedAnimation({ id: 'anim_gone', status: 'unpublished' }),
      ],
    });

    expect(catalog.animations.map((a) => a.id)).toEqual(['anim_live']);
  });

  it('includes only rigs that published content references', () => {
    const { catalog } = build({
      rigs: [aRig({ id: 'rig_used' }), aRig({ id: 'rig_unused' })],
      models: [
        aPublishedModel({
          publishedSnapshot: {
            ...aPublishedModel().publishedSnapshot!,
            rigId: 'rig_used',
          },
        }),
      ],
      animations: [],
    });

    expect(catalog.rigs.map((r) => r.id)).toEqual(['rig_used']);
  });
});

describe('buildCatalog — a static model (decision 0024)', () => {
  it('serves it with rig_id null, and names no rig for it', () => {
    const { catalog } = build({
      rigs: [aRig({ id: 'rig_humanoid_f_v1' })],
      models: [
        aPublishedModel({
          publishedSnapshot: { ...aPublishedModel().publishedSnapshot!, rigId: null },
        }),
      ],
      animations: [],
    });

    expect(catalog.models[0]?.rig_id).toBeNull();
    expect(catalog.rigs).toEqual([]);
  });
});

describe('buildCatalog — the wire shape (05 §5.2)', () => {
  it('maps a model to snake_case with every contract field present', () => {
    const { catalog } = build({ animations: [] });

    expect(catalog.models[0]).toEqual({
      id: 'mdl_iris',
      kind: 'character',
      name: 'Ирис',
      rig_id: 'rig_humanoid_f_v1',
      version: 3,
      height_m: 1.68,
      capabilities: ['pose.library'],
      min_app_version: '0.0.0',
      unlocked_by: [],
      default_animation_id: null,
      approved_animations: [],
      effects: [],
      tags: [],
      thumbnail: {
        url: 'http://192.168.1.20:5000/api/v1/files/models/mdl_iris/v3/thumbnail.png',
        content_hash:
          'sha256:2222222222222222222222222222222222222222222222222222222222222222',
        size_bytes: 184_233,
      },
      files: [
        {
          format: 'glb',
          url: 'http://192.168.1.20:5000/api/v1/files/models/mdl_iris/v3/model.glb',
          content_hash:
            'sha256:1111111111111111111111111111111111111111111111111111111111111111',
          size_bytes: 12_345_678,
        },
      ],
      published_at: '2026-09-21T13:50:02Z',
    });
  });

  it('maps an animation to snake_case with its clips', () => {
    const { catalog } = build({ models: [] });

    expect(catalog.animations[0]).toEqual({
      id: 'anim_sit',
      name: 'Сядь',
      command: 'sit',
      rig_id: 'rig_humanoid_f_v1',
      category: 'pose',
      loop: false,
      version: 2,
      clips: [{ name: 'sit', duration_s: 2.4 }],
      min_app_version: '0.0.0',
      files: [
        {
          format: 'glb',
          url: 'http://192.168.1.20:5000/api/v1/files/animations/anim_sit/v2/animation.glb',
          content_hash:
            'sha256:3333333333333333333333333333333333333333333333333333333333333333',
          size_bytes: 812_345,
        },
      ],
      published_at: '2026-09-21T13:51:40Z',
    });
  });

  it('maps a rig to its bone count and root bone', () => {
    const { catalog } = build({ animations: [] });

    expect(catalog.rigs[0]).toEqual({
      id: 'rig_humanoid_f_v1',
      name: 'Humanoid female v1',
      bone_count: 5,
      root_bone: 'Hips',
    });
  });

  it('reports the manifest version, catalog version and generation time', () => {
    const { catalog } = build({ catalogVersion: 42 });

    expect(catalog.manifest_version).toBe(1);
    expect(catalog.catalog_version).toBe(42);
    expect(catalog.generated_at).toBe('2026-09-21T14:03:11Z');
  });

  // 01 §1.5 — the one decision in this project that is expensive to reverse.
  it('always emits unlocked_by, even though pre-MVP has no entitlements', () => {
    const { catalog } = build({
      models: [aPublishedModel({ id: 'a' }), aPublishedModel({ id: 'b' })],
    });

    expect(catalog.models).toHaveLength(2);
    for (const model of catalog.models) {
      expect(model).toHaveProperty('unlocked_by');
      expect(model.unlocked_by).toEqual([]);
    }
  });

  it('emits capabilities and min_app_version with their neutral values', () => {
    const { catalog } = build({ animations: [] });

    expect(catalog.models[0]!.capabilities).toEqual(['pose.library']);
    expect(catalog.models[0]!.min_app_version).toBe('0.0.0');
  });
});

describe('buildCatalog — files', () => {
  // 00 rule 1 / 11 §11.3. The source is never served, whatever its format.
  it('never exposes the source file, even when one is published by mistake', () => {
    const model = aPublishedModel();
    const { catalog } = build({
      models: [
        {
          ...model,
          publishedFiles: {
            ...model.publishedFiles!,
            source: aFileRef({ path: 'published/models/mdl_iris/v3/source.blend' }),
          },
        },
      ],
      animations: [],
    });

    expect(catalog.models[0]!.files.map((f) => f.format)).toEqual(['glb']);
    expect(JSON.stringify(catalog)).not.toContain('.blend');
    expect(JSON.stringify(catalog)).not.toContain('source');
  });

  it('lists USDZ after GLB when both are published', () => {
    const model = aPublishedModel();
    const { catalog } = build({
      models: [
        {
          ...model,
          publishedFiles: withUsdz(
            model.publishedFiles!,
            'published/models/mdl_iris/v3/model.usdz',
          ),
        },
      ],
      animations: [],
    });

    expect(catalog.models[0]!.files.map((f) => f.format)).toEqual(['glb', 'usdz']);
    expect(catalog.models[0]!.files[1]!.url).toBe(
      'http://192.168.1.20:5000/api/v1/files/models/mdl_iris/v3/model.usdz',
    );
  });

  // 00 rule 3. This is the check that catches a regression the emulator would
  // happily serve and the phone would silently fail on.
  it('never emits a localhost or Storage URL', () => {
    const { catalog } = build();
    const serialised = JSON.stringify(catalog);

    expect(serialised).not.toContain('localhost');
    expect(serialised).not.toContain('127.0.0.1');
    expect(serialised).not.toContain('9199');
    expect(serialised).not.toContain('/v0/b/');

    const urls = [
      ...catalog.models.flatMap((m) => [m.thumbnail.url, ...m.files.map((f) => f.url)]),
      ...catalog.animations.flatMap((a) => a.files.map((f) => f.url)),
    ];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url.startsWith(`${LAN_BASE}/api/v1/files/`)).toBe(true);
    }
  });
});

describe('buildCatalog — the published snapshot, not the draft (03 §3.3)', () => {
  it('serves the published name and rig while the draft is being edited', () => {
    const model = aPublishedModel();
    const { catalog } = build({
      models: [
        {
          ...model,
          // The operator is mid-edit: draft fields have moved on.
          name: 'Ирис (новая)',
          rigId: 'rig_other',
          capabilities: ['pose.library', 'experimental.thing'],
          metadata: { ...model.metadata!, heightM: 9.99 },
        },
      ],
      animations: [],
    });

    expect(catalog.models[0]!.name).toBe('Ирис');
    expect(catalog.models[0]!.rig_id).toBe('rig_humanoid_f_v1');
    expect(catalog.models[0]!.capabilities).toEqual(['pose.library']);
    expect(catalog.models[0]!.height_m).toBe(1.68);
  });

  it('serves the published command while the draft command is being changed', () => {
    const animation = aPublishedAnimation();
    const { catalog } = build({
      models: [],
      animations: [{ ...animation, command: 'sit_down', name: 'Присядь' }],
    });

    expect(catalog.animations[0]!.command).toBe('sit');
    expect(catalog.animations[0]!.name).toBe('Сядь');
  });
});

describe('buildCatalog — broken published data is dropped and reported', () => {
  it.each([
    ['publishedSnapshot', { publishedSnapshot: null }],
    ['publishedFiles', { publishedFiles: null }],
    ['publishedAt', { publishedAt: null }],
  ] as const)('drops a published model missing %s', (_label, overrides) => {
    const { catalog, skipped } = build({
      models: [aPublishedModel({ id: 'mdl_broken', ...overrides })],
      animations: [],
    });

    expect(catalog.models).toEqual([]);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]!.id).toBe('mdl_broken');
    expect(skipped[0]!.kind).toBe('models');
  });

  it('drops a published model that has no thumbnail (03 §3.5 invariant 4)', () => {
    const model = aPublishedModel({ id: 'mdl_nothumb' });
    const files = { ...model.publishedFiles! };
    delete files.thumbnail;
    const { catalog, skipped } = build({
      models: [{ ...model, publishedFiles: files }],
      animations: [],
    });

    expect(catalog.models).toEqual([]);
    expect(skipped[0]!.reason).toContain('thumbnail');
  });

  it('drops a published model that has no canonical GLB', () => {
    const model = aPublishedModel({ id: 'mdl_nocanon' });
    const files = { ...model.publishedFiles! };
    delete files.canonical;
    const { catalog, skipped } = build({
      models: [{ ...model, publishedFiles: files }],
      animations: [],
    });

    expect(catalog.models).toEqual([]);
    expect(skipped[0]!.reason).toContain('canonical');
  });

  it('drops a published animation that has no output files', () => {
    const animation = aPublishedAnimation({ id: 'anim_nofile' });
    const { catalog, skipped } = build({
      models: [],
      animations: [
        { ...animation, publishedFiles: { ...animation.publishedFiles!, outputs: {} } },
      ],
    });

    expect(catalog.animations).toEqual([]);
    expect(skipped).toEqual([
      {
        kind: 'animations',
        id: 'anim_nofile',
        reason: 'published animation has no output files',
      },
    ]);
  });

  it('keeps serving the healthy entries alongside a broken one', () => {
    const { catalog, skipped } = build({
      models: [
        aPublishedModel({ id: 'mdl_ok' }),
        aPublishedModel({ id: 'mdl_broken', publishedSnapshot: null }),
      ],
      animations: [],
    });

    expect(catalog.models.map((m) => m.id)).toEqual(['mdl_ok']);
    expect(skipped.map((s) => s.id)).toEqual(['mdl_broken']);
  });

  it('reports nothing when everything is well-formed', () => {
    expect(build().skipped).toEqual([]);
  });
});

describe('buildCatalog — determinism', () => {
  it('orders entries by id regardless of input order', () => {
    const forwards = build({
      models: [aPublishedModel({ id: 'mdl_a' }), aPublishedModel({ id: 'mdl_b' })],
      animations: [aPublishedAnimation({ id: 'anim_a' }), aPublishedAnimation({ id: 'anim_b' })],
    }).catalog;
    const backwards = build({
      models: [aPublishedModel({ id: 'mdl_b' }), aPublishedModel({ id: 'mdl_a' })],
      animations: [aPublishedAnimation({ id: 'anim_b' }), aPublishedAnimation({ id: 'anim_a' })],
    }).catalog;

    expect(forwards.models.map((m) => m.id)).toEqual(['mdl_a', 'mdl_b']);
    expect(JSON.stringify(forwards)).toBe(JSON.stringify(backwards));
  });
});

describe('toIsoSeconds', () => {
  // 05 §5.2 shows second precision; emitting milliseconds would make every
  // documented example wrong.
  it('drops milliseconds and keeps the Z suffix', () => {
    expect(toIsoSeconds(new Date('2026-09-21T13:50:02.987Z'))).toBe('2026-09-21T13:50:02Z');
  });

  it('formats a published timestamp in UTC', () => {
    expect(toIsoSeconds(ts('2026-01-02T03:04:05+02:00').toDate())).toBe(
      '2026-01-02T01:04:05Z',
    );
    expect(toIsoSeconds(T_PUBLISHED.toDate())).toBe('2026-09-21T13:50:02Z');
  });
});

describe('buildCatalog — approved animations (decision 0026)', () => {
  const at = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
  const review = (animationId: string, verdict: 'approved' | 'rejected' | null, ms: number) =>
    ({
      id: `mdl_x__${animationId}`,
      modelId: aPublishedModel().id,
      animationId,
      verdict,
      modelRigId: 'rig_humanoid_f_v1',
      animationRigId: 'rig_humanoid_f_v1',
      retargeted: false,
      reviewedAt: at(ms),
      reviewedBy: 'uid',
      history: [],
    }) as never;

  it('lists on the model the published animations approved for it, in the order approved', () => {
    const { catalog } = build({
      animations: [
        aPublishedAnimation({ id: 'anim_sit' }),
        aPublishedAnimation({ id: 'anim_wave' }),
        aPublishedAnimation({ id: 'anim_draft', status: 'draft' }),
      ],
      reviews: [
        review('anim_wave', 'approved', 2),
        review('anim_sit', 'approved', 1),
        review('anim_draft', 'approved', 3),
      ],
    });
    expect(catalog.models[0]?.approved_animations).toEqual([
      { animation_id: 'anim_sit', same_rig: true },
      { animation_id: 'anim_wave', same_rig: true },
    ]);
  });

  it('leaves out what was rejected or withdrawn', () => {
    const { catalog } = build({
      animations: [aPublishedAnimation({ id: 'anim_sit' }), aPublishedAnimation({ id: 'anim_wave' })],
      reviews: [review('anim_sit', 'rejected', 1), review('anim_wave', null, 2)],
    });
    expect(catalog.models[0]?.approved_animations).toEqual([]);
  });

  // Approved on a retargeted preview: the app has to retarget to play it.
  it('says when an approved animation is of another rig', () => {
    const { catalog } = build({
      rigs: [aRig(), aRig({ id: 'rig_other' })],
      animations: [
        aPublishedAnimation({
          id: 'anim_other',
          publishedSnapshot: { ...aPublishedAnimation().publishedSnapshot!, rigId: 'rig_other' },
        }),
      ],
      reviews: [review('anim_other', 'approved', 1)],
    });
    expect(catalog.models[0]?.approved_animations).toEqual([{ animation_id: 'anim_other', same_rig: false }]);
  });
});

describe('buildCatalog — effects (decision 0027)', () => {
  const HASH = 'sha256:1111111111111111111111111111111111111111111111111111111111111111';
  const ANIMATION_HASH = 'sha256:3333333333333333333333333333333333333333333333333333333333333333';
  const track = (animationId: string, overrides: Record<string, unknown> = {}) =>
    ({
      id: `${aPublishedModel().id}__${animationId}`,
      modelId: aPublishedModel().id,
      animationId,
      effect: 'holo_glitch',
      algorithm: 1,
      modelHash: HASH,
      animationHash: ANIMATION_HASH,
      track: null,
      contentHash: `sha256:${animationId}`,
      sizeBytes: 321,
      volumeCount: 1,
      peak: 1,
      error: null,
      computedAt: null,
      ...overrides,
    }) as never;
  const glitchOn = aPublishedModel({ enabledEffects: ['holo_glitch'] });

  it('lists every effect the service knows, for the app to map its renderers', () => {
    const { catalog } = build();
    expect(catalog.effects.map((effect) => effect.id)).toEqual(['holo_glitch', 'holo_rain', 'holo_shimmer', 'holo_style', 'holo_wireframe']);
    // Decision 0033: the style and the wireframe are the app's to draw, restylable.
    expect(catalog.effects[3]).toMatchObject({ computed_by: 'app', customizable: true, trigger: 'always' });
    expect(catalog.effects[4]).toMatchObject({ computed_by: 'app', customizable: true, trigger: 'always' });
    expect(catalog.effects[2]).toMatchObject({ trigger: 'always' });
    // Decision 0031: who computes it, and whether the app's user may restyle it.
    expect(catalog.effects[0]).toMatchObject({ computed_by: 'service', customizable: false });
    expect(catalog.effects[1]).toMatchObject({ computed_by: 'app', customizable: true });
    expect(catalog.effects[1]).toMatchObject({ trigger: 'signal' });
    expect(catalog.effects[0]).toMatchObject({ trigger: 'deformation', params: { color: expect.any(String) } });
  });

  it('carries the settings the operator set for the model, complete', () => {
    const { catalog } = build({
      models: [
        aPublishedModel({
          enabledEffects: ['holo_glitch'],
          effectSettings: { holo_glitch: { min_duration_s: 0.5, style: 'lines' } },
        }),
      ],
    });
    expect(catalog.models[0]?.effects[0]?.settings).toEqual({
      sensitivity: 0.5,
      strength: 0.5,
      min_duration_s: 0.5,
      fade_s: 0.15,
      radius_scale: 1,
      style: 'lines',
      contact: true,
      contact_margin_m: 0.01,
    });
  });

  // Set before there were settings: the one knob was the sensitivity.
  it('reads an old intensity as the sensitivity', () => {
    const { catalog } = build({
      models: [aPublishedModel({ enabledEffects: ['holo_glitch'], effectIntensity: { holo_glitch: 0.9 } })],
    });
    expect(catalog.models[0]?.effects[0]?.settings.sensitivity).toBe(0.9);
  });

  // Decision 0028: the points of exactly the published file, or none.
  it('links the contact points of the published model file', () => {
    const contact = (modelHash: string) =>
      ({ id: glitchOn.id, modelId: glitchOn.id, modelHash, contentHash: 'sha256:pts', sizeBytes: 900, pointCount: 1500 }) as never;
    const fresh = build({ models: [glitchOn], contactPoints: [contact(HASH)] });
    expect(fresh.catalog.models[0]?.effects[0]?.contact_points).toEqual({
      url: `${LAN_BASE}/api/v1/contact-points/${glitchOn.id}`,
      content_hash: 'sha256:pts',
      size_bytes: 900,
      point_count: 1500,
    });
    const stale = build({ models: [glitchOn], contactPoints: [contact('sha256:old')] });
    expect(stale.catalog.models[0]?.effects[0]?.contact_points).toBeNull();
  });

  // Decision 0029: the rain is live — settings only, nothing precomputed.
  it('gives the rain its settings and nothing else', () => {
    const { catalog } = build({
      models: [aPublishedModel({ enabledEffects: ['holo_rain'], effectSettings: { holo_rain: { intensity: 0.8 } } })],
    });
    expect(catalog.models[0]?.effects).toEqual([
      {
        effect_id: 'holo_rain',
        settings: { intensity: 0.8, speed_m_s: 3, streak_m: 0.12, trickle: 0.5, drop_px: 1 },
        contact_points: null,
        tracks: [],
      },
      // Decision 0033: the style comes with any effect — it says how all look.
      {
        effect_id: 'holo_style',
        settings: { color: '#63e6ff', color2: '#ff4fd8', tint: 0.6, scanlines_per_m: 160, scanline_strength: 0.5, glow: 0.6, pixel_px: 2 },
        contact_points: null,
        tracks: [],
      },
    ]);
  });

  it('gives the wireframe its settings, and the style the operator chose', () => {
    const { catalog } = build({
      models: [
        aPublishedModel({
          enabledEffects: ['holo_wireframe'],
          effectSettings: { holo_wireframe: { opacity: 0.6 }, holo_style: { color: '#3DFF7A', glow: 1 } },
        }),
      ],
    });
    const byId = Object.fromEntries((catalog.models[0]?.effects ?? []).map((e) => [e.effect_id, e.settings]));
    expect(byId['holo_wireframe']).toMatchObject({ opacity: 0.6, color_mix: 0, sweep_every_s: 5, sweep_direction: 'down' });
    expect(byId['holo_style']).toMatchObject({ color: '#3dff7a', color2: '#ff4fd8', glow: 1 });
  });

  it('lists no style for a model with no effect on', () => {
    const { catalog } = build({ models: [aPublishedModel({ effectSettings: { holo_style: { glow: 1 } } })] });
    expect(catalog.models[0]?.effects).toEqual([]);
  });

  it('gives the shimmer its settings, complete, and nothing else', () => {
    const { catalog } = build({
      models: [aPublishedModel({ enabledEffects: ['holo_shimmer'], effectSettings: { holo_shimmer: { glitter: 0.9 } } })],
    });
    expect(catalog.models[0]?.effects[0]).toMatchObject({
      effect_id: 'holo_shimmer',
      settings: { glitter: 0.9, hologram: 0.3, sweep_every_s: 7, sweep_direction: 'down', opacity: 1 },
      contact_points: null,
      tracks: [],
    });
  });

  it('gives a model no effects until one is turned on', () => {
    const { catalog } = build({ effectTracks: [track('anim_sit')] });
    expect(catalog.models[0]?.effects).toEqual([]);
  });

  it('links a turned-on effect to the track of each animation of the rig', () => {
    const { catalog } = build({
      models: [glitchOn],
      animations: [aPublishedAnimation({ id: 'anim_sit' })],
      effectTracks: [track('anim_sit')],
    });
    expect(catalog.models[0]?.effects).toEqual([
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
        contact_points: null,
        tracks: [
          {
            animation_id: 'anim_sit',
            url: `${LAN_BASE}/api/v1/effect-tracks/${glitchOn.id}/anim_sit`,
            content_hash: 'sha256:anim_sit',
            size_bytes: 321,
          },
        ],
      },
      expect.objectContaining({ effect_id: 'holo_style' }),
    ]);
  });

  // The track of a file since replaced would put the glitch in the wrong place.
  it('leaves out a track computed from other files, or that failed', () => {
    const { catalog } = build({
      models: [glitchOn],
      animations: [
        aPublishedAnimation({ id: 'anim_sit' }),
        aPublishedAnimation({ id: 'anim_wave' }),
        aPublishedAnimation({ id: 'anim_bow' }),
      ],
      effectTracks: [
        track('anim_sit', { modelHash: 'sha256:old' }),
        track('anim_wave', { animationHash: 'sha256:old' }),
        track('anim_bow', { contentHash: null, error: 'boom' }),
      ],
    });
    expect(catalog.models[0]?.effects[0]?.tracks).toEqual([]);
  });

  it('leaves out the track of an animation the catalog does not carry', () => {
    const { catalog } = build({
      models: [glitchOn],
      animations: [aPublishedAnimation({ id: 'anim_sit', status: 'draft' })],
      effectTracks: [track('anim_sit')],
    });
    expect(catalog.models[0]?.effects[0]?.tracks).toEqual([]);
  });
});

describe('buildCatalog — effect presets (decision 0034)', () => {
  it('serves only the presets in the app UI', () => {
    const { catalog } = build({
      effectPresets: [
        anEffectPreset({ id: 'fxp_shown', inUi: true }),
        anEffectPreset({ id: 'fxp_hidden', inUi: false }),
      ],
    });
    expect(catalog.effect_presets.map((p) => p.id)).toEqual(['fxp_shown']);
  });

  it('orders them by order, then name, whatever the input order', () => {
    const { catalog } = build({
      effectPresets: [
        anEffectPreset({ id: 'fxp_c', name: 'Б', order: 2, inUi: true }),
        anEffectPreset({ id: 'fxp_b', name: 'Б', order: 1, inUi: true }),
        anEffectPreset({ id: 'fxp_a', name: 'А', order: 1, inUi: true }),
        anEffectPreset({ id: 'fxp_z', name: 'Я', order: -5, inUi: true }),
      ],
    });
    expect(catalog.effect_presets.map((p) => p.id)).toEqual(['fxp_z', 'fxp_a', 'fxp_b', 'fxp_c']);
  });

  it('serves id, name, icon, version, order and the definition as stored, nothing else', () => {
    const preset = anEffectPreset({ inUi: true, version: 7, order: 3 });
    const { catalog } = build({ effectPresets: [preset] });
    expect(catalog.effect_presets).toEqual([
      {
        id: preset.id,
        name: preset.name,
        icon: preset.icon,
        version: 7,
        order: 3,
        definition: preset.definition,
      },
    ]);
  });

  // 00 rule 4: a field of the contract is present with its neutral value.
  it('always emits effect_presets, empty when none are in the UI', () => {
    expect(build().catalog.effect_presets).toEqual([]);
    expect(build({ effectPresets: [anEffectPreset()] }).catalog.effect_presets).toEqual([]);
  });

  it('drops and reports a preset whose stored definition no longer passes the check', () => {
    const broken = anEffectPreset({ id: 'fxp_broken', inUi: true, definition: { layers: [] } as never });
    const { catalog, skipped } = build({ effectPresets: [broken, anEffectPreset({ id: 'fxp_ok', inUi: true })] });
    expect(catalog.effect_presets.map((p) => p.id)).toEqual(['fxp_ok']);
    expect(skipped).toEqual([expect.objectContaining({ kind: 'effectPresets', id: 'fxp_broken' })]);
  });
});
