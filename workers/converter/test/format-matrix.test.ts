/**
 * The format matrix (T4) — the project's main regression shield.
 *
 * One character, built in code (`support/build_character.py`) and handed over
 * in every format an artist might use, goes through the **live service**: a
 * draft record is written, the source is uploaded to the Storage emulator, the
 * real storage trigger in the Functions emulator decides, and the real worker
 * loop — run here, in this process, so a red-proof mutation of the pipeline
 * reaches it — converts. Then the record is read back and checked for what the
 * phone depends on: texture, rig, clips, triangle count.
 *
 * Refused formats are checked for being refused *clearly*: an error with a
 * reason on the record, and no conversion job.
 *
 * Runs only with `HOLO_MATRIX=1` (`npm run matrix`) and the emulators up: it
 * writes into the dev project, `demo-holo-web`, because that is the project
 * the Functions emulator's trigger serves. Everything it creates is a draft
 * named «matrix · …», and it deletes those drafts, their jobs and their draft
 * files afterwards. It never publishes.
 */

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { initializeApp } from 'firebase-admin/app';
import { Timestamp, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  EMULATOR_PORTS,
  PROJECT_ID,
  STORAGE_BUCKET,
  newId,
  newModelDoc,
  useEmulators,
  type ConversionJobDoc,
  type ModelDoc,
} from '@holo/shared';

import { blenderVersion } from '../src/blender';
import { FUNCTIONS_ENV_PATH, loadConverterConfig, readEnvFile } from '../src/config';
import { runWorkerLoop } from '../src/worker-loop';

const BLENDER = process.env['BLENDER_BIN'] || 'blender';
const BUILDER = resolve(__dirname, 'support/build_character.py');
const WAIT_MS = 6 * 60_000;
const MATRIX_WORKER = `format-matrix-${process.pid}`;

interface Case {
  id: string;
  /** Path under the builder's output directory. */
  file: string;
  extension: string;
  accepted: boolean;
  /** Clip names the canonical GLB must carry, sorted. */
  clips?: string[] | { count: number; why: string };
  /** What a refusal's message must say. */
  refusalSays?: string[];
}

/**
 * Every case the matrix knows. `usdz` carries one clip: USD binds one
 * animation to a skeleton (11 §11.8) — a limitation of the format, recorded
 * here so a change in it shows up.
 */
const CASES: Case[] = [
  { id: 'blend', file: 'blend/character.blend', extension: 'blend', accepted: true, clips: ['Idle_Breathe', 'Sit_Down'] },
  { id: 'glb', file: 'glb/character.glb', extension: 'glb', accepted: true, clips: ['Idle_Breathe', 'Sit_Down'] },
  { id: 'fbx', file: 'fbx/character.fbx', extension: 'fbx', accepted: true, clips: ['Idle_Breathe', 'Sit_Down'] },
  {
    id: 'usdz',
    file: 'usdz/character.usdz',
    extension: 'usdz',
    accepted: true,
    clips: { count: 1, why: 'USD binds one animation per skeleton (11 §11.8)' },
  },
  { id: 'zip(fbx + textures/)', file: 'zip_fbx/character.zip', extension: 'zip', accepted: true, clips: ['Idle_Breathe', 'Sit_Down'] },
  { id: 'zip(gltf + bin + png)', file: 'zip_gltf/character.zip', extension: 'zip', accepted: true, clips: ['Idle_Breathe', 'Sit_Down'] },
  { id: 'zip(blend + png)', file: 'zip_blend/character.zip', extension: 'zip', accepted: true, clips: ['Idle_Breathe', 'Sit_Down'] },
  { id: 'obj', file: 'obj/character.obj', extension: 'obj', accepted: false, refusalSays: ['скелет'] },
  { id: 'gltf alone', file: 'gltf/character.gltf', extension: 'gltf', accepted: false, refusalSays: ['.zip', '.bin'] },
];

/** The character, whatever the format: cube 12 + hat 62 (decision 0021). */
const EXPECTED = { triangles: 74, bones: ['Head', 'Hips', 'Spine'], textureSize: 64 };

/**
 * `npm run matrix` rebuilds the functions first, and the Functions emulator
 * reloads them — the API answers slowly or not at all for a few seconds. One
 * quick probe would call that "not running".
 */
async function reachable(url: string, forMs = 30_000): Promise<boolean> {
  const deadline = Date.now() + forMs;
  for (;;) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (response.status < 500) return true;
    } catch {
      // not yet
    }
    if (Date.now() > deadline) return false;
    await new Promise((settle) => setTimeout(settle, 1000));
  }
}

const enabled = process.env['HOLO_MATRIX'] === '1';
const ready =
  enabled &&
  // Only waited for when asked to run; a normal `npm test` skips instantly.
  (await blenderVersion(BLENDER)) !== null &&
  (await reachable(`http://127.0.0.1:${EMULATOR_PORTS.firestore}/`)) &&
  (await reachable(`http://127.0.0.1:${EMULATOR_PORTS.hosting}/api/v1/health`));

if (enabled && !ready) {
  throw new Error(
    'HOLO_MATRIX=1, but Blender or the emulators are not reachable. Start them with `npm run dev` first.',
  );
}

interface Outcome {
  record: ModelDoc;
  jobs: ConversionJobDoc[];
}

describe.skipIf(!ready)('the format matrix, through the live service', () => {
  const outcomes = new Map<string, Outcome>();
  const created: string[] = [];
  let workDir = '';
  let stopWorker = false;
  let worker: Promise<void> | null = null;

  const app = ready
    ? (useEmulators(), initializeApp({ projectId: PROJECT_ID, storageBucket: STORAGE_BUCKET }))
    : null;
  const db = app ? getFirestore(app) : (null as never);
  const bucket = app ? getStorage(app).bucket() : (null as never);

  async function buildFixtures(): Promise<void> {
    await new Promise<void>((settle, fail) => {
      const child = spawn(BLENDER, ['-b', '--factory-startup', '--python', BUILDER, '--', workDir], {
        stdio: 'ignore',
      });
      child.on('error', fail);
      child.on('close', (code) => (code === 0 ? settle() : fail(new Error(`builder exited ${code}`))));
    });
  }

  async function upload(testCase: Case): Promise<string> {
    const entityId = newId('models');
    const uploadId = newId('jobs');
    const now = Timestamp.now();
    // The same order as the web client: the record points at the upload
    // before the bytes land (web/src/lib/upload.ts).
    await db
      .collection('models')
      .doc(entityId)
      .set({
        ...newModelDoc({ name: `matrix · ${testCase.id}` }, now),
        currentUploadId: uploadId,
      });
    created.push(entityId);

    const bytes = await readFile(join(workDir, testCase.file));
    await bucket
      .file(`drafts/models/${entityId}/${uploadId}/source.${testCase.extension}`)
      .save(bytes, { resumable: false });
    return entityId;
  }

  async function settle(entityId: string): Promise<Outcome> {
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
      const snapshot = await db.collection('models').doc(entityId).get();
      const record = snapshot.data() as ModelDoc;
      if (record.validation.status !== 'pending') {
        const jobs = await db.collection('conversionJobs').where('entityId', '==', entityId).get();
        return {
          record,
          jobs: jobs.docs.map((doc) => ({ ...(doc.data() as ConversionJobDoc), id: doc.id })),
        };
      }
      if (Date.now() > deadline) throw new Error(`${entityId} still pending after ${WAIT_MS / 1000}s`);
      await new Promise((resolve_) => setTimeout(resolve_, 1000));
    }
  }

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), 'holo-matrix-'));
    await buildFixtures();

    // The worker must run with the formats the functions queue jobs with, as
    // the real one does after `npm run dev` (T5).
    const functionsEnv = readEnvFile(FUNCTIONS_ENV_PATH) ?? {};
    const config = { ...loadConverterConfig({ ...process.env, ...functionsEnv }), pollIntervalMs: 250 };
    worker = runWorkerLoop({ db, config }, { workerId: MATRIX_WORKER, shouldStop: () => stopWorker });

    const ids = await Promise.all(CASES.map(async (testCase) => [testCase.id, await upload(testCase)] as const));
    for (const [caseId, entityId] of ids) {
      outcomes.set(caseId, await settle(entityId));
    }
  }, WAIT_MS + 120_000);

  afterAll(async () => {
    stopWorker = true;
    await worker;
    if (process.env['HOLO_MATRIX_REPORT']) {
      await writeFile(process.env['HOLO_MATRIX_REPORT'], report(outcomes));
    }
    // Drafts only: nothing here was ever published (00 rule 2 is untouched).
    for (const entityId of created) {
      await bucket.deleteFiles({ prefix: `drafts/models/${entityId}/` }).catch(() => undefined);
      const jobs = await db.collection('conversionJobs').where('entityId', '==', entityId).get();
      for (const job of jobs.docs) await job.ref.delete();
      await db.collection('models').doc(entityId).delete();
    }
    if (workDir) await rm(workDir, { recursive: true, force: true });
  }, 120_000);

  const accepted = CASES.filter((testCase) => testCase.accepted);
  const refused = CASES.filter((testCase) => !testCase.accepted);

  describe.each(accepted)('$id', (testCase) => {
    const outcome = () => outcomes.get(testCase.id) as Outcome;

    // Another converter — `npm run dev` starts one — would race this one for
    // the jobs, and it runs whatever code it loaded at start.
    it('was converted by this run’s worker, not a stale one elsewhere', () => {
      const others = outcome().jobs.filter((job) => job.lastWorkerId !== MATRIX_WORKER);
      expect(
        others.map((job) => job.lastWorkerId),
        'another converter took this job: stop it (Ctrl+C the converter in `npm run dev`) and rerun',
      ).toEqual([]);
    });

    it('converts, and the check passes with nothing to report', () => {
      const { record, jobs } = outcome();
      expect(jobs.map((job) => job.status)).toEqual(['done']);
      expect(record.validation.issues).toEqual([]);
      expect(record.validation.status).toBe('ok');
    });

    it(`has the texture: ${EXPECTED.textureSize}px, embedded`, () => {
      expect(outcome().record.metadata?.textureMaxSize).toBe(EXPECTED.textureSize);
    });

    it('has the rig: exactly Hips, Spine, Head', () => {
      expect([...(outcome().record.metadata?.boneNames ?? [])].sort()).toEqual(EXPECTED.bones);
    });

    it(`has ${EXPECTED.triangles} triangles — no hidden high-poly`, () => {
      expect(outcome().record.metadata?.triangleCount).toBe(EXPECTED.triangles);
    });

    it('has its clips, named without prefixes', () => {
      const names = [...(outcome().record.metadata?.clipNames ?? [])].sort();
      if (Array.isArray(testCase.clips)) expect(names).toEqual(testCase.clips);
      else expect(names).toHaveLength(testCase.clips?.count ?? -1);
      for (const name of names) expect(name).not.toContain('|');
    });

    it('has a file for every output format the job was asked for', () => {
      const { record, jobs } = outcome();
      const asked = jobs[0]?.targetFormats ?? [];
      expect(asked.length).toBeGreaterThan(0);
      expect(Object.keys(record.draftFiles.outputs).sort()).toEqual([...asked].sort());
    });
  });

  describe.each(refused)('$id', (testCase) => {
    const outcome = () => outcomes.get(testCase.id) as Outcome;

    it('is refused with a reason on the record', () => {
      const { record } = outcome();
      expect(record.validation.status).toBe('error');
      const refusal = record.validation.issues.find((issue) => issue.code === 'SOURCE_FORMAT_UNSUPPORTED');
      expect(refusal).toBeDefined();
      for (const phrase of testCase.refusalSays ?? []) expect(refusal?.message).toContain(phrase);
    });

    it('queues no conversion at all', () => {
      expect(outcome().jobs).toEqual([]);
    });
  });
});

function report(outcomes: Map<string, Outcome>): string {
  const rows = CASES.map((testCase) => {
    const outcome = outcomes.get(testCase.id);
    if (!outcome) return `| ${testCase.id} | — | not run | | | | | |`;
    const { record, jobs } = outcome;
    const meta = record.metadata;
    const codes = record.validation.issues.map((issue) => issue.code).join(', ') || '—';
    return [
      testCase.id,
      testCase.accepted ? 'accepted' : 'refused',
      jobs.map((job) => job.status).join(', ') || 'no job',
      record.validation.status,
      meta?.triangleCount ?? '—',
      meta ? [...meta.boneNames].sort().join(' ') : '—',
      meta ? meta.clipNames.join(', ') || '—' : '—',
      meta?.textureMaxSize ?? '—',
      Object.keys(record.draftFiles.outputs).sort().join('+') || '—',
      codes,
    ]
      .map((cell) => ` ${cell} `)
      .join('|');
  });
  return [
    '| Case | Intake | Job | Check | Tris | Bones | Clips | Texture px | Outputs | Issues |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map((row) => `|${row}|`),
    '',
  ].join('\n');
}
