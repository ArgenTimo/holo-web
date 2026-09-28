/**
 * Document factories (03).
 *
 * New documents are built here so that every writer — the web UI, the seed
 * script, the converter — produces the same shape with the same defaults. A
 * field added to a document in `domain.ts` fails to compile here until it has
 * been given a default, which is the point.
 *
 * Timestamps are passed in rather than read: the caller supplies its own SDK's
 * `Timestamp`, and this package stays free of a dependency on either SDK.
 */

import { DEFAULT_CAPABILITIES } from './capabilities';
import type { AnimationCategory } from './catalog';
import {
  DEFAULT_MIN_APP_VERSION,
  type AnimationDoc,
  type ModelDoc,
  type RigDoc,
  type TimestampLike,
} from './domain';

/** A document as it is stored: Firestore keeps the id in the reference. */
export type Stored<T extends { id: string }> = Omit<T, 'id'>;

export interface NewRigInput {
  name: string;
  description?: string;
  boneNames: string[];
  rootBone: string;
}

export function newRigDoc(input: NewRigInput, now: TimestampLike): Stored<RigDoc> {
  return {
    name: input.name,
    description: input.description ?? '',
    boneNames: [...input.boneNames],
    rootBone: input.rootBone,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
}

export interface NewModelInput {
  name: string;
  rigId?: string | null;
  tags?: string[];
}

export function newModelDoc(input: NewModelInput, now: TimestampLike): Stored<ModelDoc> {
  return {
    name: input.name,
    kind: 'character',
    rigId: input.rigId ?? null,
    status: 'draft',
    // 0 means never published (03 §3.1).
    version: 0,
    draftFiles: { outputs: {} },
    publishedFiles: null,
    publishedSnapshot: null,
    publishedVersions: {},
    metadata: null,
    // Nothing has been uploaded yet, so nothing has been checked yet.
    validation: { status: 'pending', issues: [], checkedAt: now },
    capabilities: [...DEFAULT_CAPABILITIES],
    minAppVersion: DEFAULT_MIN_APP_VERSION,
    defaultAnimationId: null,
    tags: [...(input.tags ?? [])],
    createdAt: now,
    updatedAt: now,
    publishedAt: null,
    currentUploadId: null,
  };
}

export interface NewAnimationInput {
  name: string;
  command?: string;
  rigId?: string | null;
  category?: AnimationCategory;
  loop?: boolean;
  /** Set when extracted from a model's embedded clip (11 §11.7). */
  source?: { modelId: string; clipName: string };
}

export function newAnimationDoc(
  input: NewAnimationInput,
  now: TimestampLike,
): Stored<AnimationDoc> {
  return {
    name: input.name,
    // Empty until the operator sets it; publish refuses an empty command
    // (04 §4.5), and a guessed one would be worse than none (11 §11.7).
    command: input.command ?? '',
    rigId: input.rigId ?? null,
    category: input.category ?? 'pose',
    loop: input.loop ?? false,
    status: 'draft',
    version: 0,
    draftFiles: { outputs: {} },
    publishedFiles: null,
    publishedSnapshot: null,
    publishedVersions: {},
    metadata: null,
    validation: { status: 'pending', issues: [], checkedAt: now },
    sourceModelId: input.source?.modelId ?? null,
    sourceClipName: input.source?.clipName ?? null,
    minAppVersion: DEFAULT_MIN_APP_VERSION,
    createdAt: now,
    updatedAt: now,
    publishedAt: null,
    currentUploadId: null,
  };
}
