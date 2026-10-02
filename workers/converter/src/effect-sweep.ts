/**
 * Keeping effect tracks up to date, between conversion jobs (decision 0027).
 *
 * For every model with an effect turned on, every animation of its rig needs
 * a track computed from the files the app would get: the published canonical
 * GLB of each when published, the draft's otherwise. A track is keyed by the
 * two files' hashes and the algorithm's version, so a re-upload, a publish or
 * a smarter analysis each make it stale — and the next sweep recomputes it.
 *
 * One pair per call: a queued conversion is never kept waiting behind a
 * dozen analyses. And not behind one either: an analysis can take minutes,
 * so `shouldStop` lets a queued job interrupt it (2026-10-02).
 */

import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';

import {
  CONTACT_POINTS_ALGORITHM,
  DEFORMATION_ALGORITHM,
  type ContactPointsDoc,
  effectTrackId,
  HOLO_GLITCH,
  type AnimationDoc,
  type EffectTrackDoc,
  type FileRef,
  type ModelDoc,
} from '@holo/shared';

import { AnalysisInterrupted, computeContactPoints, computeEffectTrack } from './effect-analysis';
import { contentHash } from './hashing';

const TRACKS = 'effectTracks';
const CONTACTS = 'contactPoints';

function withId<T>(snap: FirebaseFirestore.QueryDocumentSnapshot): T {
  return { ...(snap.data() as object), id: snap.id } as T;
}

/** The canonical GLB the app would be served: published if it is, else the draft's. */
function canonicalOf(doc: ModelDoc | AnimationDoc): FileRef | null {
  if (doc.status === 'published' && doc.publishedFiles?.canonical) return doc.publishedFiles.canonical;
  return doc.draftFiles?.canonical ?? null;
}

function rigOf(doc: ModelDoc | AnimationDoc): string | null {
  if (doc.status === 'published' && doc.publishedSnapshot) return doc.publishedSnapshot.rigId ?? null;
  return doc.rigId ?? null;
}

export interface SweepDeps {
  db: Firestore;
  readBytes(path: string): Promise<Uint8Array>;
  log?(message: string): void;
  /** True when a conversion is waiting: the analysis in progress gives way. */
  shouldStop?: () => boolean;
}

/** @returns whether a track was computed (then call again soon). */
export async function sweepEffectTracks(deps: SweepDeps): Promise<boolean> {
  const { db } = deps;
  // Only the glitch needs tracks and contact points; the rain is live (0029).
  const models = await db.collection('models').where('enabledEffects', 'array-contains', HOLO_GLITCH).get();

  for (const modelSnap of models.docs) {
    const model = withId<ModelDoc>(modelSnap);
    const modelFile = canonicalOf(model);
    const rigId = rigOf(model);
    if (!modelFile) continue;

    // The model's contact points first: one set per model file, for the
    // live contact glitch in the app (decision 0028).
    if (await storeContactPoints(deps, model, modelFile)) return true;
    if (!rigId) continue;

    const animations = await db.collection('animations').where('rigId', '==', rigId).get();
    const existing = await db.collection(TRACKS).where('modelId', '==', model.id).select(
      'modelHash',
      'animationHash',
      'algorithm',
    ).get();
    const known = new Map(existing.docs.map((snap) => [snap.id, snap.data() as Partial<EffectTrackDoc>]));

    for (const animationSnap of animations.docs) {
      const animation = withId<AnimationDoc>(animationSnap);
      const animationFile = canonicalOf(animation);
      if (!animationFile || rigOf(animation) !== rigId) continue;

      const id = effectTrackId(model.id, animation.id);
      const have = known.get(id);
      if (
        have &&
        have.modelHash === modelFile.contentHash &&
        have.animationHash === animationFile.contentHash &&
        have.algorithm === DEFORMATION_ALGORITHM
      ) {
        continue;
      }

      // Interrupted: not "worked" — the loop goes to the queue, and the pair
      // is still stale, so a later sweep picks it up again.
      return computeAndStore(deps, model, animation, modelFile, animationFile);
    }
  }
  return false;
}

async function computeAndStore(
  deps: SweepDeps,
  model: ModelDoc,
  animation: AnimationDoc,
  modelFile: FileRef,
  animationFile: FileRef,
): Promise<boolean> {
  const { db } = deps;
  const id = effectTrackId(model.id, animation.id);
  const started = Date.now();

  let track: string | null = null;
  let error: string | null = null;
  let volumeCount = 0;
  let peak = 0;
  // The files first, apart: a storage that is restarting is not the files'
  // fault, and an error stored here would be kept for these hashes for good
  // (found 2026-10-02: «socket hang up» during a stand restart).
  let modelBytes: Uint8Array;
  let animationBytes: Uint8Array;
  try {
    modelBytes = await deps.readBytes(modelFile.path);
    animationBytes = await deps.readBytes(animationFile.path);
  } catch (caught) {
    deps.log?.(`[effects] ${model.id} × ${animation.id}: файлы не прочитались (${caught instanceof Error ? caught.message : String(caught)}) — повторю позже`);
    return false;
  }
  try {
    const result = await computeEffectTrack({
      modelId: model.id,
      animationId: animation.id,
      modelBytes,
      animationBytes,
      ...(deps.shouldStop ? { shouldStop: deps.shouldStop } : {}),
    });
    track = JSON.stringify(result);
    for (const clip of result.clips) {
      volumeCount += clip.volumes.length;
      for (const volume of clip.volumes) peak = Math.max(peak, volume.peak);
    }
  } catch (caught) {
    if (caught instanceof AnalysisInterrupted) {
      deps.log?.(`[effects] ${model.id} × ${animation.id}: уступил очереди конвертации через ${((Date.now() - started) / 1000).toFixed(1)}s, досчитаю позже`);
      return false;
    }
    // Stored, keyed like a success: the same files would fail the same way.
    error = caught instanceof Error ? caught.message : String(caught);
  }

  const bytes = track ? new TextEncoder().encode(track) : null;
  const doc: EffectTrackDoc = {
    id,
    modelId: model.id,
    animationId: animation.id,
    effect: HOLO_GLITCH,
    algorithm: DEFORMATION_ALGORITHM,
    modelHash: modelFile.contentHash,
    animationHash: animationFile.contentHash,
    track,
    contentHash: bytes ? contentHash(bytes) : null,
    sizeBytes: bytes?.byteLength ?? 0,
    volumeCount,
    peak,
    error,
    computedAt: Timestamp.now(),
  };

  // In the catalog only when both are published and the track is of exactly
  // those files (catalog-builder.ts); then `catalog_version` moves with it.
  const visible =
    track !== null &&
    model.status === 'published' &&
    animation.status === 'published' &&
    model.publishedFiles?.canonical?.contentHash === modelFile.contentHash &&
    animation.publishedFiles?.canonical?.contentHash === animationFile.contentHash;

  const trackRef = db.collection(TRACKS).doc(id);
  const metaRef = db.collection('meta').doc('catalog');
  await db.runTransaction(async (tx) => {
    const [before, meta] = await Promise.all([tx.get(trackRef), tx.get(metaRef)]);
    tx.set(trackRef, doc);
    if (visible && (before.data() as EffectTrackDoc | undefined)?.contentHash !== doc.contentHash) {
      const version = ((meta.data()?.['version'] as number | undefined) ?? 0) + 1;
      tx.set(metaRef, { version, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
  });

  deps.log?.(
    `[effects] ${model.id} × ${animation.id}: ${error ? `ошибка — ${error}` : `мест ${volumeCount}, пик ${peak}`} за ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );
  return true;
}

/** @returns whether a set was computed (the file changed or never had one). */
async function storeContactPoints(deps: SweepDeps, model: ModelDoc, modelFile: FileRef): Promise<boolean> {
  const { db } = deps;
  const ref = db.collection(CONTACTS).doc(model.id);
  const have = (await ref.get()).data() as ContactPointsDoc | undefined;
  if (have && have.modelHash === modelFile.contentHash && have.algorithm === CONTACT_POINTS_ALGORITHM) return false;

  let modelBytes: Uint8Array;
  try {
    modelBytes = await deps.readBytes(modelFile.path);
  } catch (caught) {
    // Like the tracks': a storage hiccup is not stored as the file's error.
    deps.log?.(`[effects] ${model.id}: файл не прочитался для точек касания — повторю позже`);
    return false;
  }
  let points: string | null = null;
  let error: string | null = null;
  let pointCount = 0;
  try {
    const set = await computeContactPoints(model.id, modelBytes);
    points = JSON.stringify(set);
    pointCount = set.points.length / 7;
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }
  const bytes = points ? new TextEncoder().encode(points) : null;
  const doc: ContactPointsDoc = {
    id: model.id,
    modelId: model.id,
    modelHash: modelFile.contentHash,
    algorithm: CONTACT_POINTS_ALGORITHM,
    points,
    contentHash: bytes ? contentHash(bytes) : null,
    sizeBytes: bytes?.byteLength ?? 0,
    pointCount,
    error,
    computedAt: Timestamp.now(),
  };

  // In the catalog when the model is published and they are of its file.
  const visible =
    points !== null &&
    model.status === 'published' &&
    model.publishedFiles?.canonical?.contentHash === modelFile.contentHash;
  const metaRef = db.collection('meta').doc('catalog');
  await db.runTransaction(async (tx) => {
    const meta = await tx.get(metaRef);
    tx.set(ref, doc);
    if (visible && have?.contentHash !== doc.contentHash) {
      const version = ((meta.data()?.['version'] as number | undefined) ?? 0) + 1;
      tx.set(metaRef, { version, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
  });
  deps.log?.(`[effects] ${model.id}: точки касания — ${error ? `ошибка: ${error}` : pointCount}`);
  return true;
}
