/**
 * «Подходит» / «Не подходит» — an animation judged on a model (decision 0026).
 */

import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';

import { reviewId, type AnimationDoc, type AnimationReviewDoc, type ModelDoc, type ReviewVerdict } from '@holo/shared';

import { COLLECTIONS } from '../lib/collections';

interface ReviewRequest {
  modelId: string;
  animationId: string;
  /** `null` withdraws the verdict; the history keeps it. */
  verdict: ReviewVerdict | null;
}

export const reviewAnimation = onCall<ReviewRequest>({ timeoutSeconds: 30 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Требуется вход оператора.');
  const { modelId, animationId, verdict } = request.data ?? ({} as ReviewRequest);
  if (!modelId || !animationId || (verdict !== null && verdict !== 'approved' && verdict !== 'rejected')) {
    throw new HttpsError('invalid-argument', 'Нужны modelId, animationId и verdict: approved, rejected или null.');
  }

  const db = getFirestore();
  const modelRef = db.collection(COLLECTIONS.models).doc(modelId);
  const animationRef = db.collection(COLLECTIONS.animations).doc(animationId);
  const reviewRef = db.collection(COLLECTIONS.animationReviews).doc(reviewId(modelId, animationId));
  const metaRef = db.collection(COLLECTIONS.meta).doc('catalog');
  const now = Timestamp.now();

  return db.runTransaction(async (tx) => {
    const [modelSnap, animationSnap, reviewSnap, metaSnap] = await Promise.all([
      tx.get(modelRef),
      tx.get(animationRef),
      tx.get(reviewRef),
      tx.get(metaRef),
    ]);
    if (!modelSnap.exists) throw new HttpsError('not-found', `Нет модели ${modelId}`);
    if (!animationSnap.exists) throw new HttpsError('not-found', `Нет анимации ${animationId}`);
    const model = modelSnap.data() as ModelDoc;
    const animation = animationSnap.data() as AnimationDoc;
    const before = reviewSnap.exists ? (reviewSnap.data() as AnimationReviewDoc) : null;

    const review: Omit<AnimationReviewDoc, 'id'> = {
      modelId,
      animationId,
      verdict,
      modelRigId: model.rigId,
      animationRigId: animation.rigId,
      retargeted: !(model.rigId && model.rigId === animation.rigId),
      reviewedAt: now,
      reviewedBy: uid,
      history: [...(before?.history ?? []), { verdict: verdict ?? 'cleared', at: now, by: uid }],
    };
    tx.set(reviewRef, review);

    // The catalog changes only if both are in it and "approved" changed:
    // `catalog_version` moves if and only if the catalog does (03 §3.5).
    const visible = model.status === 'published' && animation.status === 'published';
    const wasApproved = before?.verdict === 'approved';
    const isApproved = verdict === 'approved';
    let catalogVersion = (metaSnap.data()?.['version'] as number | undefined) ?? 0;
    if (visible && wasApproved !== isApproved) {
      catalogVersion += 1;
      tx.set(metaRef, { version: catalogVersion, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return { verdict, catalogVersion, catalogChanged: visible && wasApproved !== isApproved };
  });
});
