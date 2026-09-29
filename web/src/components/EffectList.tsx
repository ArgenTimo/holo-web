/**
 * Effects, next to the animations they play over (decision 0027).
 *
 * The name toggles the effect in the viewer, for whichever animation is
 * playing; ✓ turns it on for the app — the catalog then carries, for every
 * animation of this model's rig, where the glitch goes.
 */

import { useEffect, useRef, useState } from 'react';

import { DEFAULT_EFFECT_INTENSITY, EFFECTS } from '@holo/shared';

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
  /** Per effect, 0..1: what the viewer shows now. */
  intensity: Record<string, number>;
  onIntensity(effectId: string, value: number): void;
}

export function EffectList({ modelId, enabled, preview, onPreview, intensity, onIntensity }: Props) {
  const toast = useToast();
  const [pending, setPending] = useState<string | null>(null);
  const saveTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
  }, []);

  // Seen at once while dragging; saved to the model once the hand stops.
  function changeIntensity(effectId: string, value: number) {
    onIntensity(effectId, value);
    if (!preview.includes(effectId)) onPreview(effectId, true);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      setModelEffect({ modelId, effectId, intensity: value }).catch((error: unknown) =>
        toast.error(describeCallableError(error)),
      );
    }, 700);
  }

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
              <label className="effect-intensity" title="С каких искажений появляется глитч и насколько он сильный. Сохраняется в модели и уходит в приложение.">
                <span className="muted small">интенсивность</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round((intensity[effect.id] ?? DEFAULT_EFFECT_INTENSITY) * 100)}
                  onChange={(e) => changeIntensity(effect.id, Number(e.target.value) / 100)}
                  aria-label={`Интенсивность: ${effect.name}`}
                />
                <span className="small mono">{Math.round((intensity[effect.id] ?? DEFAULT_EFFECT_INTENSITY) * 100)}%</span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
