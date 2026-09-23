/**
 * 11 §11.5 — claiming, leases and the single retry.
 *
 * Against the real emulator: claiming lives inside a transaction, and a fake
 * that did not implement transactions would be testing itself.
 */

import { Timestamp } from 'firebase-admin/firestore';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { ConversionJobDoc } from '@holo/shared';

import {
  CONVERSION_JOBS,
  claimNextJob,
  completeJob,
  failJob,
  queuedJob,
  reclaimExpiredLeases,
} from '../src/queue';
import {
  clearCollection,
  closeTestFirestore,
  firestoreEmulatorRunning,
  testFirestore,
} from './support/emulator';

const running = await firestoreEmulatorRunning();

const OPTIONS = { workerId: 'worker-a', leaseSeconds: 60, maxAttempts: 2 };

describe.skipIf(!running)('the conversion queue', () => {
  const db = running ? testFirestore() : (null as never);

  async function enqueue(id: string, at = Timestamp.now()): Promise<void> {
    await db
      .collection(CONVERSION_JOBS)
      .doc(id)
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
          at,
        ),
      );
  }

  async function read(id: string): Promise<ConversionJobDoc> {
    const snapshot = await db.collection(CONVERSION_JOBS).doc(id).get();
    return { ...(snapshot.data() as ConversionJobDoc), id: snapshot.id };
  }

  beforeEach(async () => {
    await clearCollection(db, CONVERSION_JOBS);
  });

  afterAll(async () => {
    await clearCollection(db, CONVERSION_JOBS);
    await closeTestFirestore();
  });

  describe('claiming', () => {
    it('returns nothing when the queue is empty', async () => {
      expect(await claimNextJob(db, OPTIONS)).toBeNull();
    });

    it('claims a queued job, takes a lease and counts the attempt', async () => {
      await enqueue('job_1');

      const claimed = await claimNextJob(db, OPTIONS);

      expect(claimed?.id).toBe('job_1');
      expect(claimed?.status).toBe('running');
      expect(claimed?.attempt).toBe(1);
      expect(claimed?.workerId).toBe('worker-a');
      expect(claimed?.leaseExpiresAt).not.toBeNull();
    });

    // workerId is cleared when a job finishes; this is what says who did it.
    it('remembers which worker claimed it, after the job is done', async () => {
      await enqueue('job_1');
      await claimNextJob(db, OPTIONS);
      await completeJob(db, 'job_1', { blenderVersion: null, log: null });

      const job = await read('job_1');
      expect(job.workerId).toBeNull();
      expect(job.lastWorkerId).toBe('worker-a');
    });

    it('takes the oldest job first', async () => {
      await enqueue('job_new', Timestamp.fromMillis(2_000));
      await enqueue('job_old', Timestamp.fromMillis(1_000));

      expect((await claimNextJob(db, OPTIONS))?.id).toBe('job_old');
    });

    // The whole point of claiming in a transaction.
    it('does not hand one job to two workers', async () => {
      await enqueue('job_1');

      const [a, b] = await Promise.all([
        claimNextJob(db, { ...OPTIONS, workerId: 'worker-a' }),
        claimNextJob(db, { ...OPTIONS, workerId: 'worker-b' }),
      ]);

      const claimed = [a, b].filter((job) => job !== null);
      expect(claimed).toHaveLength(1);
    });

    it('gives a second worker the next job rather than nothing', async () => {
      await enqueue('job_1', Timestamp.fromMillis(1_000));
      await enqueue('job_2', Timestamp.fromMillis(2_000));

      const first = await claimNextJob(db, { ...OPTIONS, workerId: 'worker-a' });
      const second = await claimNextJob(db, { ...OPTIONS, workerId: 'worker-b' });

      expect([first?.id, second?.id].sort()).toEqual(['job_1', 'job_2']);
    });

    it('does not claim a job that is already running', async () => {
      await enqueue('job_1');
      await claimNextJob(db, OPTIONS);

      expect(await claimNextJob(db, OPTIONS)).toBeNull();
    });
  });

  describe('expired leases (a worker that died)', () => {
    async function expireLease(id: string): Promise<void> {
      await db
        .collection(CONVERSION_JOBS)
        .doc(id)
        .update({ leaseExpiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    }

    it('returns the job to the queue so another worker can take it', async () => {
      await enqueue('job_1');
      await claimNextJob(db, OPTIONS);
      await expireLease('job_1');

      expect(await reclaimExpiredLeases(db, OPTIONS)).toBe(1);

      const job = await read('job_1');
      expect(job.status).toBe('queued');
      expect(job.workerId).toBeNull();
      // The attempt already spent is not given back.
      expect(job.attempt).toBe(1);
    });

    it('leaves a live lease alone', async () => {
      await enqueue('job_1');
      await claimNextJob(db, OPTIONS);

      expect(await reclaimExpiredLeases(db, OPTIONS)).toBe(0);
      expect((await read('job_1')).status).toBe('running');
    });

    // A job that reclaims forever is a job nobody ever looks at.
    it('fails a job whose attempts are spent instead of reclaiming it again', async () => {
      await enqueue('job_1');
      await claimNextJob(db, OPTIONS);
      await expireLease('job_1');
      await reclaimExpiredLeases(db, OPTIONS);
      await claimNextJob(db, OPTIONS);
      await expireLease('job_1');

      await reclaimExpiredLeases(db, OPTIONS);

      const job = await read('job_1');
      expect(job.status).toBe('failed');
      expect(job.attempt).toBe(2);
      expect(job.error?.code).toBe('CONVERSION_FAILED');
    });
  });

  describe('finishing', () => {
    it('records a success with the Blender version and the log', async () => {
      await enqueue('job_1');
      await claimNextJob(db, OPTIONS);

      await completeJob(db, 'job_1', {
        blenderVersion: '5.2.2 LTS',
        log: { stdout: 'out', stderr: '' },
      });

      const job = await read('job_1');
      expect(job.status).toBe('done');
      expect(job.blenderVersion).toBe('5.2.2 LTS');
      expect(job.error).toBeNull();
      expect(job.leaseExpiresAt).toBeNull();
      expect(job.finishedAt).not.toBeNull();
    });

    // 11 §11.5 — at most one retry.
    it('requeues a retryable failure once, then fails it', async () => {
      await enqueue('job_1');

      const first = await claimNextJob(db, OPTIONS);
      expect(
        await failJob(
          db,
          first as ConversionJobDoc,
          {
            code: 'CONVERSION_FAILED',
            message: 'Blender был остановлен',
            blenderVersion: null,
            log: null,
            retryable: true,
          },
          OPTIONS.maxAttempts,
        ),
      ).toBe('retry');
      expect((await read('job_1')).status).toBe('queued');

      const second = await claimNextJob(db, OPTIONS);
      expect(second?.attempt).toBe(2);
      expect(
        await failJob(
          db,
          second as ConversionJobDoc,
          {
            code: 'CONVERSION_FAILED',
            message: 'Blender был остановлен',
            blenderVersion: null,
            log: null,
            retryable: true,
          },
          OPTIONS.maxAttempts,
        ),
      ).toBe('failed');
      expect((await read('job_1')).status).toBe('failed');
    });

    // A .zip with two models will have two models next time too; retrying only
    // delays the operator seeing the problem.
    it('does not retry a failure that cannot come out differently', async () => {
      await enqueue('job_1');
      const claimed = await claimNextJob(db, OPTIONS);

      const outcome = await failJob(
        db,
        claimed as ConversionJobDoc,
        {
          code: 'ZIP_NO_MODEL',
          message: 'В архиве 2 модели',
          blenderVersion: null,
          log: null,
          retryable: false,
        },
        OPTIONS.maxAttempts,
      );

      expect(outcome).toBe('failed');
      const job = await read('job_1');
      expect(job.status).toBe('failed');
      expect(job.error?.code).toBe('ZIP_NO_MODEL');
      // The operator reads this on the detail screen (06 §6.3a).
      expect(job.error?.message).toContain('2 модели');
    });
  });

  // A job that will not run again leaves nothing to wait for. The record must
  // say so, or its card reads «ожидает проверки» for ever.
  describe('the record a failed job belongs to', () => {
    const FAILURE = {
      code: 'CONVERSION_FAILED' as const,
      message: 'Blender не смог открыть файл: Missing resource, m.bin',
      blenderVersion: null,
      log: null,
      retryable: false,
    };

    async function draft(fields: Record<string, unknown> = {}): Promise<void> {
      await db.collection('models').doc('mdl_x').set({
        currentUploadId: 'up_1',
        validation: { status: 'pending', issues: [], checkedAt: Timestamp.now() },
        ...fields,
      });
    }

    async function validation() {
      return (await db.collection('models').doc('mdl_x').get()).get('validation');
    }

    beforeEach(async () => {
      await clearCollection(db, 'models');
    });

    afterAll(async () => {
      await clearCollection(db, 'models');
    });

    it('turns «pending» into an error carrying the code and the reason', async () => {
      await draft();
      await enqueue('job_1');
      const claimed = await claimNextJob(db, OPTIONS);

      await failJob(db, claimed as ConversionJobDoc, FAILURE, OPTIONS.maxAttempts);

      const result = await validation();
      expect(result.status).toBe('error');
      expect(result.issues).toEqual([
        { code: 'CONVERSION_FAILED', severity: 'error', message: FAILURE.message },
      ]);
    });

    it('leaves the record pending while a retry is still coming', async () => {
      await draft();
      await enqueue('job_1');
      const claimed = await claimNextJob(db, OPTIONS);

      await failJob(db, claimed as ConversionJobDoc, { ...FAILURE, retryable: true }, OPTIONS.maxAttempts);

      expect((await validation()).status).toBe('pending');
    });

    it('marks the record when a dead worker spends the last attempt', async () => {
      await draft();
      await enqueue('job_1');
      for (let attempt = 0; attempt < OPTIONS.maxAttempts; attempt += 1) {
        await claimNextJob(db, OPTIONS);
        await db
          .collection(CONVERSION_JOBS)
          .doc('job_1')
          .update({ leaseExpiresAt: Timestamp.fromMillis(Date.now() - 1000) });
        await reclaimExpiredLeases(db, OPTIONS);
      }

      const result = await validation();
      expect(result.status).toBe('error');
      expect(result.issues[0].code).toBe('CONVERSION_FAILED');
    });

    // 03 §3.4 — the newer upload has its own job and its own truth.
    it('writes nothing onto a record that a newer upload has taken over', async () => {
      await draft({ currentUploadId: 'up_2' });
      await enqueue('job_1');
      const claimed = await claimNextJob(db, OPTIONS);

      await failJob(db, claimed as ConversionJobDoc, FAILURE, OPTIONS.maxAttempts);

      expect((await validation()).status).toBe('pending');
    });

    // A failed regeneration does not make the canonical GLB less valid.
    it('keeps the issues an earlier check found', async () => {
      await draft({
        validation: {
          status: 'warn',
          issues: [{ code: 'BONES_EXTRA', severity: 'warn', message: 'лишняя кость' }],
          checkedAt: Timestamp.now(),
        },
      });
      await enqueue('job_1');
      const claimed = await claimNextJob(db, OPTIONS);

      await failJob(db, claimed as ConversionJobDoc, FAILURE, OPTIONS.maxAttempts);

      const result = await validation();
      expect(result.status).toBe('error');
      expect(result.issues.map((issue: { code: string }) => issue.code)).toEqual([
        'BONES_EXTRA',
        'CONVERSION_FAILED',
      ]);
    });
  });
});

describe.skipIf(running)('the conversion queue (skipped)', () => {
  it('needs the emulators; start them with `npm run dev`', () => {
    expect(running).toBe(false);
  });
});
