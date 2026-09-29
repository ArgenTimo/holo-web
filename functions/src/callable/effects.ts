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
  /** On or off for the app; left as it is when absent. */
  enabled?: boolean;
  /** 0..1 (`shownIntensity`); left as it is when absent. */
  intensity?: number;
}

export const setModelEffect = onCall<EffectRequest>({ timeoutSeconds: 30 }, async (request) => {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Требуется вход оператора.');
  const { modelId, effectId, enabled, intensity } = request.data ?? ({} as EffectRequest);
  const validIntensity = typeof intensity === 'number' && intensity >= 0 && intensity <= 1;
  if (
    !modelId ||
    !effectById(effectId) ||
    (enabled !== undefined && typeof enabled !== 'boolean') ||
    (intensity !== undefined && !validIntensity) ||
    (enabled === undefined && intensity === undefined)
  ) {
    throw new HttpsError('invalid-argument', 'Нужны modelId, известный effectId и enabled и/или intensity от 0 до 1.');
  }

  const db = getFirestore();
  const modelRef = db.collection(COLLECTIONS.models).doc(modelId);
  const metaRef = db.collection(COLLECTIONS.meta).doc('catalog');

  return db.runTransaction(async (tx) => {
    const [modelSnap, metaSnap] = await Promise.all([tx.get(modelRef), tx.get(metaRef)]);
    if (!modelSnap.exists) throw new HttpsError('not-found', 'Модель не найдена.');
    const model = modelSnap.data() as ModelDoc;

    const before = model.enabledEffects ?? [];
    const after =
      enabled === undefined
        ? before
        : enabled
          ? [...new Set([...before, effectId])]
          : before.filter((id) => id !== effectId);
    const toggled = after.length !== before.length;
    const levelBefore = model.effectIntensity?.[effectId];
    const levelChanged = intensity !== undefined && intensity !== levelBefore;
    if (toggled) tx.update(modelRef, { enabledEffects: after });
    if (levelChanged) tx.update(modelRef, { [`effectIntensity.${effectId}`]: intensity });

    // The effect is part of the model's catalog entry: `catalog_version`
    // moves if and only if the catalog does (03 §3.5). The intensity of an
    // effect that is off is not in it.
    let catalogVersion = (metaSnap.data()?.['version'] as number | undefined) ?? 0;
    const catalogChanged =
      model.status === 'published' && (toggled || (levelChanged && after.includes(effectId)));
    if (catalogChanged) {
      catalogVersion += 1;
      tx.set(metaRef, { version: catalogVersion, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return { enabledEffects: after, catalogVersion, catalogChanged };
  });
});
