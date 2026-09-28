/**
 * An Admin SDK app pointed at the Firestore emulator, under a project id of its
 * own — never `demo-holo-web`, whose data these tests would delete
 * (`decisions/0014`).
 */

import { deleteApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

import { EMULATOR_PORTS } from '@holo/shared';

export const TEST_PROJECT = 'demo-holo-web-queue';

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

/**
 * @param project a project of the caller's own. Test files run in parallel,
 *                and two that clear the same collection in the same project
 *                delete each other's jobs mid-test.
 */
export function testFirestore(project: string = TEST_PROJECT): Firestore {
  process.env['FIRESTORE_EMULATOR_HOST'] ??= `127.0.0.1:${EMULATOR_PORTS.firestore}`;
  if (!app) {
    app =
      getApps().find((candidate) => candidate.name === project) ??
      initializeApp({ projectId: project }, project);
  }
  return getFirestore(app);
}

export async function closeTestFirestore(): Promise<void> {
  if (app) {
    await deleteApp(app);
    app = null;
  }
}

export async function clearCollection(db: Firestore, name: string): Promise<void> {
  const snapshot = await db.collection(name).get();
  await Promise.all(snapshot.docs.map((doc) => doc.ref.delete()));
}
