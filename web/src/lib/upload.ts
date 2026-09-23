/**
 * Creating a draft and putting a file behind it (04 §4.3).
 *
 * Order matters and is not arbitrary: the record exists, and points at this
 * upload, *before* the bytes land. The storage trigger checks that pointer and
 * writes nothing if it has moved on (03 §3.4) — so an upload the record does
 * not yet know about would simply be discarded.
 */

import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { ref, uploadBytesResumable } from 'firebase/storage';
import { Timestamp } from 'firebase/firestore';

import {
  newAnimationDoc,
  newId,
  newModelDoc,
  type EntityKind,
  type SourceFormat,
} from '@holo/shared';

import { db, storage } from './firebase';
import { describeFileProblem, extensionOf } from './upload-checks';

export { ACCEPTED_EXTENSIONS, describeFileProblem, extensionOf } from './upload-checks';

export interface UploadRequest {
  kind: EntityKind;
  name: string;
  rigId: string | null;
  file: File;
  onProgress?(fraction: number): void;
}

export interface UploadResult {
  entityId: string;
  uploadId: string;
}

export async function createDraftAndUpload(request: UploadRequest): Promise<UploadResult> {
  const problem = describeFileProblem(request.file);
  if (problem) throw new Error(problem);

  const extension = extensionOf(request.file.name) as SourceFormat;
  const entityId = newId(request.kind === 'models' ? 'models' : 'animations');
  const uploadId = newId('jobs');
  const now = Timestamp.now();

  const document =
    request.kind === 'models'
      ? newModelDoc({ name: request.name, rigId: request.rigId }, now)
      : newAnimationDoc({ name: request.name, rigId: request.rigId }, now);

  const entityRef = doc(db, request.kind, entityId);
  await setDoc(entityRef, {
    ...document,
    currentUploadId: uploadId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const path = `drafts/${request.kind}/${entityId}/${uploadId}/source.${extension}`;
  const task = uploadBytesResumable(ref(storage, path), request.file, {
    contentType: request.file.type || 'application/octet-stream',
  });

  await new Promise<void>((resolve, reject) => {
    task.on(
      'state_changed',
      (snapshot) =>
        request.onProgress?.(
          snapshot.totalBytes === 0 ? 0 : snapshot.bytesTransferred / snapshot.totalBytes,
        ),
      reject,
      () => resolve(),
    );
  });

  return { entityId, uploadId };
}

/**
 * Replaces the file behind an existing draft (06 §6.1, "Replace file").
 *
 * The pointer moves first, which is what makes the previous upload's trigger a
 * no-op rather than a race (03 §3.4).
 */
export async function replaceSource(
  kind: EntityKind,
  entityId: string,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  const problem = describeFileProblem(file);
  if (problem) throw new Error(problem);

  const extension = extensionOf(file.name) as SourceFormat;
  const uploadId = newId('jobs');

  await updateDoc(doc(db, kind, entityId), {
    currentUploadId: uploadId,
    updatedAt: serverTimestamp(),
  });

  const path = `drafts/${kind}/${entityId}/${uploadId}/source.${extension}`;
  const task = uploadBytesResumable(ref(storage, path), file, {
    contentType: file.type || 'application/octet-stream',
  });

  await new Promise<void>((resolve, reject) => {
    task.on(
      'state_changed',
      (snapshot) =>
        onProgress?.(snapshot.totalBytes === 0 ? 0 : snapshot.bytesTransferred / snapshot.totalBytes),
      reject,
      () => resolve(),
    );
  });

  return uploadId;
}
