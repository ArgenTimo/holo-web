/**
 * Reading bytes out of Cloud Storage.
 *
 * Hashing is streamed rather than buffered: a source may be 200 MB (04 §4.2),
 * and holding that in a function's memory to compute one digest is avoidable.
 */

import { createHash } from 'node:crypto';

import { getStorage } from 'firebase-admin/storage';

import { HASH_PREFIX } from './hashing';

export interface StoredObject {
  contentHash: string;
  sizeBytes: number;
}

export function bucket(name?: string) {
  return name ? getStorage().bucket(name) : getStorage().bucket();
}

/**
 * @returns the object's server-computed hash and its true size.
 *
 * The size is read back from the object rather than taken from the event, so
 * the record cannot disagree with the bytes (00 rule 5).
 */
export async function hashStoredObject(
  path: string,
  bucketName?: string,
): Promise<StoredObject> {
  const file = bucket(bucketName).file(path);
  const hash = createHash('sha256');

  await new Promise<void>((resolve, reject) => {
    file
      .createReadStream()
      .on('data', (chunk: Buffer) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve());
  });

  const [metadata] = await file.getMetadata();

  return {
    contentHash: HASH_PREFIX + hash.digest('hex'),
    sizeBytes: Number(metadata.size ?? 0),
  };
}

export async function downloadBytes(path: string, bucketName?: string): Promise<Uint8Array> {
  const [contents] = await bucket(bucketName).file(path).download();
  return new Uint8Array(contents);
}
