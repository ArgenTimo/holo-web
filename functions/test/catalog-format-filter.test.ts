/**
 * `GET /catalog?format=` (05 §5.2) — an app that can load exactly one runtime
 * format should not have to filter `files` on every entry, nor be told about
 * files it cannot open.
 */
import { describe, expect, it } from 'vitest';

import { buildCatalog } from '../src/lib/catalog-builder';
import { ProxyFileUrlStrategy } from '../src/lib/file-url-strategy';
import {
  aPublishedAnimation,
  aPublishedModel,
  aRig,
  withUsdz,
} from './support/fixtures';

const fileUrls = new ProxyFileUrlStrategy('http://192.168.1.20:5000');

/** `mdl_both` has GLB and USDZ; `mdl_glb_only` has GLB alone. */
function build(format?: 'glb' | 'usdz') {
  const model = aPublishedModel({ id: 'mdl_both' });
  const animation = aPublishedAnimation({ id: 'anim_both' });

  return buildCatalog({
    catalogVersion: 5,
    generatedAt: new Date('2026-09-21T14:03:11Z'),
    rigs: [aRig({ id: 'rig_humanoid_f_v1' }), aRig({ id: 'rig_only_glb' })],
    models: [
      {
        ...model,
        publishedFiles: withUsdz(model.publishedFiles!, 'published/models/mdl_both/v3/model.usdz'),
      },
      aPublishedModel({
        id: 'mdl_glb_only',
        publishedSnapshot: {
          ...aPublishedModel().publishedSnapshot!,
          rigId: 'rig_only_glb',
        },
      }),
    ],
    animations: [
      {
        ...animation,
        publishedFiles: withUsdz(
          animation.publishedFiles!,
          'published/animations/anim_both/v2/animation.usdz',
        ),
      },
      aPublishedAnimation({ id: 'anim_glb_only' }),
    ],
    fileUrls,
    ...(format ? { format } : {}),
  });
}

describe('buildCatalog — without a format filter', () => {
  it('returns every entry with every format, as before', () => {
    const { catalog } = build();

    expect(catalog.models.map((m) => m.id)).toEqual(['mdl_both', 'mdl_glb_only']);
    expect(catalog.models[0]!.files.map((f) => f.format)).toEqual(['glb', 'usdz']);
    expect(catalog.animations.map((a) => a.id)).toEqual(['anim_both', 'anim_glb_only']);
  });
});

describe('buildCatalog — ?format=usdz', () => {
  it('keeps only entries that have a USDZ', () => {
    const { catalog } = build('usdz');

    expect(catalog.models.map((m) => m.id)).toEqual(['mdl_both']);
    expect(catalog.animations.map((a) => a.id)).toEqual(['anim_both']);
  });

  it('leaves only the USDZ in files', () => {
    const { catalog } = build('usdz');

    expect(catalog.models[0]!.files.map((f) => f.format)).toEqual(['usdz']);
    expect(catalog.models[0]!.files[0]!.url).toBe(
      'http://192.168.1.20:5000/api/v1/files/models/mdl_both/v3/model.usdz',
    );
    expect(catalog.animations[0]!.files.map((f) => f.format)).toEqual(['usdz']);
  });

  it('recomputes rigs over what is left', () => {
    const unfiltered = build().catalog;
    const filtered = build('usdz').catalog;

    expect(unfiltered.rigs.map((r) => r.id)).toEqual(['rig_humanoid_f_v1', 'rig_only_glb']);
    // rig_only_glb is referenced only by an entry that the filter dropped.
    expect(filtered.rigs.map((r) => r.id)).toEqual(['rig_humanoid_f_v1']);
  });

  // The PNG is not a runtime format and has nothing to do with the filter.
  it('leaves the thumbnail alone', () => {
    const { catalog } = build('usdz');

    expect(catalog.models[0]!.thumbnail.url).toContain('/thumbnail.png');
  });

  it('changes nothing else about an entry', () => {
    const unfiltered = build().catalog.models.find((m) => m.id === 'mdl_both')!;
    const filtered = build('usdz').catalog.models[0]!;

    expect({ ...filtered, files: undefined }).toEqual({ ...unfiltered, files: undefined });
  });
});

describe('buildCatalog — ?format=glb', () => {
  it('keeps every entry, since all of them have a GLB', () => {
    const { catalog } = build('glb');

    expect(catalog.models.map((m) => m.id)).toEqual(['mdl_both', 'mdl_glb_only']);
    expect(catalog.models[0]!.files.map((f) => f.format)).toEqual(['glb']);
  });

  it('returns an empty catalog rather than an error when nothing matches', () => {
    const { catalog, skipped } = buildCatalog({
      catalogVersion: 5,
      generatedAt: new Date('2026-09-21T14:03:11Z'),
      rigs: [aRig()],
      models: [aPublishedModel()],
      animations: [],
      fileUrls,
      format: 'usdz',
    });

    expect(catalog.models).toEqual([]);
    expect(catalog.rigs).toEqual([]);
    // Being absent from a filtered view is the requested behaviour, not a fault.
    expect(skipped).toEqual([]);
  });
});
