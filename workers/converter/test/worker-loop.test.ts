/**
 * The loop's side of a stale worker: it leaves the queue alone and says why
 * in `meta/converter`, where the console reads it.
 *
 * Against the emulator, in its own project (support/emulator.ts), like the
 * queue tests. Skipped, loudly, without it.
 */
import { Timestamp } from 'firebase-admin/firestore';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { CONVERTER_STATUS_DOC, type ConverterStatusDoc } from '@holo/shared';

import type { ConverterConfig } from '../src/config';
import { CONVERSION_JOBS, queuedJob } from '../src/queue';
import { runWorkerLoop } from '../src/worker-loop';
import {
  clearCollection,
  closeTestFirestore,
  firestoreEmulatorRunning,
  testFirestore,
} from './support/emulator';

const running = await firestoreEmulatorRunning();

const CONFIG: ConverterConfig = {
  blenderBin: 'blender',
  timeoutS: 30,
  outputFormats: ['glb'],
  blenderScriptsDir: '/nonexistent',
  pollIntervalMs: 10,
  leaseSeconds: 60,
  maxAttempts: 2,
};

describe.skipIf(!running)('runWorkerLoop', () => {
  // Not the queue tests' project: they clear conversionJobs in parallel.
  const db = running ? testFirestore('demo-holo-web-worker-loop') : (null as never);
  const statusRef = () => db.collection(CONVERTER_STATUS_DOC.collection).doc(CONVERTER_STATUS_DOC.id);

  beforeEach(async () => {
    await clearCollection(db, CONVERSION_JOBS);
    await statusRef().delete();
  });

  afterAll(async () => {
    await clearCollection(db, CONVERSION_JOBS);
    await statusRef().delete();
    await closeTestFirestore();
  });

  /** Runs the loop for a fixed number of turns. */
  async function loop(turns: number, staleReason: string | null): Promise<void> {
    let n = 0;
    await runWorkerLoop(
      { db, config: CONFIG },
      {
        workerId: 'w-test',
        shouldStop: () => n++ >= turns,
        staleReason: async () => staleReason,
        status: { blenderVersion: '5.2.2 LTS', startedAt: Timestamp.now() },
      },
    );
  }

  it('leaves a queued job alone while its code is stale, and says why', async () => {
    await db
      .collection(CONVERSION_JOBS)
      .doc('job_waiting')
      .set(
        queuedJob(
          {
            entityType: 'models',
            entityId: 'mdl_x',
            uploadId: 'up_1',
            mode: 'normalize',
            sourcePath: 'drafts/models/mdl_x/up_1/source.blend',
            sourceFormat: 'blend',
            targetFormats: ['glb'],
            clipName: null,
          },
          Timestamp.now(),
        ),
      );

    await loop(5, 'код изменился');

    const job = (await db.collection(CONVERSION_JOBS).doc('job_waiting').get()).data();
    expect(job?.['status']).toBe('queued');
    expect(job?.['attempt']).toBe(0);

    const status = (await statusRef().get()).data() as ConverterStatusDoc;
    expect(status.staleReason).toBe('код изменился');
    expect(status.workerId).toBe('w-test');
  });

  // A job on a big model takes minutes, and the console calls a worker
  // silent after 45 s without a beat: the beat cannot wait for the job.
  it('keeps beating while a turn of the loop takes long', async () => {
    const beats: number[] = [];
    let turns = 0;
    await runWorkerLoop(
      { db, config: CONFIG },
      {
        workerId: 'w-slow',
        shouldStop: () => turns++ >= 1,
        // Stands in for a long job: the turn takes 400 ms.
        staleReason: async () => {
          for (let i = 0; i < 4; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            const doc = (await statusRef().get()).data() as ConverterStatusDoc | undefined;
            if (doc) beats.push(doc.heartbeatAt.toMillis());
          }
          return null;
        },
        status: { blenderVersion: '5.2.2 LTS', startedAt: Timestamp.now() },
        heartbeatMs: 50,
      },
    );
    expect(new Set(beats).size).toBeGreaterThan(1);
  });

  it('reports itself healthy while its code is current', async () => {
    await loop(2, null);

    const status = (await statusRef().get()).data() as ConverterStatusDoc;
    expect(status.staleReason).toBeNull();
    expect(status.outputFormats).toEqual(['glb']);
    expect(Date.now() - status.heartbeatAt.toMillis()).toBeLessThan(10_000);
  });
});

describe.skipIf(running)('runWorkerLoop (skipped)', () => {
  it('needs the emulators; start them with `npm run dev`', () => {
    expect(running).toBe(false);
  });
});
