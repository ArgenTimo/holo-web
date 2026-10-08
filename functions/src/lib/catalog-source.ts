/**
 * Loading what the catalog builder needs out of Firestore (05 §5.2).
 *
 * Kept apart from the builder so the builder stays a pure function: this module
 * is the only part that knows about queries, and it is the part the emulator
 * tests exercise.
 */

import type { Firestore } from 'firebase-admin/firestore';

import type {
  AnimationDoc,
  AnimationReviewDoc,
  Catalog,
  EffectTrackDoc,
  ContactPointsDoc,
  EffectPresetDoc,
  ModelDoc,
  RigDoc,
  RuntimeFormat,
} from '@holo/shared';

import { buildCatalog, type CatalogBuildResult } from './catalog-builder';
import { COLLECTIONS } from './collections';
import type { FileUrlStrategy } from './file-url-strategy';

function withId<T>(doc: FirebaseFirestore.QueryDocumentSnapshot): T {
  return { ...(doc.data() as object), id: doc.id } as T;
}

export interface CatalogSourceOptions {
  format?: RuntimeFormat;
}

/**
 * Only `published` entities are queried, so an unpublished one cannot reach the
 * builder even if the builder's own filter were removed.
 */
export async function loadCatalog(
  db: Firestore,
  fileUrls: FileUrlStrategy,
  catalogVersion: number,
  options: CatalogSourceOptions = {},
): Promise<CatalogBuildResult> {
  const [models, animations, rigs, reviews, effectTracks, contactPoints, effectPresets] = await Promise.all([
    db.collection(COLLECTIONS.models).where('status', '==', 'published').get(),
    db.collection(COLLECTIONS.animations).where('status', '==', 'published').get(),
    db.collection(COLLECTIONS.rigs).get(),
    db.collection(COLLECTIONS.animationReviews).where('verdict', '==', 'approved').get(),
    // Without the tracks themselves: the catalog only links to them.
    db
      .collection(COLLECTIONS.effectTracks)
      .select('modelId', 'animationId', 'effect', 'algorithm', 'modelHash', 'animationHash', 'contentHash', 'sizeBytes')
      .get(),
    db.collection(COLLECTIONS.contactPoints).select('modelId', 'modelHash', 'contentHash', 'sizeBytes', 'pointCount').get(),
    // Only those in the app's UI (decision 0034); the builder checks again.
    db.collection(COLLECTIONS.effectPresets).where('inUi', '==', true).get(),
  ]);

  return buildCatalog({
    catalogVersion,
    generatedAt: new Date(),
    rigs: rigs.docs.map((doc) => withId<RigDoc>(doc)),
    models: models.docs.map((doc) => withId<ModelDoc>(doc)),
    animations: animations.docs.map((doc) => withId<AnimationDoc>(doc)),
    reviews: reviews.docs.map((doc) => withId<AnimationReviewDoc>(doc)),
    effectTracks: effectTracks.docs.map((doc) => withId<EffectTrackDoc>(doc)),
    contactPoints: contactPoints.docs.map((doc) => withId<ContactPointsDoc>(doc)),
    effectPresets: effectPresets.docs.map((doc) => withId<EffectPresetDoc>(doc)),
    fileUrls,
    ...(options.format ? { format: options.format } : {}),
  });
}

/**
 * The `ETag` for a catalog response (05 §5.3).
 *
 * The format is part of it because `?format=usdz` and the unfiltered response
 * are different documents at the same `catalog_version`. Sharing a validator
 * would answer `304` to a client that had switched formats, leaving it with a
 * catalog for the wrong one and no way to notice (`decisions/0012`).
 */
export function catalogEtag(catalogVersion: number, format?: RuntimeFormat): string {
  const tag = `c${catalogVersion}s${CATALOG_SHAPE}`;
  return format ? `"${tag}.${format}"` : `"${tag}"`;
}

/**
 * Revision of the catalog document's shape. `catalog_version` counts content
 * changes; a new field in the contract (like `effects[].computed_by`,
 * `decisions/0031`) changes the document without one, and a client holding
 * the old ETag would get `304` and never see the field. Bump this whenever
 * the builder's output changes shape — 4: `effect_presets` (decision 0034).
 */
export const CATALOG_SHAPE = 4;

/** One effect track as served, or `null` (decision 0027). */
export async function loadEffectTrack(
  db: Firestore,
  modelId: string,
  animationId: string,
): Promise<{ track: string; contentHash: string } | null> {
  const snap = await db.collection(COLLECTIONS.effectTracks).doc(`${modelId}__${animationId}`).get();
  const doc = snap.data() as EffectTrackDoc | undefined;
  if (!doc?.track || !doc.contentHash) return null;
  return { track: doc.track, contentHash: doc.contentHash };
}

/** A model's contact points as served, or `null` (decision 0028). */
export async function loadContactPoints(
  db: Firestore,
  modelId: string,
): Promise<{ points: string; contentHash: string } | null> {
  const doc = (await db.collection(COLLECTIONS.contactPoints).doc(modelId).get()).data() as ContactPointsDoc | undefined;
  if (!doc?.points || !doc.contentHash) return null;
  return { points: doc.points, contentHash: doc.contentHash };
}

export type { Catalog };
