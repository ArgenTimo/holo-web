/**
 * 04 §4.6 / 09 §9.2 — "A change that makes a published entity fail
 * BONES_MISSING is rejected with the list of affected entities."
 */
import { describe, expect, it } from 'vitest';

import type { AnimationDoc, ModelDoc } from '../src/domain';
import { parseBoneList, rigEditImpact } from '../src/rig-edit';
import { DEFAULT_BONES, T_CREATED, aRig } from './support/fixtures';

const RIG = aRig();

function aModel(overrides: Partial<ModelDoc> = {}): ModelDoc {
  const metadata = {
    triangleCount: 1,
    boneNames: [...DEFAULT_BONES],
    clipNames: [],
    heightM: 1.7,
    textureMaxSize: null,
  };
  return {
    id: 'mdl_x',
    name: 'Ирис',
    kind: 'character',
    rigId: RIG.id,
    status: 'published',
    version: 1,
    draftFiles: { outputs: {} },
    publishedFiles: null,
    publishedSnapshot: {
      name: 'Ирис',
      kind: 'character',
      rigId: RIG.id,
      capabilities: [],
      minAppVersion: '0.0.0',
      defaultAnimationId: null,
      tags: [],
      metadata,
    },
    publishedVersions: {},
    metadata,
    validation: { status: 'ok', issues: [], checkedAt: T_CREATED },
    capabilities: [],
    minAppVersion: '0.0.0',
    defaultAnimationId: null,
    tags: [],
    createdAt: T_CREATED,
    updatedAt: T_CREATED,
    publishedAt: T_CREATED,
    currentUploadId: null,
    ...overrides,
  };
}

function anAnimation(overrides: Partial<AnimationDoc> = {}): AnimationDoc {
  const metadata = { clips: [{ name: 'sit', durationS: 1 }], boneNames: ['Hips', 'Spine'] };
  return {
    id: 'anim_x',
    name: 'Сядь',
    command: 'sit',
    rigId: RIG.id,
    category: 'pose',
    loop: false,
    status: 'published',
    version: 1,
    draftFiles: { outputs: {} },
    publishedFiles: null,
    publishedSnapshot: {
      name: 'Сядь',
      command: 'sit',
      rigId: RIG.id,
      category: 'pose',
      loop: false,
      minAppVersion: '0.0.0',
      metadata,
    },
    publishedVersions: {},
    metadata,
    validation: { status: 'ok', issues: [], checkedAt: T_CREATED },
    minAppVersion: '0.0.0',
    createdAt: T_CREATED,
    updatedAt: T_CREATED,
    publishedAt: T_CREATED,
    currentUploadId: null,
    ...overrides,
  };
}

function impact(nextBoneNames: string[], models: ModelDoc[] = [], animations: AnimationDoc[] = []) {
  return rigEditImpact({ rig: RIG, nextBoneNames, models, animations });
}

describe('a harmless edit', () => {
  it('breaks nothing when the bones are unchanged', () => {
    expect(impact([...DEFAULT_BONES], [aModel()], [anAnimation()])).toEqual({
      breaks: [],
      warns: [],
    });
  });

  // A model may carry more bones than the rig (BONES_EXTRA is a warning), so
  // removing one the model still has is fine for the model.
  it('breaks nothing when a bone is removed that the animation does not target', () => {
    expect(impact(['Hips', 'Spine', 'Chest', 'Neck'], [aModel()], [anAnimation()]).breaks).toEqual(
      [],
    );
  });
});

describe('an edit that breaks published content', () => {
  // Adding a bone the published model does not have: every animation for the
  // rig would target something it lacks.
  it('rejects adding a bone the published model lacks, and names it', () => {
    const result = impact([...DEFAULT_BONES, 'Tail_01'], [aModel()]);

    expect(result.breaks).toEqual([
      { kind: 'models', id: 'mdl_x', name: 'Ирис', bones: ['Tail_01'] },
    ]);
  });

  it('rejects removing a bone a published animation targets', () => {
    const result = impact(['Hips', 'Chest', 'Neck', 'Head'], [], [anAnimation()]);

    expect(result.breaks).toEqual([
      { kind: 'animations', id: 'anim_x', name: 'Сядь', bones: ['Spine'] },
    ]);
  });

  it('lists every affected entity, not just the first', () => {
    const result = impact(
      [...DEFAULT_BONES, 'Tail_01'],
      [aModel({ id: 'mdl_a' }), aModel({ id: 'mdl_b' })],
    );

    expect(result.breaks.map((b) => b.id)).toEqual(['mdl_a', 'mdl_b']);
  });

  // The published snapshot describes the bytes the phone already has; the
  // draft may have moved on (03 §3.3).
  it('judges a published entity by its snapshot, not its draft', () => {
    const model = aModel({
      // The draft has the new bone; the published bytes do not.
      metadata: {
        triangleCount: 1,
        boneNames: [...DEFAULT_BONES, 'Tail_01'],
        clipNames: [],
        heightM: 1.7,
        textureMaxSize: null,
      },
    });

    expect(impact([...DEFAULT_BONES, 'Tail_01'], [model]).breaks).toHaveLength(1);
  });
});

describe('drafts', () => {
  // A draft failing is the operator's problem to fix, not a reason to refuse
  // the edit: nothing on a phone depends on it.
  it('warns rather than rejects', () => {
    const draft = aModel({ status: 'draft', publishedSnapshot: null });
    const result = impact([...DEFAULT_BONES, 'Tail_01'], [draft]);

    expect(result.breaks).toEqual([]);
    expect(result.warns).toEqual([
      { kind: 'models', id: 'mdl_x', name: 'Ирис', bones: ['Tail_01'] },
    ]);
  });

  it('ignores an entity that has never been converted', () => {
    const fresh = aModel({ status: 'draft', publishedSnapshot: null, metadata: null });

    expect(impact([...DEFAULT_BONES, 'Tail_01'], [fresh])).toEqual({ breaks: [], warns: [] });
  });
});

describe('other rigs', () => {
  it('ignores entities on a different rig', () => {
    const other = aModel({ rigId: 'rig_other' });

    expect(impact([...DEFAULT_BONES, 'Tail_01'], [other])).toEqual({ breaks: [], warns: [] });
  });
});

describe('parseBoneList (06 §6.1)', () => {
  it('takes one name per line and trims them', () => {
    expect(parseBoneList('Hips\n  Spine  \nHead\n')).toEqual(['Hips', 'Spine', 'Head']);
  });

  it('drops blank lines', () => {
    expect(parseBoneList('Hips\n\n\nSpine\n   \n')).toEqual(['Hips', 'Spine']);
  });

  // Compatibility is by name, so a duplicate means nothing — and would make
  // bone_count in the catalog disagree with reality.
  it('drops duplicates, keeping the first', () => {
    expect(parseBoneList('Hips\nSpine\nHips')).toEqual(['Hips', 'Spine']);
  });

  it('is empty for empty input', () => {
    expect(parseBoneList('')).toEqual([]);
    expect(parseBoneList('   \n\n  ')).toEqual([]);
  });
});
