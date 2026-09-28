/**
 * The worker's loop: reclaim, claim, run, record (11 §11.5).
 *
 * Apart from `index.ts` so the format matrix can run the real loop in its own
 * process — which is what lets a red-proof mutation of the pipeline show up in
 * the matrix at all.
 */

import { jobFormatsDisagree } from './config';
import type { PipelineDeps } from './pipeline';
import { runJob } from './pipeline';
import { claimNextJob, completeJob, failJob, reclaimExpiredLeases } from './queue';

export interface WorkerLoopOptions {
  workerId: string;
  shouldStop(): boolean;
}

export async function runWorkerLoop(deps: PipelineDeps, options: WorkerLoopOptions): Promise<void> {
  const { db, config } = deps;
  const workerId = options.workerId;
  const claimOptions = {
    workerId,
    leaseSeconds: config.leaseSeconds,
    maxAttempts: config.maxAttempts,
  };

  while (!options.shouldStop()) {
    try {
      await reclaimExpiredLeases(db, claimOptions);
      const job = await claimNextJob(db, claimOptions);

      if (!job) {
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
      const result = await runJob(deps, job);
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
}
