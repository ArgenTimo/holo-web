/**
 * An effect on or off for the app, per model (decision 0027).
 */

import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

import { effectById, type ModelDoc } from '@holo/shared';

import { COLLECTIONS } from '../lib/collections';

interface EffectRequest {
  modelId: string;
  effectId: string;
  enabled: boolean;
}

export const setModelEffect = onCall<EffectRequest>({ timeoutSeconds: 30 }, async (request) => {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Требуется вход оператора.');
  const { modelId, effectId, enabled } = request.data ?? ({} as EffectRequest);
  if (!modelId || typeof enabled !== 'boolean' || !effectById(effectId)) {
    throw new HttpsError('invalid-argument', 'Нужны modelId, известный effectId и enabled.');
  }

  const db = getFirestore();
  const modelRef = db.collection(COLLECTIONS.models).doc(modelId);
  const metaRef = db.collection(COLLECTIONS.meta).doc('catalog');

  return db.runTransaction(async (tx) => {
    const [modelSnap, metaSnap] = await Promise.all([tx.get(modelRef), tx.get(metaRef)]);
    if (!modelSnap.exists) throw new HttpsError('not-found', 'Модель не найдена.');
    const model = modelSnap.data() as ModelDoc;

    const before = model.enabledEffects ?? [];
    const after = enabled ? [...new Set([...before, effectId])] : before.filter((id) => id !== effectId);
    const changed = after.length !== before.length;
    if (changed) tx.update(modelRef, { enabledEffects: after });

    // The effect is part of the model's catalog entry: `catalog_version`
    // moves if and only if the catalog does (03 §3.5).
    let catalogVersion = (metaSnap.data()?.['version'] as number | undefined) ?? 0;
    const catalogChanged = changed && model.status === 'published';
    if (catalogChanged) {
      catalogVersion += 1;
      tx.set(metaRef, { version: catalogVersion, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return { enabledEffects: after, catalogVersion, catalogChanged };
  });
});
