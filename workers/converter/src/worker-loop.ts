/**
 * The worker's loop: reclaim, claim, run, record (11 §11.5).
 *
 * Apart from `index.ts` so the format matrix can run the real loop in its own
 * process — which is what lets a red-proof mutation of the pipeline show up in
 * the matrix at all.
 */

import { Timestamp } from 'firebase-admin/firestore';

import {
  CONVERTER_HEARTBEAT_S,
  CONVERTER_STATUS_DOC,
  type ConverterStatusDoc,
} from '@holo/shared';

import { jobFormatsDisagree } from './config';
import type { PipelineDeps } from './pipeline';
import { runJob } from './pipeline';
import { CONVERSION_JOBS, claimNextJob, completeJob, failJob, reclaimExpiredLeases } from './queue';
import { sweepDuplicates } from './dedup-merge';
import { sweepEffectTracks } from './effect-sweep';
import { readStoredBytes } from './storage';

export interface WorkerLoopOptions {
  workerId: string;
  shouldStop(): boolean;
  /** Why this worker must not take jobs right now — its code went stale. */
  staleReason?(): Promise<string | null>;
  /**
   * Publish `meta/converter` for the console. The format matrix runs this
   * loop too, and leaves it out: its worker is not the stand's.
   */
  status?: { blenderVersion: string; startedAt: Timestamp };
  /** How often `status` is rewritten while the loop runs; tests shorten it. */
  heartbeatMs?: number;
  /**
   * Keep effect tracks up to date while the queue is empty (decision 0027).
   * The stand's worker does; the format matrix's does not.
   */
  effects?: boolean;
  /** Merge full duplicates after each job (decision 0032). */
  dedup?: boolean;
}

/** How often an idle worker looks for stale effect tracks. */
/** How often an idle worker looks for full duplicates. */
const DEDUP_IDLE_MS = 60_000;

const EFFECT_SWEEP_MS = 5000;

export async function runWorkerLoop(deps: PipelineDeps, options: WorkerLoopOptions): Promise<void> {
  const { db, config } = deps;
  const workerId = options.workerId;
  const claimOptions = {
    workerId,
    leaseSeconds: config.leaseSeconds,
    maxAttempts: config.maxAttempts,
  };

  let lastBeat = 0;
  let reportedStale: string | null = null;
  let lastSweep = 0;
  let lastDedup = 0;
  let jobJustFinished = false;

  async function beat(staleReason: string | null): Promise<void> {
    if (!options.status) return;
    const doc: ConverterStatusDoc = {
      workerId,
      blenderVersion: options.status.blenderVersion,
      outputFormats: config.outputFormats,
      startedAt: options.status.startedAt,
      heartbeatAt: Timestamp.now(),
      staleReason,
    };
    await db.collection(CONVERTER_STATUS_DOC.collection).doc(CONVERTER_STATUS_DOC.id).set(doc);
    lastBeat = Date.now();
  }

  // A job on a big model runs for minutes; the console calls a worker silent
  // after 45 s without a beat (converter-status.ts). So it beats on a timer
  // too, not only between jobs.
  const timer = options.status
    ? setInterval(() => {
        void beat(reportedStale).catch(() => undefined);
      }, options.heartbeatMs ?? CONVERTER_HEARTBEAT_S * 1000)
    : null;
  timer?.unref?.();

  try {
    while (!options.shouldStop()) {
      try {
        const staleReason = (await options.staleReason?.()) ?? null;
        if (staleReason !== reportedStale || Date.now() - lastBeat >= CONVERTER_HEARTBEAT_S * 1000) {
          if (staleReason !== null && reportedStale === null) {
            console.error(`[converter] ${staleReason}`);
          }
          reportedStale = staleReason;
          await beat(staleReason);
        }

        // Stale: leave the queue alone. The jobs wait, and the next worker —
        // started on the new code — takes them (11 §11.5).
        if (staleReason !== null) {
          await new Promise((resolve) => setTimeout(resolve, config.pollIntervalMs));
          continue;
        }

        // Full duplicates, after every job and once a minute when idle — an
        // upload refused at intake leaves a record but no job (decision 0032).
        if (options.dedup && (jobJustFinished || Date.now() - lastDedup >= DEDUP_IDLE_MS)) {
          jobJustFinished = false;
          lastDedup = Date.now();
          await sweepDuplicates(db, console.log).catch((error: unknown) => console.error('[dedup] обход упал', error));
        }

        await reclaimExpiredLeases(db, claimOptions);
        const job = await claimNextJob(db, claimOptions);

        if (!job) {
          if (options.effects && Date.now() - lastSweep >= EFFECT_SWEEP_MS) {
            // A queued job interrupts the analysis: checked every 2 s, the
            // flag read between the analysis' slices.
            let jobWaiting = false;
            const queueWatch = setInterval(() => {
              db.collection(CONVERSION_JOBS)
                .where('status', '==', 'queued')
                .limit(1)
                .get()
                .then((snap) => {
                  if (!snap.empty) jobWaiting = true;
                })
                .catch(() => undefined);
            }, 2000);
            const worked = await sweepEffectTracks({
              db,
              readBytes: readStoredBytes,
              log: console.log,
              shouldStop: () => jobWaiting,
            })
              .finally(() => clearInterval(queueWatch))
              .catch(
              (error: unknown) => {
                console.error('[effects] обход упал', error);
                return false;
              },
            );
            // Nothing left to do: wait a while. A track computed: look again
            // at once — but after the queue, which always comes first.
            if (!worked) lastSweep = Date.now();
            if (worked) continue;
          }
          await new Promise((resolve) => setTimeout(resolve, config.pollIntervalMs));
          continue;
        }

        console.log(
          `[converter] ${job.id} ${job.mode} ${job.entityType}/${job.entityId} попытка ${job.attempt}`,
        );
        // Never produce a set the functions did not ask for, or the reverse.
        const mismatch = jobFormatsDisagree(job.entityType, job.targetFormats, config);
        if (mismatch) {
          await failJob(
            db,
            job,
            { code: 'CONVERSION_FAILED', message: mismatch, blenderVersion: null, log: null, retryable: false },
            config.maxAttempts,
          );
          console.error(`[converter] ${job.id}: ${mismatch}`);
          continue;
        }

        const started = Date.now();
        jobJustFinished = true;
        const jobRef = db.collection(CONVERSION_JOBS).doc(job.id);
        const result = await runJob(
          {
            ...deps,
            stage: async (stage) => {
              await jobRef.update({ progress: { stage, stageStartedAt: Timestamp.now() } });
            },
          },
          job,
        );
        const seconds = ((Date.now() - started) / 1000).toFixed(1);

        if (result.ok) {
          await completeJob(db, job.id, result.details);
          console.log(`[converter] ${job.id} готово за ${seconds}s`);
        } else {
          const outcome = await failJob(
            db,
            job,
            { ...result.failure, ...result.details },
            config.maxAttempts,
          );
          console.warn(
            `[converter] ${job.id} ${outcome === 'retry' ? 'повтор' : 'не удалось'} за ${seconds}s: ` +
              `${result.failure.code} — ${result.failure.message}`,
          );
        }
      } catch (error) {
        // One bad job must not take the worker down: its lease will expire and
        // it will be picked up again (11 §11.5).
        console.error('[converter] цикл упал', error);
        await new Promise((resolve) => setTimeout(resolve, config.pollIntervalMs));
      }
    }
  } finally {
    if (timer) clearInterval(timer);
  }
}
