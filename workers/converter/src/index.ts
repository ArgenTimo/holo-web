/**
 * The converter worker (11 §11.1).
 *
 * A plain process beside the emulators, because Cloud Functions cannot run
 * Blender. It takes work from a Firestore queue, so the container version of
 * this — item 9 of the 07 §7.2 checklist — is the same program with a different
 * service account.
 */

import { hostname } from 'node:os';

import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

import { PROJECT_ID, STORAGE_BUCKET, newId, useEmulators } from '@holo/shared';

import { blenderVersion } from './blender';
import { loadConverterConfig } from './config';
import { runJob } from './pipeline';
import { claimNextJob, completeJob, failJob, reclaimExpiredLeases } from './queue';

async function main(): Promise<void> {
  useEmulators();

  const config = loadConverterConfig();
  const workerId = `${hostname()}-${process.pid}-${newId('jobs').slice(-6)}`;

  const version = await blenderVersion(config.blenderBin);
  if (version === null) {
    // 08 §8.1 — the single most common reason nothing converts.
    console.error(
      `Blender не найден: «${config.blenderBin}» не запускается.\n` +
        'Установите Blender 4.2+ или укажите BLENDER_BIN в .env (08 §8.1).',
    );
    process.exit(1);
  }

  initializeApp({ projectId: PROJECT_ID, storageBucket: STORAGE_BUCKET });
  const db = getFirestore();
  const deps = { db, config };

  console.log(
    `[converter] worker ${workerId} · Blender ${version} · форматы ${config.outputFormats.join(', ')} · таймаут ${config.timeoutS}s`,
  );

  let stopping = false;
  const stop = () => {
    if (stopping) process.exit(1);
    stopping = true;
    console.log('[converter] останавливаюсь после текущей задачи…');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  const claimOptions = {
    workerId,
    leaseSeconds: config.leaseSeconds,
    maxAttempts: config.maxAttempts,
  };

  while (!stopping) {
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

  console.log('[converter] остановлен');
  process.exit(0);
}

main().catch((error) => {
  console.error('[converter] не удалось запуститься', error);
  process.exit(1);
});
