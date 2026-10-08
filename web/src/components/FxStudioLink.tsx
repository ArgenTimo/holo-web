// The «Эффекты» tab of a model: where effects are built now. The panels below stay — they set what the PHONE app
// gets for this model (enabledEffects + the author's defaults, decision 0031) and the service's glitch thresholds;
// the effects studio builds layered effects for the AR panel of the web demo (decision 0034).
import { useState } from 'react';

import type { ModelDoc } from '@holo/shared';

import { openInFxStudio } from '../lib/platform';

export function FxStudioLink({ model }: { model: ModelDoc & { id: string } }) {
  const [err, setErr] = useState<string | null>(null);
  const published = model.status === 'published';
  return (
    <div className="fx-link">
      <div>
        <b>Студия эффектов</b>
        <p className="muted small">
          Эффекты из слоёв (голограмма, тление, огонь, частицы…) для панели AR — собираются в студии эффектов.
          Ниже — то, что получает приложение для этой модели, и пороги глитча, которые считает сервис.
        </p>
      </div>
      <button type="button" className="secondary" disabled={!published}
              title={published ? 'открыть эту модель в студии эффектов' : 'студия показывает модели из каталога — сначала опубликуйте'}
              onClick={() => openInFxStudio(model.id).catch((e: Error) => setErr(e.message))}>
        открыть в студии эффектов
      </button>
      {err && <p className="error small">{err}</p>}
    </div>
  );
}
