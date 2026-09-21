/**
 * An Admin SDK app pointed at the Firestore emulator, under a project id of its
 * own.
 *
 * Never `demo-holo-web`: these tests delete the documents they create, and
 * pointing them at the development project would quietly destroy the
 * operator's work — see `decisions/0014`, which is the same mistake found once
 * already.
 */

import { deleteApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

import { EMULATOR_PORTS } from '@holo/shared';

export const TEST_PROJECT = 'demo-holo-web-intake';

export async function firestoreEmulatorRunning(): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${EMULATOR_PORTS.firestore}/`, {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok || response.status < 500;
  } catch {
    return false;
  }
}

let app: App | null = null;

export function testFirestore(): Firestore {
  process.env['FIRESTORE_EMULATOR_HOST'] ??= `127.0.0.1:${EMULATOR_PORTS.firestore}`;
  if (!app) {
    app =
      getApps().find((candidate) => candidate.name === TEST_PROJECT) ??
      initializeApp({ projectId: TEST_PROJECT }, TEST_PROJECT);
  }
  return getFirestore(app);
}

export async function closeTestFirestore(): Promise<void> {
  if (app) {
    await deleteApp(app);
    app = null;
  }
}

/** Removes everything this suite may have written. */
export async function clearCollections(db: Firestore, names: string[]): Promise<void> {
  for (const name of names) {
    const snapshot = await db.collection(name).get();
    await Promise.all(snapshot.docs.map((doc) => doc.ref.delete()));
  }
}
