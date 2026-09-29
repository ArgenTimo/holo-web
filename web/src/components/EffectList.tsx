/**
 * Effects, next to the animations they play over (decision 0027).
 *
 * The name toggles the effect in the viewer, for whichever animation is
 * playing; ✓ turns it on for the app — the catalog then carries, for every
 * animation of this model's rig, where the glitch goes.
 */

import { useState } from 'react';

import { EFFECTS } from '@holo/shared';

import { setModelEffect } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useToast } from '../lib/toast';

const DESCRIPTIONS: Record<string, string> = {
  holo_glitch: 'закрывает голограммой места, где анимация растягивает или ломает модель',
};

interface Props {
  modelId: string;
  enabled: readonly string[];
  preview: readonly string[];
  onPreview(effectId: string, on: boolean): void;
}

export function EffectList({ modelId, enabled, preview, onPreview }: Props) {
  const toast = useToast();
  const [pending, setPending] = useState<string | null>(null);

  async function toggle(effectId: string, name: string) {
    const next = !enabled.includes(effectId);
    setPending(effectId);
    try {
      const { data } = await setModelEffect({ modelId, effectId, enabled: next });
      toast.success(
        next
          ? `«${name}» включён для приложения.${data.catalogChanged ? '' : ' В каталоге появится после публикации модели.'}`
          : `«${name}» выключен для приложения.`,
      );
      // Seeing is how the operator checks it: turning it on shows it too.
      if (next) onPreview(effectId, true);
    } catch (error) {
      toast.error(describeCallableError(error));
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="review-list effect-list">
      <div className="row wrap review-list-head">
        <span className="muted small">Эффекты — поверх любой анимации</span>
      </div>
      <ul aria-label="Эффекты">
        {EFFECTS.map((effect) => {
          const on = enabled.includes(effect.id);
          const shown = preview.includes(effect.id);
          return (
            <li key={effect.id} className={shown ? 'review-row selected' : 'review-row'}>
              <button
                type="button"
                className={on ? 'verdict approve on' : 'verdict approve'}
                title={on ? 'Включён для приложения — нажмите, чтобы выключить' : 'Включить для приложения'}
                aria-label={`Для приложения: ${effect.name}`}
                aria-pressed={on}
                disabled={pending !== null}
                onClick={() => void toggle(effect.id, effect.name)}
              >
                ✓
              </button>
              <button
                type="button"
                className="review-name"
                aria-pressed={shown}
                onClick={() => onPreview(effect.id, !shown)}
                title={shown ? 'Убрать из просмотра' : 'Показать в просмотре'}
              >
                {effect.name}
                <span className="muted small"> · {DESCRIPTIONS[effect.id] ?? effect.trigger}</span>
                <span className="muted small">{shown ? ' · в просмотре' : ''}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
