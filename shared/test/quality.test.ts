/**
 * Decision 0038 — texture quality tiers: which file a client gets, the catalog filter, and that a publish carries
 * the tiers along with everything else.
 */
import { describe, expect, it } from 'vitest';

import { onlyQuality, type CatalogFile } from '../src/catalog';
import type { FileRef, FileSet } from '../src/domain';
import { planPublish, publishedFileSetOf } from '../src/publish-plan';
import { pickQuality, tierFilename, tiersBelow } from '../src/quality';
import { T_CREATED } from './support/fixtures';

const file = (quality: CatalogFile['quality'], texture_px?: number, format: CatalogFile['format'] = 'glb'): CatalogFile => ({
  format, url: `https://x/${format}/${quality}`, content_hash: 'sha256:0', size_bytes: 1, ...(quality ? { quality } : {}),
  ...(texture_px ? { texture_px } : {}),
});

describe('pickQuality', () => {
  it('takes the largest file not above the wanted tier', () => {
    expect(pickQuality(['very_low', 'low', 'medium', 'high'], 8192, 'medium')).toBe('medium');
    expect(pickQuality(['very_low', 'low'], 8192, 'high')).toBe('low');
  });
  it('takes the original when it is small enough', () => {
    expect(pickQuality(['very_low'], 1024, 'medium')).toBe('original');
  });
  it('falls back to the smallest when nothing is small enough', () => {
    expect(pickQuality(['low'], 8192, 'very_low')).toBe('low');
  });
  it('makes only tiers below the original', () => {
    expect(tiersBelow(2048)).toEqual(['very_low', 'low']);
    expect(tierFilename('medium')).toBe('model.q2048.glb');
  });
});

describe('onlyQuality', () => {
  const entry = { id: 'm', files: [file('original', 8192), file(undefined, undefined, 'usdz'), file('high', 4096), file('medium', 2048)] };
  it('leaves one GLB — the chosen tier — and every other format', () => {
    const narrowed = onlyQuality(entry, 'medium');
    expect(narrowed.files.map((f) => `${f.format}:${f.quality ?? '-'}`)).toEqual(['usdz:-', 'glb:medium']);
  });
  it('changes nothing for a model without tiers', () => {
    const plain = { id: 'p', files: [file(undefined), file(undefined, undefined, 'fbx')] };
    expect(onlyQuality(plain, 'low')).toBe(plain);
  });
});

describe('publish with tiers', () => {
  const ref = (path: string, hash: string): FileRef => ({ path, sizeBytes: 1, contentHash: `sha256:${hash.repeat(64).slice(0, 64)}`, uploadedAt: T_CREATED });
  const glb = ref('drafts/models/m/up/model.glb', 'a');
  const draft: FileSet = {
    canonical: glb, outputs: { glb }, thumbnail: ref('drafts/models/m/up/thumbnail.png', 'b'),
    tiers: { medium: ref('drafts/models/m/up/model.q2048.glb', 'c') }, textureMaxPx: 8192,
  };
  const input = {
    kind: 'models' as const, entityId: 'm', status: 'draft' as const, version: 0, draftFiles: draft, publishedFiles: null,
    nextSnapshot: {} as never, publishedSnapshot: null,
  };
  it('copies each tier to the version path and records it', () => {
    const plan = planPublish(input);
    expect(plan.copies.find((c) => c.role === 'tier:medium')?.to).toBe('published/models/m/v1/model.q2048.glb');
    const published = publishedFileSetOf(plan, draft);
    expect(published.tiers?.medium?.path).toBe('published/models/m/v1/model.q2048.glb');
    expect(published.textureMaxPx).toBe(8192);
  });
  it('treats newly made tiers as new content', () => {
    const before = { ...draft, tiers: undefined };
    const plan = planPublish({ ...input, status: 'published', version: 1, publishedFiles: before });
    expect(plan.contentChanged).toBe(true);
  });
});
