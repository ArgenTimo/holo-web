// «Снять превью» for every model that has none (or one of an older upload): the console's own capture, taken by
// the platform API's headless browser on this computer's GPU (platform/, decision 0037). Thumbnails appear in the
// library as they land; the queue is seen in the holo platform's activity bar.
import { useState } from 'react';

import type { ModelDoc } from '@holo/shared';
import { PLATFORM_API } from '../lib/platform';

export function AutoThumbs({ models }: { models: (ModelDoc & { id: string })[] | null }) {
  const [state, setState] = useState<string | null>(null);
  const missing = (models ?? []).filter((m) => {
    const up = m.currentUploadId;
    return m.draftFiles?.canonical && up && !String(m.draftFiles?.thumbnail?.path ?? '').includes(`/${up}/`);
  }).length;
  if (!missing && !state) return null;
  return (
    <button type="button" className="pill filter" disabled={state === 'busy'}
            title="Превью снимает сама консоль в невидимом браузере — тем же ракурсом, что кнопка «Снять превью». По одной, ~20 с на модель."
            onClick={async () => {
              setState('busy');
              try {
                const r = await fetch(`${PLATFORM_API}/api/thumbnails/missing`, { method: 'POST' });
                if (!r.ok) throw new Error(String(r.status));
                const j = (await r.json()) as { queued: unknown[] };
                setState(`в очереди: ${j.queued.length}`);
              } catch {
                setState('API платформы не отвечает (scripts/platform.sh start)');
              }
            }}>
      {state && state !== 'busy' ? state : `снять превью: ${missing} без превью`}
    </button>
  );
}
