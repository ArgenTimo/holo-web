/**
 * Download URLs for draft files, for the operator's browser only.
 *
 * The phone never sees one of these: every byte it receives comes through
 * `/api/v1/files/...` (02 §2.4 rule 3). `storage.rules` allows an authenticated
 * operator to read under `drafts/`, which is what the viewer needs.
 */

import { getDownloadURL, ref } from 'firebase/storage';
import { useEffect, useState } from 'react';

import { storage } from './firebase';

export function useStorageUrl(path: string | undefined | null): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!path) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    getDownloadURL(ref(storage, path))
      .then((resolved) => {
        if (!cancelled) setUrl(resolved);
      })
      .catch((error) => {
        console.error('[storage] download URL', path, error);
        if (!cancelled) setUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  return url;
}
