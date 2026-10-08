/**
 * Internal document shapes (03-data-model.md).
 *
 * These are `camelCase` and are NOT the wire contract — the catalog builder
 * maps them to the `snake_case` types in `catalog.ts`. Both the functions and
 * the web UI read documents, so the shapes live here rather than in either.
 */

import type { AnimationCategory, ModelKind, RuntimeFormat } from './catalog';
import type { IssueSeverity, ValidationCode, ValidationStatus } from './validation';
import type { JobProgress } from './job-progress';
import type { QualityTier } from './quality';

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

/** What the operator may upload (11 §11.2). */
export const SOURCE_FORMATS = ['blend', 'fbx', 'glb', 'gltf', 'obj', 'usdz', 'zip', 'rar', '7z'] as const;
export type SourceFormat = (typeof SOURCE_FORMATS)[number];

export function isSourceFormat(value: string): value is SourceFormat {
  return (SOURCE_FORMATS as readonly string[]).includes(value);
}

/**
 * What the operator may upload *on its own* (11 §11.2).
 *
 * Narrower than {@link SOURCE_FORMATS} by one: a bare `.gltf` cannot work — its
 * `.bin` and textures were never sent — so it is refused before a draft
 * exists, rather than accepted into a dead end. Inside an archive it is fine.
 * `.obj` is a static model (decision 0024): no skeleton, no animation; its
 * `.mtl` and textures travel only in an archive. `.rar` and `.7z` are unpacked
 * like `.zip` (`unar`).
 */
export const UPLOAD_FORMATS = ['blend', 'fbx', 'glb', 'usdz', 'obj', 'zip', 'rar', '7z'] as const;
export type UploadFormat = (typeof UPLOAD_FORMATS)[number];

/** Why an upload with this extension is refused, or `null` when it is accepted. */
export function uploadRejection(extension: string): string | null {
  const normalised = extension.toLowerCase();
  if ((UPLOAD_FORMATS as readonly string[]).includes(normalised)) return null;

  if (normalised === 'gltf') {
    return 'Одиночный .gltf не загрузить: он ссылается на файлы рядом с собой. Загрузите .zip вместе с .bin и текстурами.';
  }
  return `Формат «.${normalised || '—'}» не поддерживается. Принимаются: ${UPLOAD_FORMATS.join(', ')}.`;
}


/** Runtime formats an entity can be published in; a subset of `OUTPUT_FORMATS`. */
export type OutputFiles = Partial<Record<RuntimeFormat, FileRef>>;

export interface FileSet {
  /**
   * The file exactly as uploaded, in whatever format.
   *
   * Never copied to `published/` and never served, whatever its format
   * (11 §11.3). `00` rule 1 said this of `.blend`; generalising it to every
   * source is simpler and strictly safer.
   */
  source?: FileRef;
  /**
   * The normalised GLB every upload becomes (11 §11.3). Preview, metadata,
   * validation and every output format derive from this file and nothing else.
   *
   * When `glb` is in `OUTPUT_FORMATS` this is the *same file* as
   * `outputs.glb` — one path, one hash, two roles.
   */
  canonical?: FileRef;
  /** One entry per format in `OUTPUT_FORMATS`. Only these reach the API. */
  outputs: OutputFiles;
  /** PNG preview. Required to publish a model (04 §4.5). */
  thumbnail?: FileRef;
  /**
   * The canonical GLB with lighter textures, per quality tier (decision 0038). Only tiers smaller than the
   * original are made. Models only.
   */
  tiers?: Partial<Record<QualityTier, FileRef>>;
  /** The long side of the canonical GLB's largest texture, px (decision 0038); absent before tiers existed. */
  textureMaxPx?: number;
}

export interface ModelMetadata {
  triangleCount: number;
  boneNames: string[];
  /** Clips embedded in the model GLB itself, if any. */
  clipNames: string[];
  /** Bounding-box height in metres. */
  heightM: number;
  textureMaxSize: number | null;
  /** The skeleton's root joint; absent on records converted before 2026-09-28. */
  rootBone?: string | null;
  /**
   * How the converter scaled the file, and why (normalize.py): ×10.6 because
   * "персонаж 0.17 м приведён к 1.75 м". `factor` 1 and `reason` `null` when
   * nothing was changed.
   */
  scale?: { factor: number; reason: string | null; heightBeforeM: number | null } | null;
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
  /** `null` for a static model (decision 0024). */
  rigId: string | null;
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
  /**
   * Every version ever published, by version number.
   *
   * 00 rule 2: a published URL, once issued, keeps working. `publishedFiles`
   * holds only the latest set, so after a republish the previous version's
   * files would have no record naming them — and the API serves a file only
   * when a record names it. This is that record. Nothing is ever removed from
   * it; published paths are never deleted (03 §3.5 invariant 1).
   */
  publishedVersions: Record<string, FileSet>;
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
  /**
   * The asset to convert when the source is an archive holding several
   * (`archive.ts`): a group key or a file path inside it. Set by the upload
   * page; `null` when the archive holds one asset.
   */
  archiveEntry?: string | null;
  /** Set when the upload turned out to be another record's file (decision 0032). */
  duplicateOf?: string | null;
  /**
   * Height to scale the character to, in metres; `null` for automatic
   * (normalize.py: a humanoid outside 1.2–2.3 m becomes 1.75 m, anything else
   * off by a power of ten is put back in metres).
   */
  targetHeightM?: number | null;
  /** Keep the file's own scale, even when it looks wrong. */
  keepFileScale?: boolean;
  /**
   * Models: give a mesh without a skeleton the basic Mixamo rig on the next
   * conversion (autorig.py, decision 0025).
   */
  autoRig?: boolean;
  /** Pinned by the operator: a star in the library, and a filter. */
  favorite?: boolean;
  /**
   * Effects turned on for the app (decision 0027), by id from `EFFECTS`.
   * Read live, like reviews: set only by the `setModelEffect` callable,
   * which moves the catalog version with it.
   */
  enabledEffects?: string[];
  /** Before the settings: the glitch's intensity, read as its sensitivity. */
  effectIntensity?: Record<string, number>;
  /** Per effect: how it behaves on this model (`GlitchSettings`, possibly partial). */
  effectSettings?: Record<
    string,
    | Partial<import('./effects').GlitchSettings>
    | Partial<import('./effects').RainSettings>
    | Partial<import('./effects').ShimmerSettings>
  >;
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
  /**
   * Every version ever published, by version number.
   *
   * 00 rule 2: a published URL, once issued, keeps working. `publishedFiles`
   * holds only the latest set, so after a republish the previous version's
   * files would have no record naming them — and the API serves a file only
   * when a record names it. This is that record. Nothing is ever removed from
   * it; published paths are never deleted (03 §3.5 invariant 1).
   */
  publishedVersions: Record<string, FileSet>;
  metadata: AnimationMetadata | null;
  validation: Validation;
  /**
   * The model whose embedded clip this animation was extracted from, and that
   * clip's name — `null` for an animation uploaded as its own file. A new
   * upload of the model re-extracts into the same record instead of adding a
   * second (11 §11.7).
   */
  sourceModelId?: string | null;
  sourceClipName?: string | null;
  /**
   * Other models whose files carried this very clip, byte for byte
   * (`dedup.ts`): one record for the clip, linked to each of them.
   */
  alsoInModelIds?: string[];
  /**
   * The clip's content hash as it sits in a normalised file — its source
   * model's canonical GLB for an extracted clip, its own for an upload
   * (`clip-hash.ts`, decision 0032). The same motion in two files, the same
   * hash, whatever the clip is called.
   */
  clipHash?: string | null;
  minAppVersion: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  publishedAt: TimestampLike | null;
  currentUploadId: string | null;
  /**
   * The asset to convert when the source is an archive holding several
   * (`archive.ts`): a group key or a file path inside it. Set by the upload
   * page; `null` when the archive holds one asset.
   */
  archiveEntry?: string | null;
  /** Set when the upload turned out to be another record's file (decision 0032). */
  duplicateOf?: string | null;
  /**
   * Height to scale the character to, in metres; `null` for automatic
   * (normalize.py: a humanoid outside 1.2–2.3 m becomes 1.75 m, anything else
   * off by a power of ten is put back in metres).
   */
  targetHeightM?: number | null;
  /** Keep the file's own scale, even when it looks wrong. */
  keepFileScale?: boolean;
  /**
   * Models: give a mesh without a skeleton the basic Mixamo rig on the next
   * conversion (autorig.py, decision 0025).
   */
  autoRig?: boolean;
  /** Pinned by the operator: a star in the library, and a filter. */
  favorite?: boolean;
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

export type ConversionStatus = 'queued' | 'running' | 'done' | 'failed';

/**
 * What a job asks the converter to do (11 §11.5).
 *
 * `normalize` is the whole pipeline from a source file. The other two skip it:
 * both start from a canonical GLB that already exists.
 */
export type ConversionMode = 'normalize' | 'regenerate_outputs' | 'extract_clip';

/** `conversionJobs/{jobId}` — the queue the worker takes work from (11 §11.5). */
export interface ConversionJobDoc {
  id: string;
  entityType: EntityKind;
  entityId: string;
  /** The draft upload this job belongs to; a stale one writes nothing (03 §3.4). */
  uploadId: string;
  mode: ConversionMode;
  sourcePath: string;
  sourceFormat: SourceFormat;
  /** Snapshot of `OUTPUT_FORMATS` when the job was queued. */
  targetFormats: RuntimeFormat[];
  /** `extract_clip` only: which clip of the canonical GLB to export. */
  clipName: string | null;
  status: ConversionStatus;
  /** 1, then at most one retry. */
  attempt: number;
  workerId: string | null;
  /**
   * The worker that claimed the job last. Unlike `workerId`, kept after the
   * job finishes, so a test can tell whether its own worker did the work or a
   * stale one running elsewhere took it (T4).
   */
  lastWorkerId?: string;
  /** A running job whose lease has expired is eligible to be claimed again. */
  leaseExpiresAt: TimestampLike | null;
  blenderVersion: string | null;
  /** Last 16 KB of each stream — enough to read an error, bounded in size. */
  log: { stdout: string; stderr: string } | null;
  /**
   * Objects left out of the canonical GLB because the artist had them hidden
   * (11 §11.3).
   *
   * A working `.blend` carries the high-poly the game mesh was baked from, rig
   * control widgets and reference geometry — all hidden, all exported by
   * default. Dropping them is right; dropping them silently is not, so the
   * list is kept and shown on the record.
   */
  droppedObjects: { name: string; type: string; reason: string }[] | null;
  error: { code: ValidationCode; message: string } | null;
  queuedAt: TimestampLike;
  startedAt: TimestampLike | null;
  finishedAt: TimestampLike | null;
  /** The stage a running job is in, for the progress bars (`job-progress.ts`). */
  progress?: JobProgress | null;
}

/** Neutral pre-MVP default (01 §1.5). `DEFAULT_CAPABILITIES` lives with the
 *  registry in `capabilities.ts`. */
export const DEFAULT_MIN_APP_VERSION = '0.0.0';

/**
 * Size limits (04 §4.2), in bytes.
 *
 * Enforced in `storage.rules` and re-checked server-side: the rules run in the
 * client's request, and a limit that only exists there is a limit that exists
 * only for well-behaved clients.
 */
export const FILE_SIZE_LIMITS = {
  /** Any source format, including a `.zip` of a model with its textures. */
  source: 200 * 1024 * 1024,
  modelGlb: 50 * 1024 * 1024,
  animationGlb: 10 * 1024 * 1024,
  usdz: 50 * 1024 * 1024,
  thumbnail: 2 * 1024 * 1024,
} as const;

/** 04 §4.2 — a thumbnail is square, between these edge lengths. */
export const THUMBNAIL_SIZE = { min: 512, max: 1024 } as const;
