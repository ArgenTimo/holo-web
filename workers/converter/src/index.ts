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
import { Timestamp, getFirestore } from 'firebase-admin/firestore';

import { PROJECT_ID, STORAGE_BUCKET, newId, useEmulators } from '@holo/shared';

import { blenderVersion } from './blender';
import { CodeWatch } from './code-watch';
import { formatsDisagreeWithFunctions, loadConverterConfig } from './config';
import { runWorkerLoop } from './worker-loop';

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


  const disagreement = formatsDisagreeWithFunctions(config);
  if (disagreement) {
    console.error(`[converter] ${disagreement}`);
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

  // Fingerprinted before the first job, so a rebuild from here on is seen.
  const codeWatch = await CodeWatch.start();

  await runWorkerLoop(deps, {
    workerId,
    shouldStop: () => stopping,
    staleReason: () => codeWatch.staleReason(),
    status: { blenderVersion: version, startedAt: Timestamp.now() },
    effects: true,
    dedup: true,
  });

  console.log('[converter] остановлен');
  process.exit(0);
}

main().catch((error) => {
  console.error('[converter] не удалось запуститься', error);
  process.exit(1);
});
