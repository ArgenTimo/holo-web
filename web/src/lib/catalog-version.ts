/**
 * Live `catalog_version` for the header (06 §6.4).
 *
 * Read from Firestore rather than polled from `/health`: the operator must see
 * the counter change the moment a publish commits, and `meta/catalog` is
 * readable by an authenticated operator (07 §7.1).
 */

import { doc, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';

import { db } from './firebase';

export function useCatalogVersion(enabled: boolean): number | null {
  const [version, setVersion] = useState<number | null>(null);

  useEffect(() => {
    if (!enabled) {
      setVersion(null);
      return;
    }
    return onSnapshot(
      doc(db, 'meta', 'catalog'),
      (snapshot) => setVersion(snapshot.exists() ? (snapshot.get('version') as number) : 0),
      // Nothing has been published yet, or the seed has not run. Either way the
      // header shows a dash rather than an error the operator cannot act on.
      () => setVersion(null),
    );
  }, [enabled]);

  return version;
}
