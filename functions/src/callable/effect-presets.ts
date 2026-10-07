/**
 * Effect presets (decision 0034): saved from the effects studio, put in the
 * app's AR UI by the operator, served in the catalog's `effect_presets`.
 *
 * Signed-in only, like every callable. `cors` is the v2 default (`true`, the
 * request's origin reflected), so the studio's page — a plain page on
 * http://127.0.0.1:8091 or http://localhost:8091 — can call them over HTTP
 * with the Auth emulator's ID token.
 */

import { onCall } from 'firebase-functions/v2/https';
import { getFirestore } from 'firebase-admin/firestore';

import {
  deleteEffectPresetIn,
  listEffectPresetsIn,
  saveEffectPresetIn,
  setEffectPresetsUiIn,
} from '../lib/effect-presets-store';

/** `{ id?, name, icon, definition }` → `{ id, version }`. */
export const saveEffectPreset = onCall({ timeoutSeconds: 30 }, (request) =>
  saveEffectPresetIn(getFirestore(), request.auth?.uid, request.data),
);

/** `{ id }` → `{ ok: true }`. */
export const deleteEffectPreset = onCall({ timeoutSeconds: 30 }, (request) =>
  deleteEffectPresetIn(getFirestore(), request.auth?.uid, request.data),
);

/** `{ items: [{ id, in_ui, order }] }` → `{ ok: true }`, all in one transaction. */
export const setEffectPresetsUi = onCall({ timeoutSeconds: 30 }, (request) =>
  setEffectPresetsUiIn(getFirestore(), request.auth?.uid, request.data),
);

/** `{}` → `{ presets: [...] }`. */
export const listEffectPresets = onCall({ timeoutSeconds: 30 }, (request) =>
  listEffectPresetsIn(getFirestore(), request.auth?.uid),
);
