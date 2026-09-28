import { useState } from 'react';

import type { ModelDoc } from '@holo/shared';

import { regenerateOutputs, saveEntity } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useToast } from '../lib/toast';

/**
 * The size the phone shows the model at (normalize.py, 04 §4.4).
 *
 * The converter fixes what is obviously wrong on its own — Medea arrived
 * 0.17 m tall, the sci-fi girl 19 m — and says what it did. Anything else is
 * the operator's call: a height, or the file's own scale. Either means a new
 * conversion from the stored source.
 */
export function ModelScale({ model }: { model: ModelDoc }) {
  const toast = useToast();
  const [height, setHeight] = useState(model.targetHeightM ? String(model.targetHeightM) : '');
  const [keep, setKeep] = useState(model.keepFileScale === true);
  const [busy, setBusy] = useState(false);

  const scale = model.metadata?.scale;
  const current = model.metadata?.heightM;
  const parsed = height.trim() === '' ? null : Number(height.replace(',', '.'));
  const invalid = parsed !== null && !(parsed >= 0.05 && parsed <= 20);
  const changed = (parsed ?? null) !== (model.targetHeightM ?? null) || keep !== (model.keepFileScale === true);

  async function apply() {
    setBusy(true);
    try {
      await saveEntity({ kind: 'models', entityId: model.id, targetHeightM: parsed, keepFileScale: keep });
      await regenerateOutputs({ kind: 'models', entityId: model.id, reconvert: true });
      toast.success('Размер сохранён — модель конвертируется заново.');
    } catch (caught) {
      toast.error(describeCallableError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="scale">
      <h3>Размер</h3>
      <p className="small">
        {current !== undefined ? <>Рост в сервисе: <strong>{current.toFixed(2)} м</strong>. </> : null}
        {scale && scale.factor !== 1 && scale.reason ? (
          <span className="muted">
            Конвертер изменил масштаб ×{scale.factor.toFixed(scale.factor < 1 ? 3 : 2)}: {scale.reason}.
          </span>
        ) : (
          <span className="muted">Масштаб файла не менялся.</span>
        )}
      </p>
      <div className="row wrap">
        <label className="choice" htmlFor="target-height">
          Рост, м
        </label>
        <input
          id="target-height"
          inputMode="decimal"
          placeholder="авто"
          value={height}
          disabled={busy || keep}
          onChange={(e) => setHeight(e.target.value)}
          style={{ width: 90 }}
        />
        <label className="choice">
          <input type="checkbox" checked={keep} disabled={busy} onChange={(e) => setKeep(e.target.checked)} />
          как в файле
        </label>
        <button type="button" className="secondary" onClick={() => void apply()} disabled={busy || invalid || !changed}>
          {busy ? 'Применяю…' : 'Применить'}
        </button>
      </div>
      {invalid && <p className="error small">От 0.05 до 20 м, или пусто — автоматически.</p>}
      <p className="muted small">
        Авто: персонаж со скелетом вне 1.2–2.3 м становится 1.75 м; остальное, ошибившееся в единицах
        (сантиметры вместо метров), возвращается в метры.
      </p>
    </section>
  );
}
