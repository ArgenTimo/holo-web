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
  const [models, animations, rigs, reviews] = await Promise.all([
    db.collection(COLLECTIONS.models).where('status', '==', 'published').get(),
    db.collection(COLLECTIONS.animations).where('status', '==', 'published').get(),
    db.collection(COLLECTIONS.rigs).get(),
    db.collection('animationReviews').where('verdict', '==', 'approved').get(),
  ]);

  return buildCatalog({
    catalogVersion,
    generatedAt: new Date(),
    rigs: rigs.docs.map((doc) => withId<RigDoc>(doc)),
    models: models.docs.map((doc) => withId<ModelDoc>(doc)),
    animations: animations.docs.map((doc) => withId<AnimationDoc>(doc)),
    reviews: reviews.docs.map((doc) => withId<AnimationReviewDoc>(doc)),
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
  return format ? `"c${catalogVersion}.${format}"` : `"c${catalogVersion}"`;
}

export type { Catalog };
