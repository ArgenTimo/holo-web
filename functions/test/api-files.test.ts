/**
 * `GET /api/v1/files/...` — which bytes a request can reach (05 §5.1).
 *
 * The path in the URL is never used to open a file: it is looked up in the
 * record. That is the whole security property of the endpoint, and it is a
 * pure function, so it is tested as one.
 */
import { describe, expect, it } from 'vitest';

import type { FileRef, FileSet, ModelDoc } from '@holo/shared';

import { findPublishedFile } from '../src/api/files';
import { T_CREATED, aFileRef, aPublishedModel } from './support/fixtures';

function fileSet(version: number, hash: string): FileSet {
  const glb = aFileRef({
    path: `published/models/mdl_x/v${version}/model.glb`,
    contentHash: `sha256:${hash.repeat(64).slice(0, 64)}`,
  });
  return {
    canonical: glb,
    outputs: { glb },
    thumbnail: aFileRef({ path: `published/models/mdl_x/v${version}/thumbnail.png` }),
  };
}

function aModel(overrides: Partial<ModelDoc> = {}): ModelDoc {
  return {
    ...aPublishedModel({ id: 'mdl_x' }),
    publishedFiles: fileSet(2, 'b'),
    publishedVersions: { v1: fileSet(1, 'a'), v2: fileSet(2, 'b') },
    ...overrides,
  };
}

describe('findPublishedFile', () => {
  it('finds a file of the current published version', () => {
    const found = findPublishedFile(aModel(), 'published/models/mdl_x/v2/model.glb');

    expect(found?.path).toBe('published/models/mdl_x/v2/model.glb');
  });

  // 00 rule 2 / acceptance step 11: a phone mid-download must not break when
  // the operator publishes again.
  it('finds a file of a PREVIOUS published version', () => {
    const found = findPublishedFile(aModel(), 'published/models/mdl_x/v1/model.glb');

    expect(found?.path).toBe('published/models/mdl_x/v1/model.glb');
    // The hash is the older one: it describes those bytes, not the new ones.
    expect(found?.contentHash).toContain('aaaa');
  });

  it('finds the thumbnail as well as the runtime files', () => {
    expect(findPublishedFile(aModel(), 'published/models/mdl_x/v2/thumbnail.png')).not.toBeNull();
  });

  // 03 §3.3 — unpublishing does not delete files.
  it('keeps serving an unpublished entity’s files', () => {
    const found = findPublishedFile(
      aModel({ status: 'unpublished' }),
      'published/models/mdl_x/v1/model.glb',
    );

    expect(found).not.toBeNull();
  });

  describe('what it must never reach', () => {
    // The draft is where the source lives, and the source is never served
    // (11 §11.3).
    it.each([
      'drafts/models/mdl_x/up_1/source.blend',
      'drafts/models/mdl_x/up_1/model.glb',
      'published/models/mdl_other/v1/model.glb',
      'published/models/mdl_x/v9/model.glb',
      'published/models/mdl_x/v1/../../../secret',
      'published/models/mdl_x/v1/model.usdz',
      '',
    ])('refuses %j', (path) => {
      expect(findPublishedFile(aModel(), path)).toBeNull();
    });

    it('refuses everything for an entity that was never published', () => {
      const draft = aModel({ publishedFiles: null, publishedVersions: {} });

      expect(findPublishedFile(draft, 'published/models/mdl_x/v1/model.glb')).toBeNull();
    });

    it('survives a record written before publishedVersions existed', () => {
      const old = { ...aModel(), publishedVersions: undefined } as unknown as ModelDoc;

      expect(findPublishedFile(old, 'published/models/mdl_x/v2/model.glb')).not.toBeNull();
      expect(findPublishedFile(old, 'published/models/mdl_x/v1/model.glb')).toBeNull();
    });
  });
});
