/**
 * 03 §3.3 and §3.5 — what a publish does, decided before anything is written.
 *
 * The two rules that are easy to get wrong and impossible to notice going
 * wrong: the version increments only on a content change, and the catalog
 * counter moves if and only if the catalog changes.
 */
import { describe, expect, it } from 'vitest';

import type { FileRef, FileSet, ModelPublishedSnapshot } from '../src/domain';
import { planPublish, publishedFileSetOf, publishedPath, type PlanInput } from '../src/publish-plan';
import { T_CREATED } from './support/fixtures';

function ref(path: string, hash: string, sizeBytes = 1000): FileRef {
  return { path, sizeBytes, contentHash: `sha256:${hash.repeat(64).slice(0, 64)}`, uploadedAt: T_CREATED };
}

const DRAFT_GLB = ref('drafts/models/mdl_x/up_2/model.glb', 'a');
const DRAFT_THUMB = ref('drafts/models/mdl_x/up_2/thumbnail.png', 'b');

function draftFiles(overrides: Partial<FileSet> = {}): FileSet {
  return {
    source: ref('drafts/models/mdl_x/up_2/source.blend', 'f'),
    canonical: DRAFT_GLB,
    outputs: { glb: DRAFT_GLB },
    thumbnail: DRAFT_THUMB,
    ...overrides,
  };
}

const SNAPSHOT: ModelPublishedSnapshot = {
  name: 'Ирис',
  kind: 'character',
  rigId: 'rig_x',
  capabilities: ['pose.library'],
  minAppVersion: '0.0.0',
  defaultAnimationId: null,
  tags: [],
  metadata: {
    triangleCount: 12,
    boneNames: ['Hips'],
    clipNames: [],
    heightM: 1.7,
    textureMaxSize: 64,
  },
};

function plan(overrides: Partial<PlanInput> = {}) {
  return planPublish({
    kind: 'models',
    entityId: 'mdl_x',
    status: 'draft',
    version: 0,
    draftFiles: draftFiles(),
    publishedFiles: null,
    nextSnapshot: SNAPSHOT,
    publishedSnapshot: null,
    ...overrides,
  });
}

describe('the first publish', () => {
  it('produces version 1 from version 0', () => {
    expect(plan().version).toBe(1);
  });

  it('copies the canonical GLB, the outputs and the thumbnail', () => {
    expect(plan().copies).toEqual([
      {
        from: 'drafts/models/mdl_x/up_2/model.glb',
        to: 'published/models/mdl_x/v1/model.glb',
        role: 'canonical',
      },
      {
        from: 'drafts/models/mdl_x/up_2/thumbnail.png',
        to: 'published/models/mdl_x/v1/thumbnail.png',
        role: 'thumbnail',
      },
      {
        from: 'drafts/models/mdl_x/up_2/model.glb',
        to: 'published/models/mdl_x/v1/model.glb',
        role: 'glb',
      },
    ]);
  });

  // 11 §11.3 — the canonical GLB and the `glb` output are the same file.
  it('copies that one file once, under two roles', () => {
    const destinations = plan().copies.map((c) => c.to);

    expect(new Set(destinations).size).toBe(2);
  });

  // 00 rule 1 / 11 §11.3.
  it('never copies the source', () => {
    expect(plan().copies.map((c) => c.from)).not.toContain(
      'drafts/models/mdl_x/up_2/source.blend',
    );
  });

  it('changes the catalog', () => {
    expect(plan().catalogChanged).toBe(true);
  });
});

describe('publishing again', () => {
  const publishedFiles: FileSet = {
    canonical: ref('published/models/mdl_x/v3/model.glb', 'a'),
    outputs: { glb: ref('published/models/mdl_x/v3/model.glb', 'a') },
    thumbnail: ref('published/models/mdl_x/v3/thumbnail.png', 'b'),
  };

  const alreadyPublished: Partial<PlanInput> = {
    status: 'published',
    version: 3,
    publishedFiles,
    publishedSnapshot: SNAPSHOT,
  };

  // 03 §3.3 — the version increments only when the content changes.
  it('keeps the version when nothing changed', () => {
    const result = plan(alreadyPublished);

    expect(result.contentChanged).toBe(false);
    expect(result.version).toBe(3);
  });

  // 03 §3.5 invariant 2: the counter moves if and only if the catalog changes.
  // Otherwise every phone re-downloads the catalog for nothing.
  it('does not touch the catalog when nothing changed', () => {
    expect(plan(alreadyPublished).catalogChanged).toBe(false);
  });

  it('increments the version when the GLB changed', () => {
    const replaced = ref('drafts/models/mdl_x/up_9/model.glb', 'c');
    const result = plan({
      ...alreadyPublished,
      draftFiles: draftFiles({ canonical: replaced, outputs: { glb: replaced } }),
    });

    expect(result.contentChanged).toBe(true);
    expect(result.version).toBe(4);
    expect(result.copies[0]?.to).toBe('published/models/mdl_x/v4/model.glb');
  });

  it('increments the version when only the thumbnail changed', () => {
    const result = plan({
      ...alreadyPublished,
      draftFiles: draftFiles({ thumbnail: ref('drafts/models/mdl_x/up_9/thumbnail.png', 'd') }),
    });

    expect(result.version).toBe(4);
  });

  it('increments the version when a format was added (11 §11.4)', () => {
    const usdz = ref('drafts/models/mdl_x/up_2/model.usdz', 'e');
    const result = plan({
      ...alreadyPublished,
      draftFiles: draftFiles({ outputs: { glb: DRAFT_GLB, usdz } }),
    });

    expect(result.contentChanged).toBe(true);
    expect(result.version).toBe(4);
    expect(result.copies.map((c) => c.role)).toContain('usdz');
  });

  // A rename is a catalog change without a content change: the bytes at the
  // published URL are the same, so the version does not move — but the phone
  // must be told (03 §3.3).
  it('changes the catalog without a new version when only the name changed', () => {
    const result = plan({
      ...alreadyPublished,
      nextSnapshot: { ...SNAPSHOT, name: 'Ирис v2' },
    });

    expect(result.contentChanged).toBe(false);
    expect(result.version).toBe(3);
    expect(result.catalogChanged).toBe(true);
  });

  it('changes the catalog when an unpublished entity is published again', () => {
    const result = plan({ ...alreadyPublished, status: 'unpublished' });

    expect(result.contentChanged).toBe(false);
    expect(result.version).toBe(3);
    // The entry reappears in the catalog, so the phone has to hear about it.
    expect(result.catalogChanged).toBe(true);
  });

  // 03 §3.5 invariant 1 — a published path is never overwritten.
  it('never writes over a previous version’s paths when content changed', () => {
    const replaced = ref('drafts/models/mdl_x/up_9/model.glb', 'c');
    const result = plan({
      ...alreadyPublished,
      draftFiles: draftFiles({ canonical: replaced, outputs: { glb: replaced } }),
    });

    for (const copy of result.copies) {
      expect(copy.to).toContain('/v4/');
      expect(copy.to).not.toContain('/v3/');
    }
  });
});

describe('publishedFileSetOf', () => {
  it('moves the paths and keeps the hashes, which describe the same bytes', () => {
    const result = plan();
    const files = publishedFileSetOf(result, draftFiles());

    expect(files.canonical?.path).toBe('published/models/mdl_x/v1/model.glb');
    expect(files.canonical?.contentHash).toBe(DRAFT_GLB.contentHash);
    expect(files.outputs.glb?.path).toBe('published/models/mdl_x/v1/model.glb');
    expect(files.thumbnail?.path).toBe('published/models/mdl_x/v1/thumbnail.png');
  });

  // The field the catalog builder never reads, and must never be able to.
  it('carries no source', () => {
    expect(publishedFileSetOf(plan(), draftFiles()).source).toBeUndefined();
  });
});

describe('publishedPath', () => {
  it('is the layout 03 §3.4 specifies', () => {
    expect(publishedPath('animations', 'anim_x', 2, 'animation.glb')).toBe(
      'published/animations/anim_x/v2/animation.glb',
    );
  });
});
