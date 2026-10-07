/**
 * Effect presets in Firestore (decision 0034): what the four callables do,
 * kept apart from `onCall` so it can be tested against the emulator without
 * the Functions runtime — and so the sign-in and the checks, which come
 * before any read, can be tested without the emulator at all.
 *
 * `catalog_version` moves if and only if the catalog does (03 §3.5): a preset
 * is in the catalog while it is in the UI, so a change to one that is, or to
 * which ones are and in what order, bumps it in the same transaction.
 */

import { HttpsError } from 'firebase-functions/v2/https';
import {
  FieldValue,
  Timestamp,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from 'firebase-admin/firestore';

import {
  EFFECT_PRESET_ID,
  checkEffectDefinition,
  checkEffectPresetIcon,
  checkEffectPresetName,
  newEffectPresetId,
  type EffectPresetDefinition,
  type EffectPresetDoc,
} from '@holo/shared';

import { COLLECTIONS } from './collections';

/** Most presets one `setEffectPresetsUi` call may touch: one transaction. */
export const MAX_UI_ITEMS = 200;

export interface SavePresetRequest {
  id?: string;
  name: string;
  icon: string;
  definition: EffectPresetDefinition;
}

export interface UiItem {
  id: string;
  in_ui: boolean;
  order: number;
}

/** A preset as `listEffectPresets` returns it: the wire's snake_case. */
export interface EffectPresetListing {
  id: string;
  name: string;
  icon: string;
  version: number;
  in_ui: boolean;
  order: number;
  definition: EffectPresetDefinition;
  created_at: string | null;
  updated_at: string | null;
  created_by: string;
  updated_by: string;
}

function requireUid(uid: string | undefined): string {
  if (!uid) throw new HttpsError('unauthenticated', 'Требуется вход оператора.');
  return uid;
}

function invalid(message: string): never {
  throw new HttpsError('invalid-argument', message);
}

function presetId(raw: unknown): string {
  if (typeof raw !== 'string' || !EFFECT_PRESET_ID.test(raw)) invalid('id: fxp_ и 26 символов ULID.');
  return raw;
}

function catalogRef(db: Firestore): DocumentReference {
  return db.collection(COLLECTIONS.meta).doc('catalog');
}

/** The counter moves by one, written in the caller's transaction. */
function bumpCatalog(tx: Transaction, ref: DocumentReference, snap: DocumentSnapshot): number {
  const next = ((snap.data()?.['version'] as number | undefined) ?? 0) + 1;
  tx.set(ref, { version: next, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return next;
}

/** Checked before anything is read: a bad request costs no Firestore. */
export function checkSaveRequest(data: unknown): SavePresetRequest {
  const raw = (data ?? {}) as Record<string, unknown>;
  const name = checkEffectPresetName(raw['name']);
  if (!name.ok) invalid(name.error);
  const icon = checkEffectPresetIcon(raw['icon']);
  if (!icon.ok) invalid(icon.error);
  const definition = checkEffectDefinition(raw['definition']);
  if (!definition.ok) invalid(definition.error);
  return {
    ...(raw['id'] === undefined || raw['id'] === null ? {} : { id: presetId(raw['id']) }),
    name: name.value,
    icon: icon.value,
    definition: definition.value,
  };
}

export async function saveEffectPresetIn(
  db: Firestore,
  uid: string | undefined,
  data: unknown,
): Promise<{ id: string; version: number }> {
  const by = requireUid(uid);
  const request = checkSaveRequest(data);
  const now = Timestamp.now();

  if (request.id === undefined) {
    // A new preset is not in the UI: the catalog does not change.
    const id = newEffectPresetId();
    const doc: Omit<EffectPresetDoc, 'id'> = {
      name: request.name,
      icon: request.icon,
      version: 1,
      inUi: false,
      order: 0,
      definition: request.definition,
      createdAt: now,
      updatedAt: now,
      createdBy: by,
      updatedBy: by,
    };
    await db.collection(COLLECTIONS.effectPresets).doc(id).create(doc);
    return { id, version: 1 };
  }

  const ref = db.collection(COLLECTIONS.effectPresets).doc(request.id);
  const meta = catalogRef(db);
  return db.runTransaction(async (tx) => {
    const [snap, metaSnap] = await Promise.all([tx.get(ref), tx.get(meta)]);
    if (!snap.exists) throw new HttpsError('not-found', `Нет такого пресета: ${request.id}`);
    const before = snap.data() as EffectPresetDoc;
    const version = (before.version ?? 0) + 1;
    tx.update(ref, {
      name: request.name,
      icon: request.icon,
      definition: request.definition,
      version,
      updatedAt: now,
      updatedBy: by,
    });
    if (before.inUi === true) bumpCatalog(tx, meta, metaSnap);
    return { id: request.id as string, version };
  });
}

export async function deleteEffectPresetIn(
  db: Firestore,
  uid: string | undefined,
  data: unknown,
): Promise<{ ok: true }> {
  requireUid(uid);
  const id = presetId((data as Record<string, unknown> | null)?.['id']);
  const ref = db.collection(COLLECTIONS.effectPresets).doc(id);
  const meta = catalogRef(db);
  return db.runTransaction(async (tx) => {
    const [snap, metaSnap] = await Promise.all([tx.get(ref), tx.get(meta)]);
    if (!snap.exists) throw new HttpsError('not-found', `Нет такого пресета: ${id}`);
    tx.delete(ref);
    if ((snap.data() as EffectPresetDoc).inUi === true) bumpCatalog(tx, meta, metaSnap);
    return { ok: true as const };
  });
}

export function checkUiItems(data: unknown): UiItem[] {
  const items = (data as Record<string, unknown> | null)?.['items'];
  if (!Array.isArray(items) || items.length > MAX_UI_ITEMS) invalid(`items: список до ${MAX_UI_ITEMS}.`);
  const seen = new Set<string>();
  return items.map((raw, index): UiItem => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const id = presetId(item['id']);
    if (seen.has(id)) invalid(`items[${index}]: ${id} повторяется.`);
    seen.add(id);
    if (typeof item['in_ui'] !== 'boolean') invalid(`items[${index}].in_ui: true или false.`);
    const order = item['order'];
    if (typeof order !== 'number' || !Number.isSafeInteger(order)) invalid(`items[${index}].order: целое число.`);
    return { id, in_ui: item['in_ui'] as boolean, order };
  });
}

export async function setEffectPresetsUiIn(
  db: Firestore,
  uid: string | undefined,
  data: unknown,
): Promise<{ ok: true }> {
  const by = requireUid(uid);
  const items = checkUiItems(data);
  if (items.length === 0) return { ok: true };
  const refs = items.map((item) => db.collection(COLLECTIONS.effectPresets).doc(item.id));
  const meta = catalogRef(db);
  const now = Timestamp.now();

  return db.runTransaction(async (tx) => {
    const [metaSnap, ...snaps] = await Promise.all([tx.get(meta), ...refs.map((ref) => tx.get(ref))]);
    const missing = items.find((_, i) => !snaps[i]!.exists);
    if (missing) throw new HttpsError('not-found', `Нет такого пресета: ${missing.id}`);

    let catalogChanged = false;
    items.forEach((item, i) => {
      const before = snaps[i]!.data() as EffectPresetDoc;
      const wasIn = before.inUi === true;
      const oldOrder = before.order ?? 0;
      if (wasIn === item.in_ui && oldOrder === item.order) return;
      tx.update(refs[i]!, { inUi: item.in_ui, order: item.order, updatedAt: now, updatedBy: by });
      // The order of a preset that is not shown is not in the catalog.
      if (wasIn !== item.in_ui || (item.in_ui && oldOrder !== item.order)) catalogChanged = true;
    });
    if (catalogChanged) bumpCatalog(tx, meta, metaSnap);
    return { ok: true as const };
  });
}

function iso(value: unknown): string | null {
  return value && typeof (value as Timestamp).toDate === 'function' ? (value as Timestamp).toDate().toISOString() : null;
}

/** Every preset: those in the UI first, in UI order, then the rest by name. */
export async function listEffectPresetsIn(
  db: Firestore,
  uid: string | undefined,
): Promise<{ presets: EffectPresetListing[] }> {
  requireUid(uid);
  const snapshot = await db.collection(COLLECTIONS.effectPresets).get();
  const presets = snapshot.docs.map((doc): EffectPresetListing => {
    const data = doc.data() as EffectPresetDoc;
    return {
      id: doc.id,
      name: data.name,
      icon: data.icon,
      version: data.version,
      in_ui: data.inUi === true,
      order: data.order ?? 0,
      definition: data.definition,
      created_at: iso(data.createdAt),
      updated_at: iso(data.updatedAt),
      created_by: data.createdBy,
      updated_by: data.updatedBy,
    };
  });
  presets.sort(
    (a, b) =>
      Number(b.in_ui) - Number(a.in_ui) ||
      a.order - b.order ||
      // Code points, as the catalog sorts: the same order on every machine.
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return { presets };
}
