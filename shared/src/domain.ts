/**
 * Internal document shapes (03-data-model.md).
 *
 * These are `camelCase` and are NOT the wire contract — the catalog builder
 * maps them to the `snake_case` types in `catalog.ts`. Both the functions and
 * the web UI read documents, so the shapes live here rather than in either.
 */

import type { AnimationCategory, ModelKind } from './catalog';
import type { IssueSeverity, ValidationCode, ValidationStatus } from './validation';

/**
 * The structural part of a Firestore `Timestamp` that both SDKs provide.
 *
 * `firebase-admin` and the client `firebase/firestore` export different
 * `Timestamp` classes; typing against the shape keeps this package free of a
 * dependency on either.
 */
export interface TimestampLike {
  toDate(): Date;
  toMillis(): number;
}

export type EntityStatus = 'draft' | 'published' | 'unpublished';

export type RigStatus = 'active' | 'deprecated';

/** `kind` in the storage layout and in `/files/{kind}/...` (03 §3.4, 05 §5.1). */
export type EntityKind = 'models' | 'animations';

export interface FileRef {
  /** Storage path, e.g. `published/models/mdl_x/v3/model.glb`. */
  path: string;
  sizeBytes: number;
  /** `"sha256:<hex>"`, computed server-side from the bytes (00 rule 5). */
  contentHash: string;
  uploadedAt: TimestampLike;
}

export interface FileSet {
  /** Runtime file. Required to publish either entity type (04 §4.5). */
  glb?: FileRef;
  usdz?: FileRef;
  /** Source archive. Stored, never copied to `published/`, never served (00 rule 1). */
  blend?: FileRef;
  /** PNG preview. Required to publish a model (04 §4.5). */
  thumbnail?: FileRef;
}

export interface ModelMetadata {
  triangleCount: number;
  boneNames: string[];
  /** Clips embedded in the model GLB itself, if any. */
  clipNames: string[];
  /** Bounding-box height in metres. */
  heightM: number;
  textureMaxSize: number | null;
}

export interface AnimationClipMetadata {
  name: string;
  durationS: number;
}

export interface AnimationMetadata {
  clips: AnimationClipMetadata[];
  /** Bones the tracks target — what `BONES_MISSING` is checked against. */
  boneNames: string[];
}

export interface ValidationIssue {
  code: ValidationCode;
  severity: IssueSeverity;
  message: string;
}

export interface Validation {
  status: ValidationStatus;
  issues: ValidationIssue[];
  checkedAt: TimestampLike;
}

/**
 * What the phone is served for a published model, frozen at publish time.
 *
 * 03 §3.3: "Editing a published entity edits its draft only. The phone keeps
 * receiving the published snapshot until the operator publishes again." Files
 * alone are not enough for that to hold — renaming a draft or swapping its rig
 * would otherwise change the catalog without a publish. Everything the catalog
 * builder reads for a published entry comes from here, except the files, which
 * stay in `publishedFiles` where 03 §3.1 puts them.
 */
export interface ModelPublishedSnapshot {
  name: string;
  kind: ModelKind;
  rigId: string;
  capabilities: string[];
  minAppVersion: string;
  defaultAnimationId: string | null;
  tags: string[];
  /** Describes the bytes in `publishedFiles`, not the current draft. */
  metadata: ModelMetadata;
}

/** The animation counterpart of {@link ModelPublishedSnapshot}. */
export interface AnimationPublishedSnapshot {
  name: string;
  command: string;
  rigId: string;
  category: AnimationCategory;
  loop: boolean;
  minAppVersion: string;
  metadata: AnimationMetadata;
}

export interface RigDoc {
  id: string;
  name: string;
  description: string;
  /** Canonical ordered list; compatibility is judged against it (04 §4.6). */
  boneNames: string[];
  rootBone: string;
  status: RigStatus;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface ModelDoc {
  id: string;
  name: string;
  kind: ModelKind;
  rigId: string | null;
  status: EntityStatus;
  /** 0 means never published; increments only when published content changes. */
  version: number;
  draftFiles: FileSet;
  publishedFiles: FileSet | null;
  /** Frozen at publish time; `null` until first published (see above). */
  publishedSnapshot: ModelPublishedSnapshot | null;
  metadata: ModelMetadata | null;
  validation: Validation;
  capabilities: string[];
  minAppVersion: string;
  defaultAnimationId: string | null;
  tags: string[];
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  publishedAt: TimestampLike | null;
  /**
   * Metadata extracted from `draftFiles.glb` belongs to this upload only. The
   * trigger writes nothing if the id no longer matches (03 §3.4).
   */
  currentUploadId: string | null;
}

export interface AnimationDoc {
  id: string;
  name: string;
  /** Stable key, `^[a-z][a-z0-9_]{1,40}$`; unique per rig once published. */
  command: string;
  rigId: string | null;
  category: AnimationCategory;
  loop: boolean;
  status: EntityStatus;
  version: number;
  draftFiles: FileSet;
  publishedFiles: FileSet | null;
  /** Frozen at publish time; `null` until first published. */
  publishedSnapshot: AnimationPublishedSnapshot | null;
  metadata: AnimationMetadata | null;
  validation: Validation;
  minAppVersion: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  publishedAt: TimestampLike | null;
  currentUploadId: string | null;
}

/** `meta/catalog` — the counter behind the catalog `ETag` (03 §3.1). */
export interface CatalogMetaDoc {
  version: number;
  updatedAt: TimestampLike;
}

export type AuditAction = 'publish' | 'unpublish';

export interface AuditDoc {
  action: AuditAction;
  entityType: EntityKind;
  entityId: string;
  version: number;
  actorUid: string;
  at: TimestampLike;
}

/** Neutral pre-MVP defaults (01 §1.5, 03 §3.1). */
export const DEFAULT_CAPABILITIES: readonly string[] = ['pose.library'];
export const DEFAULT_MIN_APP_VERSION = '0.0.0';
