/**
 * Builders for catalog-builder inputs.
 *
 * Builders rather than shared fixture objects: every test states only the field
 * it cares about, and no test can mutate another's data.
 */

import {
  DEFAULT_CAPABILITIES,
  DEFAULT_MIN_APP_VERSION,
  type FileSet,
  type AnimationDoc,
  type FileRef,
  type ModelDoc,
  type RigDoc,
  type TimestampLike,
} from '@holo/shared';
import type { EffectPresetDefinition, EffectPresetDoc } from '@holo/shared';

export const HUMANOID_BONES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head'];

/** A `Timestamp`-shaped value; the builder only ever reads it. */
export function ts(iso: string): TimestampLike {
  const millis = new Date(iso).getTime();
  return {
    toDate: () => new Date(millis),
    toMillis: () => millis,
  };
}

export const T_CREATED = ts('2026-09-20T10:00:00Z');
export const T_PUBLISHED = ts('2026-09-21T13:50:02Z');

/** A published file set with a USDZ output next to the GLB (11 §11.4). */
export function withUsdz(files: FileSet, path: string): FileSet {
  return {
    ...files,
    outputs: {
      ...files.outputs,
      usdz: aFileRef({ path, sizeBytes: 11_223_344 }),
    },
  };
}

export function aFileRef(overrides: Partial<FileRef> = {}): FileRef {
  return {
    path: 'published/models/mdl_iris/v1/model.glb',
    sizeBytes: 12_345_678,
    contentHash: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
    uploadedAt: T_CREATED,
    ...overrides,
  };
}

export function aRig(overrides: Partial<RigDoc> = {}): RigDoc {
  return {
    id: 'rig_humanoid_f_v1',
    name: 'Humanoid female v1',
    description: '',
    boneNames: [...HUMANOID_BONES],
    rootBone: 'Hips',
    status: 'active',
    createdAt: T_CREATED,
    updatedAt: T_CREATED,
    ...overrides,
  };
}

/** A model in the state the API is allowed to serve. */
export function aPublishedModel(overrides: Partial<ModelDoc> = {}): ModelDoc {
  const id = overrides.id ?? 'mdl_iris';
  return {
    id,
    name: 'Ирис',
    kind: 'character',
    rigId: 'rig_humanoid_f_v1',
    status: 'published',
    version: 3,
    draftFiles: {
      source: aFileRef({ path: `drafts/models/${id}/up_2/source.blend` }),
      canonical: aFileRef({ path: `drafts/models/${id}/up_2/model.glb` }),
      outputs: { glb: aFileRef({ path: `drafts/models/${id}/up_2/model.glb` }) },
      thumbnail: aFileRef({ path: `drafts/models/${id}/up_2/thumbnail.png` }),
    },
    publishedFiles: {
      // The canonical GLB and the `glb` output are the same file (11 §11.3).
      canonical: aFileRef({ path: `published/models/${id}/v3/model.glb` }),
      outputs: { glb: aFileRef({ path: `published/models/${id}/v3/model.glb` }) },
      thumbnail: aFileRef({
        path: `published/models/${id}/v3/thumbnail.png`,
        sizeBytes: 184_233,
        contentHash:
          'sha256:2222222222222222222222222222222222222222222222222222222222222222',
      }),
    },
    publishedVersions: {},
    publishedSnapshot: {
      name: 'Ирис',
      kind: 'character',
      rigId: 'rig_humanoid_f_v1',
      capabilities: [...DEFAULT_CAPABILITIES],
      minAppVersion: DEFAULT_MIN_APP_VERSION,
      defaultAnimationId: null,
      tags: [],
      metadata: {
        triangleCount: 24_000,
        boneNames: [...HUMANOID_BONES],
        clipNames: [],
        heightM: 1.68,
        textureMaxSize: 2048,
      },
    },
    metadata: {
      triangleCount: 24_000,
      boneNames: [...HUMANOID_BONES],
      clipNames: [],
      heightM: 1.68,
      textureMaxSize: 2048,
    },
    validation: { status: 'ok', issues: [], checkedAt: T_CREATED },
    capabilities: [...DEFAULT_CAPABILITIES],
    minAppVersion: DEFAULT_MIN_APP_VERSION,
    defaultAnimationId: null,
    tags: [],
    createdAt: T_CREATED,
    updatedAt: T_CREATED,
    publishedAt: T_PUBLISHED,
    currentUploadId: 'up_2',
    ...overrides,
  };
}

/** A model that has never been published — the API must not reveal it. */
export function aDraftModel(overrides: Partial<ModelDoc> = {}): ModelDoc {
  const id = overrides.id ?? 'mdl_draft';
  return aPublishedModel({
    id,
    status: 'draft',
    version: 0,
    publishedFiles: null,
    publishedSnapshot: null,
    publishedAt: null,
    ...overrides,
  });
}

function animationGlb(id: string): FileRef {
  return aFileRef({
    path: `published/animations/${id}/v2/animation.glb`,
    sizeBytes: 812_345,
    contentHash: 'sha256:3333333333333333333333333333333333333333333333333333333333333333',
  });
}

export function aPublishedAnimation(overrides: Partial<AnimationDoc> = {}): AnimationDoc {
  const id = overrides.id ?? 'anim_sit';
  return {
    id,
    name: 'Сядь',
    command: 'sit',
    rigId: 'rig_humanoid_f_v1',
    category: 'pose',
    loop: false,
    status: 'published',
    version: 2,
    draftFiles: {
      source: aFileRef({ path: `drafts/animations/${id}/up_1/source.blend` }),
      canonical: aFileRef({ path: `drafts/animations/${id}/up_1/animation.glb` }),
      outputs: { glb: aFileRef({ path: `drafts/animations/${id}/up_1/animation.glb` }) },
    },
    publishedFiles: {
      canonical: animationGlb(id),
      outputs: { glb: animationGlb(id) },
    },
    publishedVersions: {},
    publishedSnapshot: {
      name: 'Сядь',
      command: 'sit',
      rigId: 'rig_humanoid_f_v1',
      category: 'pose',
      loop: false,
      minAppVersion: DEFAULT_MIN_APP_VERSION,
      metadata: {
        clips: [{ name: 'sit', durationS: 2.4 }],
        boneNames: [...HUMANOID_BONES],
      },
    },
    metadata: { clips: [{ name: 'sit', durationS: 2.4 }], boneNames: [...HUMANOID_BONES] },
    validation: { status: 'ok', issues: [], checkedAt: T_CREATED },
    minAppVersion: DEFAULT_MIN_APP_VERSION,
    createdAt: T_CREATED,
    updatedAt: T_CREATED,
    publishedAt: ts('2026-09-21T13:51:40Z'),
    currentUploadId: 'up_1',
    ...overrides,
  };
}

/** A definition of the studio's kind: layers, curves, colours (decision 0034). */
export function anEffectDefinition(overrides: Partial<EffectPresetDefinition> = {}): EffectPresetDefinition {
  return {
    trigger: 'place',
    duration_s: 2.5,
    loop: false,
    layers: [
      {
        type: 'materialize',
        enabled: true,
        speed: 1.2,
        direction: 'up',
        colors: ['#ff6a1a', '#ffd36b'],
        alpha: { ramp: [0, 1], seconds: 1.5, delay_s: 0.2, loop: 'once', ease: 'out' },
      },
      { type: 'glow', strength: { pulse: [0.4, 1], hz: 2 }, flick: { flicker: [0, 1], hz: 12 } },
    ],
    ...overrides,
  };
}

/** A stored preset, not in the UI unless said so. */
export function anEffectPreset(overrides: Partial<EffectPresetDoc> = {}): EffectPresetDoc {
  return {
    id: 'fxp_01J8ZZZZZZZZZZZZZZZZZZZZZZ',
    name: 'Сборка',
    icon: 'sparkle',
    version: 1,
    inUi: false,
    order: 0,
    definition: anEffectDefinition(),
    createdAt: T_PUBLISHED,
    updatedAt: T_PUBLISHED,
    createdBy: 'operator-uid',
    updatedBy: 'operator-uid',
    ...overrides,
  };
}
