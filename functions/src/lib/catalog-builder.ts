/**
 * Builds the catalog response (05 §5.2).
 *
 * This is the single place where the service's internal `camelCase` documents
 * become the `snake_case` wire contract, and the only place that decides what
 * the phone is allowed to see. It is a pure function of its input so the whole
 * contract can be tested without Firestore, Storage or a network.
 *
 * What it guarantees, and what the tests check:
 *   - only `published` entities appear;
 *   - `.blend` never appears in `files` (00 rule 1);
 *   - every URL comes from the `FileUrlStrategy`, never from a Storage path
 *     and never containing `localhost` (00 rule 3);
 *   - `unlocked_by` is present on every model, always (01 §1.5);
 *   - a published entry that cannot be represented is dropped and reported,
 *     never emitted half-built.
 */

import {
  MANIFEST_VERSION,
  type AnimationDoc,
  type Catalog,
  type CatalogAnimation,
  type CatalogFile,
  type CatalogImage,
  type CatalogModel,
  type CatalogRig,
  type EntityKind,
  type FileRef,
  type FileSet,
  type ModelDoc,
  type RigDoc,
  type TimestampLike,
} from '@holo/shared';

import type { FileUrlStrategy } from './file-url-strategy';

export interface CatalogBuilderInput {
  catalogVersion: number;
  generatedAt: Date;
  rigs: RigDoc[];
  models: ModelDoc[];
  animations: AnimationDoc[];
  fileUrls: FileUrlStrategy;
}

/**
 * An entity that claims to be published but cannot be turned into an entry.
 *
 * This is an invariant violation (03 §3.5), not a client error. Dropping it
 * keeps the catalog servable for every other entry; reporting it is what stops
 * the drop from being silent.
 */
export interface SkippedEntry {
  kind: EntityKind;
  id: string;
  reason: string;
}

export interface CatalogBuildResult {
  catalog: Catalog;
  skipped: SkippedEntry[];
}

/**
 * Second-precision ISO-8601 in UTC, matching the examples in 05 §5.2
 * (`"2026-09-21T13:50:02Z"`). Millisecond precision would be meaningless here
 * and would make every documented example wrong.
 */
export function toIsoSeconds(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

function timestampToIso(ts: TimestampLike): string {
  return toIsoSeconds(ts.toDate());
}

/**
 * Runtime files, in a fixed order, with `.blend` structurally excluded.
 *
 * The exclusion is by construction rather than by filter: a future format added
 * to `FileSet` has to be listed here before it can ever reach the phone.
 */
function runtimeFiles(files: FileSet, fileUrls: FileUrlStrategy): CatalogFile[] {
  const ordered: { format: 'glb' | 'usdz'; ref: FileRef | undefined }[] = [
    { format: 'glb', ref: files.glb },
    { format: 'usdz', ref: files.usdz },
  ];

  const out: CatalogFile[] = [];
  for (const { format, ref } of ordered) {
    if (!ref) continue;
    out.push({
      format,
      url: fileUrls.urlForPublishedFile(ref.path),
      content_hash: ref.contentHash,
      size_bytes: ref.sizeBytes,
    });
  }
  return out;
}

function toImage(ref: FileRef, fileUrls: FileUrlStrategy): CatalogImage {
  return {
    url: fileUrls.urlForPublishedFile(ref.path),
    content_hash: ref.contentHash,
    size_bytes: ref.sizeBytes,
  };
}

function isPublished(doc: { status: string }): boolean {
  return doc.status === 'published';
}

function buildModel(
  doc: ModelDoc,
  fileUrls: FileUrlStrategy,
): CatalogModel | { error: string } {
  const snapshot = doc.publishedSnapshot;
  const files = doc.publishedFiles;

  if (!snapshot) return { error: 'published model has no publishedSnapshot' };
  if (!files) return { error: 'published model has no publishedFiles' };
  if (!files.glb) return { error: 'published model has no GLB' };
  if (!files.thumbnail) return { error: 'published model has no thumbnail' };
  if (!doc.publishedAt) return { error: 'published model has no publishedAt' };

  return {
    id: doc.id,
    kind: snapshot.kind,
    name: snapshot.name,
    rig_id: snapshot.rigId,
    version: doc.version,
    height_m: snapshot.metadata.heightM,
    capabilities: [...snapshot.capabilities],
    min_app_version: snapshot.minAppVersion,
    // Always empty in pre-MVP, never omitted (01 §1.5, 05 §5.2).
    unlocked_by: [],
    default_animation_id: snapshot.defaultAnimationId,
    tags: [...snapshot.tags],
    thumbnail: toImage(files.thumbnail, fileUrls),
    files: runtimeFiles(files, fileUrls),
    published_at: timestampToIso(doc.publishedAt),
  };
}

function buildAnimation(
  doc: AnimationDoc,
  fileUrls: FileUrlStrategy,
): CatalogAnimation | { error: string } {
  const snapshot = doc.publishedSnapshot;
  const files = doc.publishedFiles;

  if (!snapshot) return { error: 'published animation has no publishedSnapshot' };
  if (!files) return { error: 'published animation has no publishedFiles' };
  if (!files.glb) return { error: 'published animation has no GLB' };
  if (!doc.publishedAt) return { error: 'published animation has no publishedAt' };

  return {
    id: doc.id,
    name: snapshot.name,
    command: snapshot.command,
    rig_id: snapshot.rigId,
    category: snapshot.category,
    loop: snapshot.loop,
    version: doc.version,
    clips: snapshot.metadata.clips.map((clip) => ({
      name: clip.name,
      duration_s: clip.durationS,
    })),
    min_app_version: snapshot.minAppVersion,
    files: runtimeFiles(files, fileUrls),
    published_at: timestampToIso(doc.publishedAt),
  };
}

function buildRig(doc: RigDoc): CatalogRig {
  return {
    id: doc.id,
    name: doc.name,
    bone_count: doc.boneNames.length,
    root_bone: doc.rootBone,
  };
}

function isError(value: unknown): value is { error: string } {
  return typeof value === 'object' && value !== null && 'error' in value;
}

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function buildCatalog(input: CatalogBuilderInput): CatalogBuildResult {
  const { fileUrls } = input;
  const skipped: SkippedEntry[] = [];

  const models: CatalogModel[] = [];
  for (const doc of input.models) {
    if (!isPublished(doc)) continue;
    const entry = buildModel(doc, fileUrls);
    if (isError(entry)) {
      skipped.push({ kind: 'models', id: doc.id, reason: entry.error });
      continue;
    }
    models.push(entry);
  }

  const animations: CatalogAnimation[] = [];
  for (const doc of input.animations) {
    if (!isPublished(doc)) continue;
    const entry = buildAnimation(doc, fileUrls);
    if (isError(entry)) {
      skipped.push({ kind: 'animations', id: doc.id, reason: entry.error });
      continue;
    }
    animations.push(entry);
  }

  // Only rigs that published content actually references (05 §5.1). A rig the
  // operator is still drafting against is not the phone's business.
  const referenced = new Set<string>();
  for (const model of models) referenced.add(model.rig_id);
  for (const animation of animations) referenced.add(animation.rig_id);

  const rigs = input.rigs.filter((rig) => referenced.has(rig.id)).map(buildRig);

  // Stable order so two builds of the same data are byte-identical, which is
  // what makes the contract tests meaningful.
  models.sort(byId);
  animations.sort(byId);
  rigs.sort(byId);

  return {
    catalog: {
      manifest_version: MANIFEST_VERSION,
      catalog_version: input.catalogVersion,
      generated_at: toIsoSeconds(input.generatedAt),
      rigs,
      models,
      animations,
    },
    skipped,
  };
}
