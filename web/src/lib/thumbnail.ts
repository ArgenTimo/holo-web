/**
 * Uploading a captured thumbnail (04 §4.8).
 *
 * It goes to the draft's current upload, so the storage trigger records it on
 * the record the operator is looking at (03 §3.4).
 */

import { ref, uploadBytes } from 'firebase/storage';

import { THUMBNAIL_SIZE, type EntityKind } from '@holo/shared';

import { storage } from './firebase';

export async function uploadThumbnail(
  kind: EntityKind,
  entityId: string,
  uploadId: string,
  blob: Blob,
): Promise<void> {
  await uploadBytes(
    ref(storage, `drafts/${kind}/${entityId}/${uploadId}/thumbnail.png`),
    blob,
    { contentType: 'image/png' },
  );
}

export const THUMBNAIL_PX = THUMBNAIL_SIZE.max;
