/**
 * `onObjectFinalized` on `drafts/**` (04 §4.3).
 *
 * The trigger itself does as little as possible: it decides (a pure function),
 * then applies (a transaction). Conversion happens in the worker, because Cloud
 * Functions cannot run Blender (11 §11.1).
 */

import { Timestamp, getFirestore } from 'firebase-admin/firestore';
import { onObjectFinalized } from 'firebase-functions/v2/storage';

import { applyIntake, outputFormatsFromEnv } from '../lib/intake-store';
import { hashStoredObject } from '../lib/storage-files';
import { decideIntake } from '../lib/upload-intake';

export const onDraftObjectFinalized = onObjectFinalized(
  {
    // A 200 MB source is streamed through a hash, not buffered, but the read
    // itself still takes time on a laptop (04 §4.2).
    timeoutSeconds: 300,
    memory: '512MiB',
  },
  async (event) => {
    const path = event.data.name;
    const decision = decideIntake(path, Number(event.data.size ?? 0));

    if (decision.action === 'ignore') {
      // Every object written under drafts/ lands here, including the ones the
      // converter writes, so this is the common case and not worth a log line.
      return;
    }

    const outcome = await applyIntake(
      {
        db: getFirestore(),
        hashObject: (objectPath) => hashStoredObject(objectPath, event.data.bucket),
        outputFormats: outputFormatsFromEnv(),
        now: () => Timestamp.now(),
      },
      decision,
      path,
    );

    if (!outcome.applied) {
      console.warn(`[intake] ${path}: ${outcome.reason}`);
      return;
    }

    console.log(
      `[intake] ${path}: ${decision.action}${outcome.jobId ? ` job=${outcome.jobId}` : ''}`,
    );
  },
);
