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

import { shareSource } from './callables';
import { db, storage } from './firebase';
import { describeFileProblem, extensionOf } from './upload-checks';

export { ACCEPTED_EXTENSIONS, describeFileProblem, extensionOf } from './upload-checks';

export interface UploadRequest {
  kind: EntityKind;
  name: string;
  rigId: string | null;
  file: File;
  /** Which asset of an archive this record is (archive.ts), when it holds several. */
  archiveEntry?: string | null;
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
    archiveEntry: request.archiveEntry ?? null,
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

export interface ArchiveAssetRequest {
  kind: EntityKind;
  name: string;
  /** Group key (archive.ts). */
  entry: string;
}

/**
 * Several assets of one archive, one record each (archive.ts): the archive is
 * uploaded once, to the first record, and copied server-side under the
 * others (`shareSource`) — each copy is an ordinary upload the trigger
 * converts, with the record's `archiveEntry` saying which asset is its.
 *
 * @returns the records created, in the order asked.
 */
export async function uploadArchiveAssets(
  file: File,
  assets: readonly ArchiveAssetRequest[],
  rigId: string | null,
  onProgress?: (fraction: number) => void,
): Promise<UploadResult[]> {
  const [first, ...rest] = assets;
  if (!first) return [];

  // The others' records first, pointing at uploads that are still to come:
  // the copy lands where the record already expects it (03 §3.4).
  const others: UploadResult[] = [];
  for (const asset of rest) {
    const entityId = newId(asset.kind === 'models' ? 'models' : 'animations');
    const uploadId = newId('jobs');
    const now = Timestamp.now();
    const document =
      asset.kind === 'models'
        ? newModelDoc({ name: asset.name, rigId }, now)
        : newAnimationDoc({ name: asset.name, rigId }, now);
    await setDoc(doc(db, asset.kind, entityId), {
      ...document,
      currentUploadId: uploadId,
      archiveEntry: asset.entry,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    others.push({ entityId, uploadId });
  }

  const head = await createDraftAndUpload({
    kind: first.kind,
    name: first.name,
    rigId,
    file,
    archiveEntry: first.entry,
    ...(onProgress ? { onProgress } : {}),
  });

  if (rest.length > 0) {
    await shareSource({
      from: { kind: first.kind, entityId: head.entityId },
      to: rest.map((asset, index) => ({ kind: asset.kind, entityId: (others[index] as UploadResult).entityId })),
      extension: extensionOf(file.name),
    });
  }
  return [head, ...others];
}
