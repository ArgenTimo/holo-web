/**
 * `npm run seed` — creates the operator account and a sample rig (08 §8.3).
 *
 * Idempotent: running it twice leaves the same state, so it is safe to run
 * after every `npm run dev` without thinking about whether it was run before.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { Timestamp, getFirestore } from 'firebase-admin/firestore';

import { PROJECT_ID, newRigDoc, useEmulators } from '@holo/shared';

const REPO_ROOT = resolve(__dirname, '../../..');

/**
 * Reads the root `.env` without a dotenv dependency.
 *
 * The seed runs before anything is built and needs three values; a parser for
 * `KEY=value` lines is smaller than the dependency.
 */
function loadEnvFile(): Record<string, string> {
  const out: Record<string, string> = {};
  let contents: string;
  try {
    contents = readFileSync(resolve(REPO_ROOT, '.env'), 'utf8');
  } catch {
    throw new Error('.env is missing. Copy .env.example to .env first (08 §8.2).');
  }
  for (const line of contents.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

/**
 * A minimal humanoid, matching the rig the in-code test fixtures use.
 *
 * Deliberately small: the point of the sample is to give the operator
 * something to select before the first real rig exists, not to be a realistic
 * skeleton.
 */
const SAMPLE_RIG = {
  id: 'rig_humanoid_min_v1',
  name: 'Humanoid minimal v1',
  description: 'Пример рига. Пять костей — достаточно, чтобы проверить пайплайн.',
  boneNames: ['Hips', 'Spine', 'Chest', 'Neck', 'Head'],
  rootBone: 'Hips',
};

async function main(): Promise<void> {
  useEmulators();

  const env = loadEnvFile();
  const email = env['OPERATOR_EMAIL'];
  const password = env['OPERATOR_PASSWORD'];

  if (!email || !password) {
    throw new Error('OPERATOR_EMAIL and OPERATOR_PASSWORD must be set in .env (07 §7.1).');
  }
  if (password === 'change-me') {
    throw new Error(
      'OPERATOR_PASSWORD is still the placeholder from .env.example. Set a real one.',
    );
  }

  initializeApp({ projectId: PROJECT_ID });
  const auth = getAuth();
  const db = getFirestore();

  // --- operator account --------------------------------------------------
  let uid: string;
  try {
    const existing = await auth.getUserByEmail(email);
    uid = existing.uid;
    await auth.updateUser(uid, { password });
    console.log(`operator: updated ${email}`);
  } catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
    const created = await auth.createUser({ email, password, emailVerified: true });
    uid = created.uid;
    console.log(`operator: created ${email}`);
  }

  // --- sample rig --------------------------------------------------------
  const now = Timestamp.now();
  const rigRef = db.collection('rigs').doc(SAMPLE_RIG.id);
  const rigSnapshot = await rigRef.get();

  if (rigSnapshot.exists) {
    console.log(`rig: ${SAMPLE_RIG.id} already exists, left alone`);
  } else {
    await rigRef.set(newRigDoc(SAMPLE_RIG, now));
    console.log(`rig: created ${SAMPLE_RIG.id}`);
  }

  // --- catalog counter ---------------------------------------------------
  // /health and the ETag read this. Creating it at 0 means the first publish
  // is an increment rather than a special case (03 §3.1).
  const metaRef = db.collection('meta').doc('catalog');
  const metaSnapshot = await metaRef.get();

  if (metaSnapshot.exists) {
    console.log(`meta/catalog: version ${metaSnapshot.get('version')}`);
  } else {
    await metaRef.set({ version: 0, updatedAt: now });
    console.log('meta/catalog: created at version 0');
  }

  console.log(`\nSeed complete. Log in at the operator UI as ${email}.`);
}

main().catch((error) => {
  console.error(`\nSeed failed: ${error instanceof Error ? error.message : String(error)}`);
  console.error('Are the emulators running? Start them with `npm run dev`.');
  process.exit(1);
});
