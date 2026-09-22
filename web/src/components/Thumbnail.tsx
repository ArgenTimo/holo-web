import type { FileRef } from '@holo/shared';

import { useStorageUrl } from '../lib/storage-urls';

/**
 * 06 §6.1 — the library grid shows a thumbnail. Without it every card looks
 * the same and the operator reads names instead of recognising models.
 */
export function Thumbnail({ file, alt }: { file: FileRef | undefined; alt: string }) {
  const url = useStorageUrl(file?.path);

  if (!file) {
    return (
      <div className="thumb thumb-empty" title="Превью не снято">
        <span>нет превью</span>
      </div>
    );
  }

  return (
    <div className="thumb">
      {url ? <img src={url} alt={alt} loading="lazy" /> : <span className="muted small">…</span>}
    </div>
  );
}
