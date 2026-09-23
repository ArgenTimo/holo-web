/**
 * Emulator endpoints (08 §8.4), in one place.
 *
 * Every process that talks to the emulators — the seed script, the converter
 * worker, the rules tests — needs the same host and port. Hard-coding them in
 * each is how one of them ends up pointing at a port nobody changed.
 */

export const EMULATOR_PORTS = {
  hosting: 5000,
  functions: 5001,
  firestore: 8080,
  auth: 9099,
  storage: 9199,
  ui: 4000,
} as const;

export const PROJECT_ID = 'demo-holo-web';

/**
 * The bucket the Storage emulator serves for this project.
 *
 * `firebase-admin` derives `<project>.appspot.com` by default; the emulator
 * accepts it, and naming it here keeps the seed, the worker and the tests from
 * disagreeing.
 */
export const STORAGE_BUCKET = `${PROJECT_ID}.appspot.com`;

/**
 * Points the Admin SDK at the emulators.
 *
 * `FIRESTORE_EMULATOR_HOST` and friends are read by the SDK itself; setting
 * them is the whole of the configuration. `127.0.0.1` rather than `0.0.0.0`
 * because this is a client connecting, not a server binding.
 */
export function useEmulators(env: NodeJS.ProcessEnv = process.env): void {
  env['FIRESTORE_EMULATOR_HOST'] ??= `127.0.0.1:${EMULATOR_PORTS.firestore}`;
  env['FIREBASE_AUTH_EMULATOR_HOST'] ??= `127.0.0.1:${EMULATOR_PORTS.auth}`;
  env['FIREBASE_STORAGE_EMULATOR_HOST'] ??= `127.0.0.1:${EMULATOR_PORTS.storage}`;
  env['GCLOUD_PROJECT'] ??= PROJECT_ID;
}
