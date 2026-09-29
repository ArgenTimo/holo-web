/**
 * The holo glitch on one model (decision 0027): shown in the viewer or not,
 * on for the app or not, and how it behaves — every knob here goes to the
 * app with the model and is applied there exactly as in the viewer.
 */

import { useEffect, useRef, useState } from 'react';

import {
  DEFAULT_GLITCH_SETTINGS,
  GLITCH_LIMITS,
  type GlitchSettings,
  type GlitchStyle,
} from '@holo/shared';

import { setModelEffect } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useToast } from '../lib/toast';
import type { ProbeOptions } from '../viewer/probe';
import { EffectReport, type EffectState } from './EffectReport';

const EFFECT_ID = 'holo_glitch';

interface Props {
  modelId: string;
  enabledForApp: boolean;
  preview: boolean;
  onPreview(on: boolean): void;
  settings: GlitchSettings;
  onSettings(settings: GlitchSettings): void;
  state: EffectState;
  showZones: boolean;
  onShowZones(on: boolean): void;
  probe: ProbeOptions | null;
  onProbe(probe: ProbeOptions | null): void;
}

type NumericKey = keyof typeof GLITCH_LIMITS;

const SLIDERS: { key: NumericKey; label: string; hint: string; format(value: number): string; step: number }[] = [
  {
    key: 'sensitivity',
    label: 'Чувствительность',
    hint: 'С каких багов появляется: слева — только грубые, справа — все артефакты. Обычное движение не трогает никогда.',
    format: (v) => `${Math.round(v * 100)}%`,
    step: 0.05,
  },
  {
    key: 'strength',
    label: 'Сила',
    hint: 'Насколько сильно глитчит там, где появился.',
    format: (v) => `${Math.round(v * 100)}%`,
    step: 0.05,
  },
  {
    key: 'min_duration_s',
    label: 'Мин. длительность',
    hint: 'Баг короче этого не закрывается: касание на полсекунды можно пропустить.',
    format: (v) => `${v.toFixed(2)} с`,
    step: 0.05,
  },
  {
    key: 'fade_s',
    label: 'Плавность',
    hint: 'Сколько глитч нарастает до бага и гаснет после.',
    format: (v) => `${v.toFixed(2)} с`,
    step: 0.05,
  },
  {
    key: 'contact_margin_m',
    label: 'Зазор касания',
    hint: 'На каком расстоянии от реального объекта уже глитчит. 0 — только при заходе внутрь.',
    format: (v) => `${Math.round(v * 100)} см`,
    step: 0.005,
  },
  {
    key: 'radius_scale',
    label: 'Размер зоны',
    hint: 'Во сколько раз зона шире места бага.',
    format: (v) => `×${v.toFixed(2)}`,
    step: 0.05,
  },
];

const STYLES: { value: GlitchStyle; label: string }[] = [
  { value: 'pixels', label: 'Пиксели' },
  { value: 'lines', label: 'Полосы' },
  { value: 'mixed', label: 'Смесь' },
];

export function EffectPanel({
  modelId,
  enabledForApp,
  preview,
  onPreview,
  settings,
  onSettings,
  state,
  showZones,
  onShowZones,
  probe,
  onProbe,
}: Props) {
  const toast = useToast();
  const [toggling, setToggling] = useState(false);
  const [saving, setSaving] = useState<'idle' | 'pending' | 'saved'>('idle');
  const saveTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    },
    [],
  );

  // Seen at once; saved to the model once the hand stops.
  function change(next: GlitchSettings) {
    onSettings(next);
    if (!preview) onPreview(true);
    setSaving('pending');
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      setModelEffect({ modelId, effectId: EFFECT_ID, settings: next })
        .then(() => setSaving('saved'))
        .catch((error: unknown) => {
          setSaving('idle');
          toast.error(describeCallableError(error));
        });
    }, 600);
  }

  async function toggleForApp() {
    setToggling(true);
    try {
      const next = !enabledForApp;
      const { data } = await setModelEffect({ modelId, effectId: EFFECT_ID, enabled: next });
      toast.success(
        next
          ? `Голо-глитч включён для приложения.${data.catalogChanged ? '' : ' В каталоге появится после публикации модели.'}`
          : 'Голо-глитч выключен для приложения.',
      );
      if (next) onPreview(true);
    } catch (error) {
      toast.error(describeCallableError(error));
    } finally {
      setToggling(false);
    }
  }

  return (
    <div className="effect-panel">
      <div className="effect-panel-head">
        <div>
          <strong>Голо-глитч</strong>
          <p className="muted small">
            Закрывает голограммой места, где анимация ломает модель: растяжения, схлопывания, изломы, проход
            сквозь тело.
          </p>
        </div>
      </div>

      <div className="effect-switches">
        <label className="switch">
          <input type="checkbox" checked={preview} onChange={(e) => onPreview(e.target.checked)} />
          <span>Показывать в просмотре</span>
        </label>
        <label className="switch" title="Эффект и его настройки уходят в каталог вместе с моделью">
          <input type="checkbox" checked={enabledForApp} disabled={toggling} onChange={() => void toggleForApp()} />
          <span>Включён для приложения</span>
        </label>
      </div>

      <EffectReport state={state} settings={settings} showZones={showZones} onShowZones={onShowZones} />

      <div className="effect-probe">
        <label className="switch" title="Глитч там, где модель касается реального объекта — в AR это стол, стена, рука">
          <input
            type="checkbox"
            checked={settings.contact}
            onChange={(e) => change({ ...settings, contact: e.target.checked })}
          />
          <span>Глитч при касании объектов</span>
        </label>
        <label className="switch">
          <input
            type="checkbox"
            checked={probe !== null}
            disabled={!settings.contact}
            onChange={(e) => onProbe(e.target.checked ? { shape: 'sphere', size: 0.2, opacity: 0.35 } : null)}
          />
          <span>Тестовый объект в просмотре</span>
        </label>
        {probe && (
          <>
            <p className="muted small">
              Тяните стрелки в просмотре и проведите объект сквозь модель — так телефон будет глитчить
              касание с реальным миром. Считается на лету, без подготовки.
            </p>
            <div className="segmented" role="radiogroup" aria-label="Форма объекта">
              {(['sphere', 'box'] as const).map((shape) => (
                <button
                  key={shape}
                  type="button"
                  role="radio"
                  aria-checked={probe.shape === shape}
                  className={probe.shape === shape ? 'on' : ''}
                  onClick={() => onProbe({ ...probe, shape })}
                >
                  {shape === 'sphere' ? 'Шар' : 'Куб'}
                </button>
              ))}
            </div>
            <label className="effect-slider">
              <span className="effect-slider-label">
                Размер объекта
                <span className="mono">{Math.round(probe.size * 100)} см</span>
              </span>
              <input
                type="range"
                min={0.05}
                max={0.6}
                step={0.01}
                value={probe.size}
                onChange={(e) => onProbe({ ...probe, size: Number(e.target.value) })}
              />
            </label>
            <label className="effect-slider" title="100% — сплошной объект: закрывает модель за собой, как настоящий">
              <span className="effect-slider-label">
                Непрозрачность объекта
                <span className="mono">{Math.round(probe.opacity * 100)}%</span>
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={probe.opacity}
                onChange={(e) => onProbe({ ...probe, opacity: Number(e.target.value) })}
              />
            </label>
          </>
        )}
      </div>

      <div className="effect-settings">
        <div className="effect-settings-head">
          <span className="small">Настройки</span>
          <span className="muted small">
            {saving === 'pending' ? 'сохраняю…' : saving === 'saved' ? 'сохранено в модели' : ''}
          </span>
          <button type="button" className="ghost small" onClick={() => change({ ...DEFAULT_GLITCH_SETTINGS })}>
            по умолчанию
          </button>
        </div>

        <div className="segmented" role="radiogroup" aria-label="Вид глитча">
          {STYLES.map((style) => (
            <button
              key={style.value}
              type="button"
              role="radio"
              aria-checked={settings.style === style.value}
              className={settings.style === style.value ? 'on' : ''}
              onClick={() => change({ ...settings, style: style.value })}
            >
              {style.label}
            </button>
          ))}
        </div>

        {SLIDERS.map((slider) => {
          const [low, high] = GLITCH_LIMITS[slider.key];
          const value = settings[slider.key];
          return (
            <label key={slider.key} className="effect-slider" title={slider.hint}>
              <span className="effect-slider-label">
                {slider.label}
                <span className="mono">{slider.format(value)}</span>
              </span>
              <input
                type="range"
                min={low}
                max={high}
                step={slider.step}
                value={value}
                onChange={(e) => change({ ...settings, [slider.key]: Number(e.target.value) })}
              />
              <span className="muted small">{slider.hint}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
