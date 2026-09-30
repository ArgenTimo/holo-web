/**
 * The conversion queue (11 §11.5).
 *
 * Claiming happens inside a transaction that also takes a lease, so two workers
 * cannot hold one job and a worker that dies does not take its job with it.
 */

import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';

import type { ConversionJobDoc, Validation, ValidationCode, ValidationIssue } from '@holo/shared';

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
 * Reads the record a failed job belongs to, inside the transaction that will
 * mark it — or `null` when a newer upload has taken over, which then has a job
 * of its own and must not be overwritten (03 §3.4).
 */
async function failureTarget(
  tx: FirebaseFirestore.Transaction,
  db: Firestore,
  job: Pick<ConversionJobDoc, 'entityType' | 'entityId' | 'uploadId'>,
): Promise<{ ref: FirebaseFirestore.DocumentReference; validation: Validation | undefined } | null> {
  const ref = db.collection(job.entityType).doc(job.entityId);
  const snapshot = await tx.get(ref);
  if (!snapshot.exists || snapshot.get('currentUploadId') !== job.uploadId) return null;
  return { ref, validation: snapshot.get('validation') as Validation | undefined };
}

/**
 * The record's validation once its conversion has definitively failed.
 *
 * A job that will not run again leaves nothing to wait for, so the record must
 * stop saying «ожидает проверки»: that would be a claim about the state that is
 * false. Issues from an earlier successful check are kept — a failed
 * regeneration does not make the canonical GLB any less valid.
 */
export function failedValidation(
  previous: Validation | undefined,
  error: { code: ValidationCode; message: string },
  now: Timestamp,
): Validation {
  const kept: ValidationIssue[] = (previous?.issues ?? []).filter((issue) => issue.code !== error.code);
  return {
    status: 'error',
    issues: [...kept, { code: error.code, severity: 'error', message: error.message }],
    checkedAt: now,
  };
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
        const error: { code: ValidationCode; message: string } = {
          code: 'CONVERSION_FAILED',
          message: `Конвертация не завершилась за ${options.maxAttempts} попытки — воркер не отвечал.`,
        };
        const target = await failureTarget(tx, db, job);
        tx.update(doc.ref, {
          status: 'failed',
          workerId: null,
          leaseExpiresAt: null,
          finishedAt: now,
          error,
        });
        if (target) {
          tx.update(target.ref, {
            validation: failedValidation(target.validation, error, now),
            updatedAt: now,
          });
        }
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
        lastWorkerId: options.workerId,
        startedAt: now,
        leaseExpiresAt: Timestamp.fromMillis(now.toMillis() + options.leaseSeconds * 1000),
        // A retry starts from the beginning; the bar must too.
        progress: null,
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
  const error = { code: details.code, message: details.message };

  await db.runTransaction(async (tx) => {
    // A retry is still something to wait for; only a final failure is written
    // onto the record.
    const target = shouldRetry ? null : await failureTarget(tx, db, job);
    const now = Timestamp.now();

    tx.update(ref, {
      status: shouldRetry ? 'queued' : 'failed',
      workerId: null,
      leaseExpiresAt: null,
      startedAt: shouldRetry ? null : job.startedAt,
      finishedAt: shouldRetry ? null : now,
      blenderVersion: details.blenderVersion,
      log: details.log,
      droppedObjects: details.droppedObjects ?? null,
      error,
    });

    if (target) {
      tx.update(target.ref, {
        validation: failedValidation(target.validation, error, now),
        updatedAt: now,
      });
    }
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
