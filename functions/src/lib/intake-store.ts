/**
 * Applying an {@link IntakeDecision} to Firestore (04 §4.3).
 *
 * Kept apart from the trigger so the staleness rule — the one that stops a slow
 * upload from overwriting the one that replaced it — is testable without
 * provoking a real race.
 */

import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';

import {
  newId,
  formatsForKind,
  resolveOutputFormats,
  type ConversionJobDoc,
  type FileRef,
  type RuntimeFormat,
  type SourceFormat,
} from '@holo/shared';

import { COLLECTIONS, collectionFor } from './collections';
import type { DraftObjectLocation } from './draft-paths';
import type { IntakeDecision } from './upload-intake';

export interface IntakeOutcome {
  applied: boolean;
  /** Why nothing was written, for the log. */
  reason?: string;
  jobId?: string;
}

export interface IntakeDependencies {
  db: Firestore;
  /** Computes the hash from the stored bytes (00 rule 5). */
  hashObject(path: string): Promise<{ contentHash: string; sizeBytes: number }>;
  outputFormats: RuntimeFormat[];
  now(): Timestamp;
}

function fileRef(path: string, hash: { contentHash: string; sizeBytes: number }, now: Timestamp): FileRef {
  return {
    path,
    sizeBytes: hash.sizeBytes,
    contentHash: hash.contentHash,
    uploadedAt: now,
  };
}

/**
 * True when this upload is still the one the draft points at.
 *
 * 03 §3.4: a stale trigger must not overwrite newer metadata. The check has to
 * happen inside the transaction that writes, or the answer can go out of date
 * between reading it and acting on it.
 */
function isCurrentUpload(data: Record<string, unknown> | undefined, uploadId: string): boolean {
  return data?.['currentUploadId'] === uploadId;
}

async function recordSource(
  deps: IntakeDependencies,
  location: DraftObjectLocation,
  format: SourceFormat,
  path: string,
): Promise<IntakeOutcome> {
  const hash = await deps.hashObject(path);
  const now = deps.now();
  const entityRef = deps.db.collection(collectionFor(location.kind)).doc(location.entityId);
  const jobId = newId('jobs');
  const jobRef = deps.db.collection(COLLECTIONS.conversionJobs).doc(jobId);

  return deps.db.runTransaction(async (tx) => {
    const snapshot = await tx.get(entityRef);
    if (!snapshot.exists) {
      return { applied: false, reason: `no such ${location.kind} record: ${location.entityId}` };
    }
    if (!isCurrentUpload(snapshot.data(), location.uploadId)) {
      return { applied: false, reason: `upload ${location.uploadId} is no longer current` };
    }

    // The same bytes, as the same asset, behind another record: a duplicate
    // (decision 0032). Recorded and not converted — the operator sees why.
    const archiveEntry = (snapshot.get('archiveEntry') as string | null | undefined) ?? null;
    const same = await tx.get(
      deps.db.collection(collectionFor(location.kind)).where('draftFiles.source.contentHash', '==', hash.contentHash),
    );
    const original = same.docs.find(
      (other) => other.id !== location.entityId && ((other.get('archiveEntry') as string | null | undefined) ?? null) === archiveEntry,
    );
    if (original) {
      tx.update(entityRef, {
        'draftFiles.source': fileRef(path, hash, now),
        validation: {
          status: 'error',
          issues: [
            {
              code: 'DUPLICATE',
              severity: 'error',
              message: `Этот файл уже загружен: «${original.get('name') as string}» (${original.id}). Дубль не конвертируется — удалите эту запись.`,
            },
          ],
          checkedAt: now,
        },
        duplicateOf: original.id,
        updatedAt: now,
      });
      return { applied: true, reason: `duplicate of ${original.id}` };
    }

    tx.update(entityRef, {
      'draftFiles.source': fileRef(path, hash, now),
      duplicateOf: null,
      // Everything downstream describes the canonical GLB, which does not exist
      // yet. Clearing it now stops the detail screen showing the previous
      // upload's metadata beside the new file's name.
      'draftFiles.canonical': FieldValue.delete(),
      'draftFiles.outputs': {},
      metadata: null,
      validation: { status: 'pending', issues: [], checkedAt: now },
      updatedAt: now,
    });

    const job: Omit<ConversionJobDoc, 'id'> = {
      entityType: location.kind,
      entityId: location.entityId,
      uploadId: location.uploadId,
      mode: 'normalize',
      sourcePath: path,
      sourceFormat: format,
      targetFormats: formatsForKind(location.kind, deps.outputFormats),
      clipName: null,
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
    tx.set(jobRef, job);

    return { applied: true, jobId };
  });
}

async function recordThumbnail(
  deps: IntakeDependencies,
  location: DraftObjectLocation,
  path: string,
): Promise<IntakeOutcome> {
  const hash = await deps.hashObject(path);
  const now = deps.now();
  const entityRef = deps.db.collection(collectionFor(location.kind)).doc(location.entityId);

  return deps.db.runTransaction(async (tx) => {
    const snapshot = await tx.get(entityRef);
    if (!snapshot.exists) {
      return { applied: false, reason: `no such ${location.kind} record: ${location.entityId}` };
    }
    if (!isCurrentUpload(snapshot.data(), location.uploadId)) {
      return { applied: false, reason: `upload ${location.uploadId} is no longer current` };
    }

    // A thumbnail says nothing about the model's geometry, so validation is
    // deliberately left alone.
    tx.update(entityRef, {
      'draftFiles.thumbnail': fileRef(path, hash, now),
      updatedAt: now,
    });

    return { applied: true };
  });
}

async function recordRejection(
  deps: IntakeDependencies,
  location: DraftObjectLocation,
  code: string,
  message: string,
): Promise<IntakeOutcome> {
  const now = deps.now();
  const entityRef = deps.db.collection(collectionFor(location.kind)).doc(location.entityId);

  return deps.db.runTransaction(async (tx) => {
    const snapshot = await tx.get(entityRef);
    if (!snapshot.exists) {
      return { applied: false, reason: `no such ${location.kind} record: ${location.entityId}` };
    }
    if (!isCurrentUpload(snapshot.data(), location.uploadId)) {
      return { applied: false, reason: `upload ${location.uploadId} is no longer current` };
    }

    tx.update(entityRef, {
      validation: {
        status: 'error',
        issues: [{ code, severity: 'error', message }],
        checkedAt: now,
      },
      updatedAt: now,
    });

    return { applied: true };
  });
}

export async function applyIntake(
  deps: IntakeDependencies,
  decision: IntakeDecision,
  path: string,
): Promise<IntakeOutcome> {
  switch (decision.action) {
    case 'ignore':
      return { applied: false, reason: decision.reason };
    case 'convert':
      return recordSource(deps, decision.location, decision.format, path);
    case 'record-thumbnail':
      return recordThumbnail(deps, decision.location, path);
    case 'reject':
      return recordRejection(deps, decision.location, decision.code, decision.message);
  }
}

/** Reads `OUTPUT_FORMATS` from the environment, failing loudly on a typo. */
export function outputFormatsFromEnv(env: NodeJS.ProcessEnv = process.env): RuntimeFormat[] {
  return resolveOutputFormats(env);
}
