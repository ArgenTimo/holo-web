/**
 * The holo shimmer on one model (decision 0030): that it is a hologram,
 * quietly; glitter; now and then a glitch band sweeping down. In the app it
 * is on whenever the model is shown, if the model has it.
 */

import { useEffect, useRef, useState } from 'react';

import { DEFAULT_SHIMMER_SETTINGS, SHIMMER_LIMITS, type ShimmerSettings } from '@holo/shared';

import { setModelEffect } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useToast } from '../lib/toast';

const EFFECT_ID = 'holo_shimmer';

const percent = (v: number) => `${Math.round(v * 100)}%`;

type NumericKey = keyof typeof SHIMMER_LIMITS;

const GROUPS: {
  title: string;
  sliders: { key: NumericKey; label: string; hint: string; step: number; format(value: number): string }[];
}[] = [
  {
    title: 'Голограмма',
    sliders: [
      { key: 'hologram', label: 'Голограмма', hint: 'Лёгкий оттенок и сканлинии: видно, что это голограмма, но без нажима.', step: 0.05, format: percent },
      { key: 'rim', label: 'Свечение по контуру', hint: 'Голо-свечение там, где поверхность уходит от взгляда.', step: 0.05, format: percent },
      { key: 'flicker', label: 'Мерцание', hint: 'Лёгкое дрожание яркости и редкие провалы, как у проектора.', step: 0.05, format: percent },
      { key: 'opacity', label: 'Непрозрачность модели', hint: '100% — сплошная; ниже — сквозь модель видно, что за ней.', step: 0.05, format: percent },
    ],
  },
  {
    title: 'Глиттер',
    sliders: [
      {
        key: 'glitter',
        label: 'Глиттер',
        hint: 'Микропиксели, переливающиеся по модели; больше по контуру. Внизу шкалы — единичные пиксели на всю модель.',
        step: 0.01,
        format: (v) => (v === 0 ? 'нет' : v < 0.2 ? `${Math.round(v * 100)}% · единичные` : v < 0.5 ? `${Math.round(v * 100)}% · редкий` : `${Math.round(v * 100)}% · густой`),
      },
      { key: 'glitter_px', label: 'Размер искры', hint: 'Сторона пикселя-искры; 1 px — мельчайшие точки, как брызги дождя.', step: 1, format: (v) => `${v} px` },
    ],
  },
  {
    title: 'Полоса',
    sliders: [
      {
        key: 'sweep_every_s',
        label: 'Как часто',
        hint: 'Примерно раз в столько секунд; 0 — никогда. Полоса всегда проходит модель целиком: если она медленнее, следующая подождёт.',
        step: 0.5,
        format: (v) => (v === 0 ? 'никогда' : `~${v.toFixed(1)} с`),
      },
      { key: 'sweep_height_m', label: 'Высота полосы', hint: 'Толщина проходящей полосы глитча.', step: 0.01, format: (v) => `${Math.round(v * 100)} см` },
      { key: 'sweep_speed_m_s', label: 'Скорость', hint: 'Как быстро полоса проходит сверху вниз.', step: 0.1, format: (v) => `${v.toFixed(1)} м/с` },
      { key: 'sweep_strength', label: 'Сила', hint: 'Насколько сильно глитчит полоса. Вид (пиксели/полосы) — из настроек голо-глитча.', step: 0.05, format: percent },
    ],
  },
];

interface Props {
  modelId: string;
  enabledForApp: boolean;
  preview: boolean;
  onPreview(on: boolean): void;
  settings: ShimmerSettings;
  onSettings(settings: ShimmerSettings): void;
}

export function ShimmerPanel({ modelId, enabledForApp, preview, onPreview, settings, onSettings }: Props) {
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

  function change(next: ShimmerSettings) {
    onSettings(next);
    if (!preview) onPreview(true);
    setSaving('pending');
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      setModelEffect({ modelId, effectId: EFFECT_ID, settings: next as never })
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
          ? `Голо-мерцание включено: в приложении модель будет с ним всегда.${data.catalogChanged ? '' : ' В каталоге появится после публикации модели.'}`
          : 'Голо-мерцание выключено для приложения.',
      );
    } catch (error) {
      toast.error(describeCallableError(error));
    } finally {
      setToggling(false);
    }
  }

  return (
    <div className="effect-panel">
      <div className="effect-panel-head">
        <strong>Голо-мерцание</strong>
        <p className="muted small">
          Модель — голограмма, но не навязчиво: лёгкие сканлинии и свечение по контуру, мерцание, полупрозрачность,
          глиттер из микропикселей и время от времени полоса глитча через всю модель. В приложении — всегда, если
          включено.
        </p>
      </div>

      <div className="effect-switches">
        <label className="switch">
          <input type="checkbox" checked={preview} onChange={(e) => onPreview(e.target.checked)} />
          <span>Показывать в просмотре</span>
        </label>
        <label className="switch">
          <input type="checkbox" checked={enabledForApp} disabled={toggling} onChange={() => void toggleForApp()} />
          <span>Включено для приложения</span>
        </label>
      </div>

      <div className="effect-settings">
        <div className="effect-settings-head">
          <span className="small">Настройки</span>
          <span className="muted small">
            {saving === 'pending' ? 'сохраняю…' : saving === 'saved' ? 'сохранено в модели' : ''}
          </span>
          <button type="button" className="ghost small" onClick={() => change({ ...DEFAULT_SHIMMER_SETTINGS })}>
            по умолчанию
          </button>
        </div>
        {GROUPS.map((group) => (
          <div key={group.title} className="effect-group">
            <span className="effect-group-title">{group.title}</span>
            {group.title === 'Полоса' && (
              <div className="segmented" role="radiogroup" aria-label="Направление полосы">
                {(['down', 'up'] as const).map((direction) => (
                  <button
                    key={direction}
                    type="button"
                    role="radio"
                    aria-checked={settings.sweep_direction === direction}
                    className={settings.sweep_direction === direction ? 'on' : ''}
                    onClick={() => change({ ...settings, sweep_direction: direction })}
                  >
                    {direction === 'down' ? 'Сверху вниз ↓' : 'Снизу вверх ↑'}
                  </button>
                ))}
              </div>
            )}
            {group.sliders.map((slider) => {
              const [low, high] = SHIMMER_LIMITS[slider.key];
              return (
                <label key={slider.key} className="effect-slider" title={slider.hint}>
                  <span className="effect-slider-label">
                    {slider.label}
                    <span className="mono">{slider.format(settings[slider.key])}</span>
                  </span>
                  <input
                    type="range"
                    min={low}
                    max={high}
                    step={slider.step}
                    value={settings[slider.key]}
                    onChange={(e) => change({ ...settings, [slider.key]: Number(e.target.value) })}
                  />
                </label>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
