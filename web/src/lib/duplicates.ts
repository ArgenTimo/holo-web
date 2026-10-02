/**
 * Duplicates checked before an upload (decision 0032): the file's SHA-256 is
 * computed here and looked up among the records' sources — a file that is
 * already in the library is not sent again. The storage trigger checks the
 * same thing on the server; this only saves the upload and says so earlier.
 */

import { collection, getDocs, query, where } from 'firebase/firestore';

import type { EntityKind } from '@holo/shared';

import { db } from './firebase';

/** `sha256:<hex>`, as the server writes it; `null` where the browser cannot hash (not a secure context). */
export async function hashFile(file: Blob): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `sha256:${hex}`;
}

export interface ExistingUpload {
  kind: EntityKind;
  id: string;
  name: string;
  /** Which asset of an archive the record is; `null` for a whole file. */
  archiveEntry: string | null;
}

/** Every record, models and animations, whose source is exactly these bytes. */
export async function recordsWithSource(contentHash: string): Promise<ExistingUpload[]> {
  const found: ExistingUpload[] = [];
  for (const kind of ['models', 'animations'] as const) {
    const snapshot = await getDocs(query(collection(db, kind), where('draftFiles.source.contentHash', '==', contentHash)));
    for (const doc of snapshot.docs) {
      // A rejected duplicate holds the same bytes too; the original is the one to point at.
      if (doc.get('duplicateOf')) continue;
      found.push({
        kind,
        id: doc.id,
        name: doc.get('name') as string,
        archiveEntry: (doc.get('archiveEntry') as string | null | undefined) ?? null,
      });
    }
  }
  return found;
}
