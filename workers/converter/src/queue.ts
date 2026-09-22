/**
 * The conversion queue (11 §11.5).
 *
 * Claiming happens inside a transaction that also takes a lease, so two workers
 * cannot hold one job and a worker that dies does not take its job with it.
 */

import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';

import type { ConversionJobDoc, ValidationCode } from '@holo/shared';

export const CONVERSION_JOBS = 'conversionJobs';

export interface ClaimOptions {
  workerId: string;
  leaseSeconds: number;
  maxAttempts: number;
}

function withId(snapshot: FirebaseFirestore.DocumentSnapshot): ConversionJobDoc {
  return { ...(snapshot.data() as ConversionJobDoc), id: snapshot.id };
}

/**
 * Returns jobs whose lease has expired to the queue.
 *
 * A worker killed mid-Blender leaves its job `running` forever otherwise. The
 * lease is what makes that recoverable without anyone noticing the worker died
 * — and `maxAttempts` is what stops it recovering for ever.
 */
export async function reclaimExpiredLeases(
  db: Firestore,
  options: ClaimOptions,
): Promise<number> {
  const now = Timestamp.now();
  const stale = await db
    .collection(CONVERSION_JOBS)
    .where('status', '==', 'running')
    .where('leaseExpiresAt', '<', now)
    .limit(20)
    .get();

  let reclaimed = 0;

  for (const doc of stale.docs) {
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      const job = fresh.data() as ConversionJobDoc | undefined;
      if (!job || job.status !== 'running') return;
      if (job.leaseExpiresAt && job.leaseExpiresAt.toMillis() >= now.toMillis()) return;

      if (job.attempt >= options.maxAttempts) {
        tx.update(doc.ref, {
          status: 'failed',
          workerId: null,
          leaseExpiresAt: null,
          finishedAt: now,
          error: {
            code: 'CONVERSION_FAILED' satisfies ValidationCode,
            message: `Конвертация не завершилась за ${options.maxAttempts} попытки — воркер не отвечал.`,
          },
        });
      } else {
        tx.update(doc.ref, {
          status: 'queued',
          workerId: null,
          leaseExpiresAt: null,
          startedAt: null,
        });
      }
      reclaimed += 1;
    });
  }

  return reclaimed;
}

/**
 * @returns the claimed job, or `null` when the queue is empty.
 *
 * The candidate is read outside the transaction and re-read inside it: another
 * worker may have taken it in between, and only the transaction can say so.
 */
export async function claimNextJob(
  db: Firestore,
  options: ClaimOptions,
): Promise<ConversionJobDoc | null> {
  const candidates = await db
    .collection(CONVERSION_JOBS)
    .where('status', '==', 'queued')
    .orderBy('queuedAt', 'asc')
    .limit(5)
    .get();

  for (const candidate of candidates.docs) {
    const claimed = await db.runTransaction<ConversionJobDoc | null>(async (tx) => {
      const fresh = await tx.get(candidate.ref);
      const job = fresh.data() as ConversionJobDoc | undefined;
      if (!job || job.status !== 'queued') return null;

      const now = Timestamp.now();
      const update = {
        status: 'running' as const,
        attempt: job.attempt + 1,
        workerId: options.workerId,
        startedAt: now,
        leaseExpiresAt: Timestamp.fromMillis(now.toMillis() + options.leaseSeconds * 1000),
      };
      tx.update(candidate.ref, update);
      return { ...job, ...update, id: candidate.id };
    });

    if (claimed) return claimed;
  }

  return null;
}

export interface JobLog {
  stdout: string;
  stderr: string;
}

export type DroppedObject = { name: string; type: string; reason: string };

export async function completeJob(
  db: Firestore,
  jobId: string,
  details: {
    blenderVersion: string | null;
    log: JobLog | null;
    droppedObjects?: DroppedObject[] | null;
  },
): Promise<void> {
  await db.collection(CONVERSION_JOBS).doc(jobId).update({
    status: 'done',
    finishedAt: Timestamp.now(),
    leaseExpiresAt: null,
    workerId: null,
    error: null,
    blenderVersion: details.blenderVersion,
    log: details.log,
    droppedObjects: details.droppedObjects ?? null,
  });
}

export interface FailureDetails {
  code: ValidationCode;
  message: string;
  blenderVersion: string | null;
  log: JobLog | null;
  droppedObjects?: DroppedObject[] | null;
  /**
   * Whether trying again could produce a different answer.
   *
   * A killed Blender might work second time; a `.zip` with two models will not.
   * Retrying a deterministic failure only delays the operator seeing it.
   */
  retryable: boolean;
}

export async function failJob(
  db: Firestore,
  job: ConversionJobDoc,
  details: FailureDetails,
  maxAttempts: number,
): Promise<'retry' | 'failed'> {
  const ref = db.collection(CONVERSION_JOBS).doc(job.id);
  const shouldRetry = details.retryable && job.attempt < maxAttempts;

  await ref.update({
    status: shouldRetry ? 'queued' : 'failed',
    workerId: null,
    leaseExpiresAt: null,
    startedAt: shouldRetry ? null : job.startedAt,
    finishedAt: shouldRetry ? null : Timestamp.now(),
    blenderVersion: details.blenderVersion,
    log: details.log,
    droppedObjects: details.droppedObjects ?? null,
    error: { code: details.code, message: details.message },
  });

  return shouldRetry ? 'retry' : 'failed';
}

/** Queues a job. Used by the callables, which clients reach instead of writing here. */
export function queuedJob(
  fields: Omit<
    ConversionJobDoc,
    'id' | 'status' | 'attempt' | 'workerId' | 'leaseExpiresAt' | 'blenderVersion' | 'log' | 'error' | 'queuedAt' | 'startedAt' | 'finishedAt'
  >,
  now: Timestamp,
): Omit<ConversionJobDoc, 'id'> {
  return {
    ...fields,
    status: 'queued',
    attempt: 0,
    workerId: null,
    leaseExpiresAt: null,
    blenderVersion: null,
    log: null,
    droppedObjects: null,
    error: null,
    queuedAt: now,
    startedAt: null,
    finishedAt: null,
  };
}

export { FieldValue };
