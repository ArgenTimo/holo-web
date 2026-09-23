/**
 * The Firebase client, pointed at the emulators (08 §8.4).
 *
 * The project is `demo-holo-web`, so the API key is a placeholder: the demo
 * prefix makes the SDK refuse to talk to anything but an emulator, which is
 * exactly the guarantee wanted here (02 §2.1).
 */

import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { connectStorageEmulator, getStorage } from 'firebase/storage';

import { EMULATOR_PORTS, PROJECT_ID, STORAGE_BUCKET } from '@holo/shared';

export const app = initializeApp({
  projectId: PROJECT_ID,
  apiKey: 'demo-emulator-key',
  authDomain: `${PROJECT_ID}.firebaseapp.com`,
  storageBucket: STORAGE_BUCKET,
});

/**
 * The host the browser should use.
 *
 * `location.hostname` rather than a constant: the operator may open the UI at
 * `localhost:5173` or at the LAN address, and the emulators have to be reached
 * on whichever one the page itself was loaded from.
 */
const emulatorHost = window.location.hostname;

export const auth = getAuth(app);
connectAuthEmulator(auth, `http://${emulatorHost}:${EMULATOR_PORTS.auth}`, {
  disableWarnings: true,
});

export const db = getFirestore(app);
connectFirestoreEmulator(db, emulatorHost, EMULATOR_PORTS.firestore);

export const storage = getStorage(app);
connectStorageEmulator(storage, emulatorHost, EMULATOR_PORTS.storage);
