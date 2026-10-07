/**
 * The effect-preset callables (decision 0034), through the functions they
 * wrap: signed-in only, checked before anything is read, and
 * `catalog_version` moving if and only if the catalog does (03 §3.5).
 *
 * The sign-in and the checks need nothing running. The rest runs against
 * the Firestore emulator — the bump lives in a transaction, and a fake that
 * did not implement transactions would be testing itself — under a project
 * id of its own (never `demo-holo-web`, decision 0014). Skipped, loudly,
 * without the emulator.
 */

import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { EMULATOR_PORTS, type EffectPresetDoc } from '@holo/shared';

import {
  deleteEffectPresetIn,
  listEffectPresetsIn,
  saveEffectPresetIn,
  setEffectPresetsUiIn,
} from '../src/lib/effect-presets-store';
import { clearCollections, firestoreEmulatorRunning } from './support/emulator';
import { anEffectDefinition } from './support/fixtures';

const PROJECT = 'demo-holo-web-presets';
const UID = 'operator-uid';
const MISSING = 'fxp_01J8AAAAAAAAAAAAAAAAAAAAAA';

/** Rejects with an HttpsError of this code. */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

const noDb = null as unknown as Firestore;
const good = { name: 'Сборка', icon: 'sparkle', definition: anEffectDefinition() };

describe('effect-preset callables — before any read', () => {
  it('refuse a caller who is not signed in', async () => {
    await expectCode(saveEffectPresetIn(noDb, undefined, good), 'unauthenticated');
    await expectCode(deleteEffectPresetIn(noDb, undefined, { id: MISSING }), 'unauthenticated');
    await expectCode(setEffectPresetsUiIn(noDb, undefined, { items: [] }), 'unauthenticated');
    await expectCode(listEffectPresetsIn(noDb, undefined), 'unauthenticated');
  });

  it('refuse a malformed preset as invalid-argument', async () => {
    await expectCode(saveEffectPresetIn(noDb, UID, { ...good, name: ' ' }), 'invalid-argument');
    await expectCode(saveEffectPresetIn(noDb, UID, { ...good, icon: 'Big Star' }), 'invalid-argument');
    await expectCode(
      saveEffectPresetIn(noDb, UID, { ...good, definition: { ...good.definition, layers: [] } }),
      'invalid-argument',
    );
    await expectCode(saveEffectPresetIn(noDb, UID, { ...good, id: 'mdl_x' }), 'invalid-argument');
    await expectCode(saveEffectPresetIn(noDb, UID, null), 'invalid-argument');
  });

  it('refuse malformed UI items as invalid-argument', async () => {
    await expectCode(setEffectPresetsUiIn(noDb, UID, {}), 'invalid-argument');
    await expectCode(setEffectPresetsUiIn(noDb, UID, { items: [{ id: MISSING, in_ui: 'yes', order: 0 }] }), 'invalid-argument');
    await expectCode(setEffectPresetsUiIn(noDb, UID, { items: [{ id: MISSING, in_ui: true, order: 1.5 }] }), 'invalid-argument');
    await expectCode(
      setEffectPresetsUiIn(noDb, UID, {
        items: [
          { id: MISSING, in_ui: true, order: 0 },
          { id: MISSING, in_ui: false, order: 1 },
        ],
      }),
      'invalid-argument',
    );
    await expectCode(deleteEffectPresetIn(noDb, UID, { id: 'nope' }), 'invalid-argument');
  });
});

const running = await firestoreEmulatorRunning();

describe.skipIf(!running)('effect-preset callables — against the emulator', () => {
  let app: App | null = null;
  let db: Firestore;
  if (running) {
    process.env['FIRESTORE_EMULATOR_HOST'] ??= `127.0.0.1:${EMULATOR_PORTS.firestore}`;
    app = initializeApp({ projectId: PROJECT }, PROJECT);
    db = getFirestore(app);
  }

  const catalogVersion = async (): Promise<number> =>
    ((await db.collection('meta').doc('catalog').get()).data()?.['version'] as number | undefined) ?? 0;
  const stored = async (id: string): Promise<EffectPresetDoc> =>
    (await db.collection('effectPresets').doc(id).get()).data() as EffectPresetDoc;
  const create = async (name: string): Promise<string> => (await saveEffectPresetIn(db, UID, { ...good, name })).id;

  beforeEach(async () => {
    await clearCollections(db, ['effectPresets', 'meta']);
  });

  afterAll(async () => {
    if (!app) return;
    await clearCollections(db, ['effectPresets', 'meta']);
    await deleteApp(app);
  });

  it('creates a preset at version 1, out of the UI, without moving the catalog', async () => {
    const result = await saveEffectPresetIn(db, UID, { ...good, name: '  Сборка ' });
    expect(result.id).toMatch(/^fxp_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(result.version).toBe(1);
    const doc = await stored(result.id);
    expect(doc).toMatchObject({ name: 'Сборка', icon: 'sparkle', version: 1, inUi: false, order: 0, createdBy: UID });
    expect(doc.definition).toEqual(good.definition);
    expect(await catalogVersion()).toBe(0);
  });

  it('counts every save in the version; moves the catalog only for a preset in the UI', async () => {
    const id = await create('Сборка');
    expect(await saveEffectPresetIn(db, UID, { ...good, id, name: 'Сборка 2' })).toEqual({ id, version: 2 });
    expect(await catalogVersion()).toBe(0);

    await setEffectPresetsUiIn(db, UID, { items: [{ id, in_ui: true, order: 0 }] });
    expect(await catalogVersion()).toBe(1);

    expect(await saveEffectPresetIn(db, UID, { ...good, id, icon: 'star' })).toEqual({ id, version: 3 });
    expect(await catalogVersion()).toBe(2);
    expect((await stored(id)).icon).toBe('star');
  });

  it('answers not-found for an id that does not exist', async () => {
    await expectCode(saveEffectPresetIn(db, UID, { ...good, id: MISSING }), 'not-found');
    await expectCode(deleteEffectPresetIn(db, UID, { id: MISSING }), 'not-found');
    await expectCode(setEffectPresetsUiIn(db, UID, { items: [{ id: MISSING, in_ui: true, order: 0 }] }), 'not-found');
  });

  it('moves the catalog when the shown set or its order changes, and only then', async () => {
    const a = await create('А');
    const b = await create('Б');

    await setEffectPresetsUiIn(db, UID, {
      items: [
        { id: a, in_ui: true, order: 0 },
        { id: b, in_ui: true, order: 1 },
      ],
    });
    expect(await catalogVersion()).toBe(1);
    expect(await stored(a)).toMatchObject({ inUi: true, order: 0, version: 1 });

    // The same again: nothing changed, nothing moves.
    await setEffectPresetsUiIn(db, UID, {
      items: [
        { id: a, in_ui: true, order: 0 },
        { id: b, in_ui: true, order: 1 },
      ],
    });
    expect(await catalogVersion()).toBe(1);

    // A new order of what is shown is a new catalog.
    await setEffectPresetsUiIn(db, UID, { items: [{ id: b, in_ui: true, order: -1 }] });
    expect(await catalogVersion()).toBe(2);

    // Hidden: changes the catalog; a hidden one reordered does not.
    await setEffectPresetsUiIn(db, UID, { items: [{ id: a, in_ui: false, order: 0 }] });
    expect(await catalogVersion()).toBe(3);
    await setEffectPresetsUiIn(db, UID, { items: [{ id: a, in_ui: false, order: 9 }] });
    expect(await catalogVersion()).toBe(3);
  });

  it('applies all the items or none', async () => {
    const a = await create('А');
    await expectCode(
      setEffectPresetsUiIn(db, UID, {
        items: [
          { id: a, in_ui: true, order: 0 },
          { id: MISSING, in_ui: true, order: 1 },
        ],
      }),
      'not-found',
    );
    expect((await stored(a)).inUi).toBe(false);
    expect(await catalogVersion()).toBe(0);
  });

  it('deletes a preset; moves the catalog only if it was in the UI', async () => {
    const hidden = await create('Скрытый');
    const shown = await create('Видимый');
    await setEffectPresetsUiIn(db, UID, { items: [{ id: shown, in_ui: true, order: 0 }] });
    expect(await catalogVersion()).toBe(1);

    expect(await deleteEffectPresetIn(db, UID, { id: hidden })).toEqual({ ok: true });
    expect(await catalogVersion()).toBe(1);
    expect(await deleteEffectPresetIn(db, UID, { id: shown })).toEqual({ ok: true });
    expect(await catalogVersion()).toBe(2);
    expect((await db.collection('effectPresets').get()).size).toBe(0);
  });

  it('lists every preset: those in the UI first in their order, then the rest by name', async () => {
    const c = await create('В');
    const a = await create('А');
    const b = await create('Б');
    const d = await create('Г');
    await setEffectPresetsUiIn(db, UID, {
      items: [
        { id: d, in_ui: true, order: 2 },
        { id: c, in_ui: true, order: 1 },
      ],
    });

    const { presets } = await listEffectPresetsIn(db, UID);
    expect(presets.map((p) => p.id)).toEqual([c, d, a, b]);
    expect(presets[0]).toMatchObject({ name: 'В', icon: 'sparkle', version: 1, in_ui: true, order: 1, created_by: UID });
    expect(presets[0]!.definition).toEqual(good.definition);
    expect(presets[0]!.created_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(presets[0]!.updated_at).toMatch(/Z$/);
  });
});

describe.skipIf(running)('effect-preset callables — against the emulator (skipped)', () => {
  it('needs the emulators; start them with `npm run dev`', () => {
    expect(running).toBe(false);
  });
});
