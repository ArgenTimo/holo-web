/**
 * An effect on or off for the app, and how it behaves, per model
 * (decision 0027).
 */

import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

import {
  effectById,
  GLITCH_LIMITS,
  GLITCH_STYLES,
  glitchSettings,
  HOLO_RAIN,
  HOLO_SHIMMER,
  RAIN_LIMITS,
  rainSettings,
  SHIMMER_LIMITS,
  shimmerSettings,
  type GlitchSettings,
  type ModelDoc,
  type RainSettings,
} from '@holo/shared';

import { COLLECTIONS } from '../lib/collections';

interface EffectRequest {
  modelId: string;
  effectId: string;
  /** On or off for the app; left as it is when absent. */
  enabled?: boolean;
  /** Settings to change; the others are left as they are. */
  settings?: Partial<GlitchSettings> | Partial<RainSettings> | Record<string, number | string>;
}

/** The shimmer's: numbers in range, and a direction. */
function validShimmer(raw: unknown): Record<string, number | string> | null {
  if (!raw || typeof raw !== 'object') return null;
  const { sweep_direction: direction, ...numbers } = raw as Record<string, unknown>;
  if (direction !== undefined && direction !== 'up' && direction !== 'down') return null;
  const checked = validNumbers(numbers, SHIMMER_LIMITS);
  if (!checked) return null;
  return direction === undefined ? checked : { ...checked, sweep_direction: direction };
}

/** Numeric settings checked against their limits; `null` when anything is off. */
function validNumbers(raw: unknown, limits: Record<string, [number, number]>): Record<string, number> | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    const range = limits[key];
    if (!range || typeof value !== 'number' || !Number.isFinite(value) || value < range[0] || value > range[1]) {
      return null;
    }
    out[key] = value;
  }
  return out;
}

/** The settings request, checked field by field; `null` when anything is off. */
function validSettings(raw: unknown): Partial<GlitchSettings> | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: Partial<GlitchSettings> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'contact') {
      if (typeof value !== 'boolean') return null;
      out.contact = value;
      continue;
    }
    if (key === 'style') {
      if (!GLITCH_STYLES.includes(value as GlitchSettings['style'])) return null;
      out.style = value as GlitchSettings['style'];
      continue;
    }
    const limits = GLITCH_LIMITS[key as keyof typeof GLITCH_LIMITS];
    if (!limits || typeof value !== 'number' || !Number.isFinite(value) || value < limits[0] || value > limits[1]) {
      return null;
    }
    out[key as keyof typeof GLITCH_LIMITS] = value;
  }
  return out;
}

export const setModelEffect = onCall<EffectRequest>({ timeoutSeconds: 30 }, async (request) => {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Требуется вход оператора.');
  const { modelId, effectId, enabled } = request.data ?? ({} as EffectRequest);
  const rawSettings: unknown = request.data?.settings;
  const rain = effectId === HOLO_RAIN;
  const shimmer = effectId === HOLO_SHIMMER;
  const settings =
    request.data?.settings === undefined
      ? undefined
      : rain
        ? validNumbers(rawSettings, RAIN_LIMITS)
        : shimmer
          ? validShimmer(rawSettings)
          : validSettings(rawSettings);
  if (
    !modelId ||
    !effectById(effectId) ||
    (enabled !== undefined && typeof enabled !== 'boolean') ||
    settings === null ||
    (enabled === undefined && settings === undefined)
  ) {
    throw new HttpsError('invalid-argument', 'Нужны modelId, известный effectId и enabled и/или settings в допустимых пределах.');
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
    if (toggled) tx.update(modelRef, { enabledEffects: after });

    const stored = model.effectSettings?.[effectId] as never;
    const normalise = (value: object | undefined): object =>
      rain
        ? rainSettings(value as never)
        : shimmer
          ? shimmerSettings(value as never)
          : glitchSettings(value as never, value === stored ? model.effectIntensity?.[effectId] : undefined);
    const old = normalise(stored);
    const next = settings ? normalise({ ...old, ...settings }) : old;
    const settingsChanged = JSON.stringify(old) !== JSON.stringify(next);
    if (settingsChanged) tx.update(modelRef, { [`effectSettings.${effectId}`]: next });

    // The effect is part of the model's catalog entry: `catalog_version`
    // moves if and only if the catalog does (03 §3.5). The settings of an
    // effect that is off are not in it.
    let catalogVersion = (metaSnap.data()?.['version'] as number | undefined) ?? 0;
    const catalogChanged =
      model.status === 'published' && (toggled || (settingsChanged && after.includes(effectId)));
    if (catalogChanged) {
      catalogVersion += 1;
      tx.set(metaRef, { version: catalogVersion, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return { enabledEffects: after, settings: next, catalogVersion, catalogChanged };
  });
});
