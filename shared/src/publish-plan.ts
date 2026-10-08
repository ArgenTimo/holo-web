/**
 * What a publish would do, decided before anything is written (03 §3.3).
 *
 * A pure function, so the parts that are easy to get wrong and hard to observe
 * — when the version increments, when the catalog counter moves, which paths
 * the files land on — are testable without Storage or Firestore.
 */

import type { RuntimeFormat } from './catalog';
import type {
  AnimationDoc,
  AnimationPublishedSnapshot,
  EntityKind,
  FileRef,
  FileSet,
  ModelDoc,
  ModelPublishedSnapshot,
} from './domain';
import type { QualityTier } from './quality';

export interface FileCopy {
  from: string;
  to: string;
  /** Which slot of the published `FileSet` this becomes (`tier:<name>` — a quality tier, decision 0038). */
  role: 'canonical' | 'thumbnail' | RuntimeFormat | `tier:${QualityTier}`;
}

export interface PublishPlan {
  kind: EntityKind;
  entityId: string;
  /** The version the entity will carry after this publish. */
  version: number;
  /** False when the published bytes are unchanged (03 §3.3). */
  contentChanged: boolean;
  /**
   * Whether the catalog the phone sees will differ.
   *
   * 03 §3.5 invariant 2: the counter moves if and only if the published catalog
   * changes. Re-publishing an unchanged, already-published entity changes
   * nothing, and must not make every phone re-download the catalog.
   */
  catalogChanged: boolean;
  copies: FileCopy[];
}

/** `published/{kind}/{entityId}/v{version}/{filename}` (03 §3.4). */
export function publishedPath(
  kind: EntityKind,
  entityId: string,
  version: number,
  filename: string,
): string {
  return `published/${kind}/${entityId}/v${version}/${filename}`;
}

function basename(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? path : path.slice(slash + 1);
}

/** The hashes that decide whether the published content changed. */
function contentFingerprint(files: FileSet | null): string {
  if (!files) return '';
  const parts: string[] = [];
  if (files.canonical) parts.push(`canonical:${files.canonical.contentHash}`);
  if (files.thumbnail) parts.push(`thumbnail:${files.thumbnail.contentHash}`);
  for (const format of Object.keys(files.outputs).sort()) {
    const ref = files.outputs[format as RuntimeFormat];
    if (ref) parts.push(`${format}:${ref.contentHash}`);
  }
  // quality tiers (decision 0038): a model that gains them has new content to publish
  for (const tier of Object.keys(files.tiers ?? {}).sort()) {
    const ref = files.tiers?.[tier as QualityTier];
    if (ref) parts.push(`tier:${tier}:${ref.contentHash}`);
  }
  return parts.join('|');
}

export function modelSnapshotOf(doc: ModelDoc): ModelPublishedSnapshot {
  return {
    name: doc.name,
    kind: doc.kind,
    rigId: doc.rigId,
    capabilities: [...doc.capabilities],
    minAppVersion: doc.minAppVersion,
    defaultAnimationId: doc.defaultAnimationId,
    tags: [...doc.tags],
    metadata: doc.metadata as ModelPublishedSnapshot['metadata'],
  };
}

export function animationSnapshotOf(doc: AnimationDoc): AnimationPublishedSnapshot {
  return {
    name: doc.name,
    command: doc.command,
    rigId: doc.rigId as string,
    category: doc.category,
    loop: doc.loop,
    minAppVersion: doc.minAppVersion,
    metadata: doc.metadata as AnimationPublishedSnapshot['metadata'],
  };
}

function snapshotsDiffer(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) !== JSON.stringify(b);
}

export interface PlanInput {
  kind: EntityKind;
  entityId: string;
  status: ModelDoc['status'];
  version: number;
  draftFiles: FileSet;
  publishedFiles: FileSet | null;
  /** The snapshot this publish would write. */
  nextSnapshot: ModelPublishedSnapshot | AnimationPublishedSnapshot;
  publishedSnapshot: ModelPublishedSnapshot | AnimationPublishedSnapshot | null;
}

export function planPublish(input: PlanInput): PublishPlan {
  const contentChanged =
    contentFingerprint(input.draftFiles) !== contentFingerprint(input.publishedFiles);

  // 03 §3.3: the version increments only when the published content changes.
  // A rename does not produce a new version, and does not have to: the URL of
  // the bytes did not change either.
  const version = contentChanged ? input.version + 1 : Math.max(input.version, 1);

  const copies: FileCopy[] = [];
  const add = (ref: FileRef | undefined, role: FileCopy['role']): void => {
    if (!ref) return;
    copies.push({
      from: ref.path,
      to: publishedPath(input.kind, input.entityId, version, basename(ref.path)),
      role,
    });
  };

  add(input.draftFiles.canonical, 'canonical');
  add(input.draftFiles.thumbnail, 'thumbnail');
  for (const format of Object.keys(input.draftFiles.outputs).sort() as RuntimeFormat[]) {
    // The canonical GLB and the `glb` output are the same file (11 §11.3), so
    // its copy is already listed; only the role has to be recorded twice.
    const ref = input.draftFiles.outputs[format];
    if (!ref) continue;
    if (ref.path === input.draftFiles.canonical?.path) {
      copies.push({
        from: ref.path,
        to: publishedPath(input.kind, input.entityId, version, basename(ref.path)),
        role: format,
      });
      continue;
    }
    add(ref, format);
  }
  for (const tier of Object.keys(input.draftFiles.tiers ?? {}).sort() as QualityTier[]) {
    add(input.draftFiles.tiers?.[tier], `tier:${tier}`);
  }

  const catalogChanged =
    input.status !== 'published' ||
    contentChanged ||
    snapshotsDiffer(input.nextSnapshot, input.publishedSnapshot);

  return {
    kind: input.kind,
    entityId: input.entityId,
    version,
    contentChanged,
    catalogChanged,
    copies,
  };
}

/** The published `FileSet` a plan produces, once the copies have been made. */
export function publishedFileSetOf(
  plan: PublishPlan,
  draftFiles: FileSet,
): FileSet {
  const byRole = new Map(plan.copies.map((copy) => [copy.role, copy]));
  const outputs: FileSet['outputs'] = {};

  const refFor = (role: FileCopy['role'], source: FileRef | undefined): FileRef | undefined => {
    const copy = byRole.get(role);
    if (!copy || !source) return undefined;
    // The bytes are identical, so the hash and the size carry over; only the
    // path changes (00 rule 5 still holds — the hash was computed server-side).
    return { ...source, path: copy.to };
  };

  for (const format of Object.keys(draftFiles.outputs) as RuntimeFormat[]) {
    const ref = refFor(format, draftFiles.outputs[format]);
    if (ref) outputs[format] = ref;
  }

  const published: FileSet = { outputs };
  const tiers: NonNullable<FileSet['tiers']> = {};
  for (const tier of Object.keys(draftFiles.tiers ?? {}) as QualityTier[]) {
    const ref = refFor(`tier:${tier}`, draftFiles.tiers?.[tier]);
    if (ref) tiers[tier] = ref;
  }
  if (Object.keys(tiers).length) published.tiers = tiers;
  if (draftFiles.textureMaxPx) published.textureMaxPx = draftFiles.textureMaxPx;
  const canonical = refFor('canonical', draftFiles.canonical);
  if (canonical) published.canonical = canonical;
  const thumbnail = refFor('thumbnail', draftFiles.thumbnail);
  if (thumbnail) published.thumbnail = thumbnail;

  // The source is deliberately absent: no source file is ever copied to
  // published/ (11 §11.3, 00 rule 1).
  return published;
}
