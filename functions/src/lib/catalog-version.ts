/**
 * Reads `meta/catalog.version` — the counter behind the catalog `ETag`
 * (03 §3.1), and the only way the app learns that anything changed.
 */

import type { Firestore } from 'firebase-admin/firestore';

import type { CatalogMetaDoc } from '@holo/shared';

export const META_COLLECTION = 'meta';
export const CATALOG_DOC = 'catalog';

export interface CatalogVersionSource {
  currentVersion(): Promise<number>;
}

export class FirestoreCatalogVersion implements CatalogVersionSource {
  constructor(private readonly db: Firestore) {}

  /**
   * @returns 0 when the counter does not exist yet. Nothing has ever been
   *          published, so the catalog is empty and version 0 describes it
   *          honestly — this is not an error worth failing `/health` over.
   */
  async currentVersion(): Promise<number> {
    const snapshot = await this.db.collection(META_COLLECTION).doc(CATALOG_DOC).get();
    if (!snapshot.exists) return 0;
    const data = snapshot.data() as Partial<CatalogMetaDoc> | undefined;
    return typeof data?.version === 'number' ? data.version : 0;
  }
}
