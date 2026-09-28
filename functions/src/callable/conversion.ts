/**
 * Callables that queue conversion work (11 §11.4, §11.7).
 *
 * Clients never write `conversionJobs` — `firestore.rules` refuses it — because
 * a job says which file to run Blender on, and letting a client choose that is
 * letting it choose what the worker reads. These callables decide it.
 */

import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

import {
  commandFromClipName,
  formatsForKind,
  newAnimationDoc,
  newId,
  type AnimationDoc,
  type ConversionJobDoc,
  type EntityKind,
  type ModelDoc,
  type RuntimeFormat,
  type SourceFormat,
} from '@holo/shared';

import { collectionFor } from '../lib/collections';
import { outputFormatsFromEnv } from '../lib/intake-store';

const CONVERSION_JOBS = 'conversionJobs';

/** 07 §7.1 — `publish`, `unpublish` and these require authentication. */
function requireOperator(auth: { uid: string } | undefined): string {
  if (!auth?.uid) {
    throw new HttpsError('unauthenticated', 'Требуется вход оператора.');
  }
  return auth.uid;
}

function queuedJob(
  fields: Pick<
    ConversionJobDoc,
    'entityType' | 'entityId' | 'uploadId' | 'mode' | 'sourcePath' | 'sourceFormat' | 'targetFormats' | 'clipName'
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

interface RegenerateRequest {
  /** One entity, or every entity when absent (11 §11.4). */
  kind?: EntityKind;
  entityId?: string;
  /**
   * Re-run the whole normalisation from the stored source, rather than only
   * re-deriving the outputs from the canonical GLB.
   *
   * Needed when the converter itself changes: a record converted by an older
   * version carries a canonical GLB that the current one would not produce.
   */
  reconvert?: boolean;
}

/**
 * «Перегенерировать выходные форматы» (11 §11.4).
 *
 * Re-derives the outputs from the stored canonical GLB, so widening
 * `OUTPUT_FORMATS` does not mean re-uploading anything.
 */
export const regenerateOutputs = onCall<RegenerateRequest>(
  { timeoutSeconds: 120 },
  async (request) => {
    requireOperator(request.auth);

    const db = getFirestore();
    const formats: RuntimeFormat[] = outputFormatsFromEnv();
    const now = Timestamp.now();

    const targets: { kind: EntityKind; id: string; doc: ModelDoc | AnimationDoc }[] = [];

    async function collect(kind: EntityKind, id?: string): Promise<void> {
      if (id) {
        const snapshot = await db.collection(collectionFor(kind)).doc(id).get();
        if (!snapshot.exists) throw new HttpsError('not-found', `Нет такой записи: ${id}`);
        targets.push({ kind, id, doc: snapshot.data() as ModelDoc });
        return;
      }
      const all = await db.collection(collectionFor(kind)).get();
      for (const doc of all.docs) {
        targets.push({ kind, id: doc.id, doc: doc.data() as ModelDoc });
      }
    }

    if (request.data?.entityId) {
      if (!request.data.kind) {
        throw new HttpsError('invalid-argument', 'entityId без kind.');
      }
      await collect(request.data.kind, request.data.entityId);
    } else if (request.data?.kind) {
      await collect(request.data.kind);
    } else {
      await collect('models');
      await collect('animations');
    }

    const batch = db.batch();
    const queued: string[] = [];
    const skipped: { id: string; reason: string }[] = [];

    const reconvert = request.data?.reconvert === true;

    for (const target of targets) {
      const uploadId = target.doc.currentUploadId;
      const canonical = target.doc.draftFiles?.canonical;
      const source = target.doc.draftFiles?.source;

      const input = reconvert ? source : canonical;

      if (!input || !uploadId) {
        skipped.push({
          id: target.id,
          reason: reconvert ? 'нет исходника' : 'нет канонического GLB',
        });
        continue;
      }

      const sourceFormat = reconvert
        ? ((input.path.split('.').pop() ?? 'glb') as SourceFormat)
        : ('glb' as SourceFormat);

      const jobId = newId('jobs');
      batch.set(
        db.collection(CONVERSION_JOBS).doc(jobId),
        queuedJob(
          {
            entityType: target.kind,
            entityId: target.id,
            uploadId,
            // `normalize` re-runs Blender on the source; `regenerate_outputs`
            // only re-derives from the canonical GLB (11 §11.4).
            mode: reconvert ? 'normalize' : 'regenerate_outputs',
            sourcePath: input.path,
            sourceFormat,
            targetFormats: formatsForKind(target.kind, formats),
            clipName: null,
          },
          now,
        ),
      );
      queued.push(jobId);
    }

    await batch.commit();

    return { queued: queued.length, skipped, formats, reconvert };
  },
);

interface ExtractClipsRequest {
  modelId: string;
  /** Clip names to turn into animation records, as shown in the UI. */
  clips: { clipName: string; command: string; name?: string }[];
}

/**
 * «Извлечь клипы как анимации» (11 §11.7).
 *
 * Creates an animation record per selected clip and queues a job that exports
 * that one action to its own GLB. This is what turns one file from an artist
 * into a full set of commands for the phone.
 */
export const extractClips = onCall<ExtractClipsRequest>(
  { timeoutSeconds: 120 },
  async (request) => {
    requireOperator(request.auth);

    const { modelId, clips } = request.data ?? {};
    if (!modelId || !Array.isArray(clips) || clips.length === 0) {
      throw new HttpsError('invalid-argument', 'Нужны modelId и непустой список клипов.');
    }

    const db = getFirestore();
    const modelSnapshot = await db.collection('models').doc(modelId).get();
    if (!modelSnapshot.exists) throw new HttpsError('not-found', `Нет модели ${modelId}`);

    const model = modelSnapshot.data() as ModelDoc;
    const canonical = model.draftFiles?.canonical;
    if (!canonical) {
      throw new HttpsError(
        'failed-precondition',
        'У модели нет канонического GLB — сначала дождитесь конвертации.',
      );
    }

    const available = new Set(model.metadata?.clipNames ?? []);
    const now = Timestamp.now();
    const formats = outputFormatsFromEnv();
    const batch = db.batch();
    // One record per model and clip (11 §11.7): the converter extracts every
    // embedded clip on its own, and a clip already extracted is re-extracted
    // into its record rather than given a second one.
    const linked = await db.collection('animations').where('sourceModelId', '==', modelId).get();
    const byClip = new Map(linked.docs.map((doc) => [doc.get('sourceClipName') as string, doc]));
    const created: { animationId: string; clipName: string; command: string }[] = [];

    for (const clip of clips) {
      if (!available.has(clip.clipName)) {
        throw new HttpsError(
          'invalid-argument',
          `В модели нет клипа «${clip.clipName}». Есть: ${[...available].join(', ')}`,
        );
      }

      // The UI pre-fills this and the operator may edit it; an empty or
      // unusable one is refused rather than guessed (11 §11.7).
      const command = clip.command || commandFromClipName(clip.clipName) || '';
      if (command === '') {
        throw new HttpsError(
          'invalid-argument',
          `Для клипа «${clip.clipName}» не задана команда.`,
        );
      }

      const existing = byClip.get(clip.clipName);
      const animationId = existing?.id ?? newId('animations');
      const uploadId = newId('jobs');

      if (existing) {
        batch.update(existing.ref, {
          name: clip.name || existing.get('name'),
          command,
          rigId: model.rigId,
          currentUploadId: uploadId,
          validation: { status: 'pending', issues: [], checkedAt: now },
          updatedAt: now,
        });
      } else {
        batch.set(db.collection('animations').doc(animationId), {
          ...newAnimationDoc(
            {
              name: clip.name || clip.clipName,
              command,
              rigId: model.rigId,
              source: { modelId, clipName: clip.clipName },
            },
            now,
          ),
          currentUploadId: uploadId,
        });
      }

      batch.set(
        db.collection(CONVERSION_JOBS).doc(newId('jobs')),
        queuedJob(
          {
            entityType: 'animations',
            entityId: animationId,
            uploadId,
            mode: 'extract_clip',
            // The model's canonical GLB is the input.
            sourcePath: canonical.path,
            sourceFormat: 'glb',
            targetFormats: formatsForKind('animations', formats),
            clipName: clip.clipName,
          },
          now,
        ),
      );

      created.push({ animationId, clipName: clip.clipName, command });
    }

    await batch.commit();

    return { created };
  },
);

export { FieldValue };

interface ShareSourceRequest {
  /** The record whose upload holds the archive. */
  from: { kind: EntityKind; entityId: string };
  /** Records to convert other assets of the same archive into. */
  to: { kind: EntityKind; entityId: string }[];
  /** The archive's extension: `zip`, `rar` or `7z`. */
  extension: string;
}

/**
 * One archive, several records (11 §11.2, archive.ts).
 *
 * The upload page sends an asset pack once, to the first record it creates,
 * and asks for a copy under each other record's own upload. Each copy is an
 * ordinary upload to the storage trigger — hashed, queued, converted — and
 * the record's `archiveEntry` says which asset of the archive is its.
 */
export const shareSource = onCall<ShareSourceRequest>({ timeoutSeconds: 300 }, async (request) => {
  requireOperator(request.auth);
  const { from, to, extension } = request.data ?? ({} as ShareSourceRequest);
  if (!from?.entityId || !Array.isArray(to) || to.length === 0) {
    throw new HttpsError('invalid-argument', 'Нужны from и непустой to.');
  }
  if (!['zip', 'rar', '7z'].includes(extension)) {
    throw new HttpsError('invalid-argument', `Копировать можно только архив, не «.${extension}».`);
  }

  const db = getFirestore();
  const bucket = getStorage().bucket();

  async function sourcePath(target: { kind: EntityKind; entityId: string }): Promise<string> {
    const snapshot = await db.collection(collectionFor(target.kind)).doc(target.entityId).get();
    const uploadId = snapshot.get('currentUploadId') as string | undefined;
    if (!snapshot.exists || !uploadId) {
      throw new HttpsError('not-found', `Нет черновика ${target.entityId}.`);
    }
    return `drafts/${target.kind}/${target.entityId}/${uploadId}/source.${extension}`;
  }

  const origin = bucket.file(await sourcePath(from));
  const [exists] = await origin.exists();
  if (!exists) throw new HttpsError('failed-precondition', 'Архив ещё не загружен.');

  const copied: string[] = [];
  for (const target of to) {
    await origin.copy(bucket.file(await sourcePath(target)));
    copied.push(target.entityId);
  }
  return { copied };
});
