/**
 * Builders for the pure rule tests.
 *
 * The rules are a function of an inspection, not of a file, so the fixtures are
 * inspections. Parsing a real GLB into one is the converter's job and is tested
 * there; mixing the two would make a rule test fail for a parser reason.
 */

import type { FileRef, RigDoc, TimestampLike, Validation } from '../../src/domain';
import type { GlbInspection, GlbInspectionResult } from '../../src/glb-inspection';

export const DEFAULT_BONES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head'];

export function ts(iso: string): TimestampLike {
  const millis = new Date(iso).getTime();
  return { toDate: () => new Date(millis), toMillis: () => millis };
}

export const T_CREATED = ts('2026-09-20T10:00:00Z');

export function aFileRef(overrides: Partial<FileRef> = {}): FileRef {
  return {
    path: 'drafts/models/mdl_x/up_1/model.glb',
    sizeBytes: 12_345,
    contentHash: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
    uploadedAt: T_CREATED,
    ...overrides,
  };
}

export function aRig(overrides: Partial<RigDoc> = {}): RigDoc {
  return {
    id: 'rig_humanoid_min_v1',
    name: 'Humanoid minimal v1',
    description: '',
    boneNames: [...DEFAULT_BONES],
    rootBone: 'Hips',
    status: 'active',
    createdAt: T_CREATED,
    updatedAt: T_CREATED,
    ...overrides,
  };
}

/** A model GLB that raises nothing. Each test changes exactly one field. */
export function aModelInspection(overrides: Partial<GlbInspection> = {}): GlbInspection {
  return {
    triangleCount: 24_000,
    boneNames: [...DEFAULT_BONES],
    clips: [],
    heightM: 1.68,
    textureMaxSize: 2048,
    hasSkin: true,
    textureCount: 1,
    missingTextures: [],
    ...overrides,
  };
}

/** An animation GLB that raises nothing: armature and one clip, no meshes. */
export function anAnimationInspection(overrides: Partial<GlbInspection> = {}): GlbInspection {
  return {
    triangleCount: 0,
    boneNames: [...DEFAULT_BONES],
    clips: [{ name: 'sit', durationS: 2.4 }],
    heightM: 0,
    textureMaxSize: null,
    hasSkin: false,
    textureCount: 0,
    missingTextures: [],
    ...overrides,
  };
}

export function ok(inspection: GlbInspection): GlbInspectionResult {
  return { ok: true, inspection };
}

export const OK_VALIDATION: Validation = { status: 'ok', issues: [], checkedAt: T_CREATED };
