/**
 * Moving bytes between Storage and the job's working directory.
 */

import { createWriteStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

import { getStorage } from 'firebase-admin/storage';

import { contentHash } from './hashing';

export interface UploadedFile {
  path: string;
  sizeBytes: number;
  contentHash: string;
}

function bucket() {
  return getStorage().bucket();
}

/** Streams an object to disk. A 200 MB source should not pass through memory. */
export async function downloadToFile(storagePath: string, localPath: string): Promise<void> {
  await pipeline(bucket().file(storagePath).createReadStream(), createWriteStream(localPath));
}

/**
 * @returns the stored path with a hash computed here, from the bytes that were
 *          sent (00 rule 5: the client never supplies one).
 */
export async function uploadFile(
  localPath: string,
  storagePath: string,
  contentType: string,
): Promise<UploadedFile> {
  const bytes = await readFile(localPath);
  await bucket().file(storagePath).save(bytes, { contentType, resumable: false });

  return {
    path: storagePath,
    sizeBytes: bytes.byteLength,
    contentHash: contentHash(bytes),
  };
}

export async function readStoredBytes(storagePath: string): Promise<Uint8Array> {
  const [contents] = await bucket().file(storagePath).download();
  return new Uint8Array(contents);
}

export const CONTENT_TYPES: Record<string, string> = {
  glb: 'model/gltf-binary',
  usdz: 'model/vnd.usdz+zip',
  png: 'image/png',
};
