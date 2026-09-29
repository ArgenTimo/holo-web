/**
 * The holo rain on one model (decision 0029): tiny hologram flashes on what
 * faces up. In the app it is turned on by the app's own signal; here it is
 * shown on demand, and the "signal" slider stands in for that signal.
 */

import { useEffect, useRef, useState } from 'react';

import { DEFAULT_RAIN_SETTINGS, RAIN_LIMITS, type RainSettings } from '@holo/shared';

import { setModelEffect } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useToast } from '../lib/toast';

const EFFECT_ID = 'holo_rain';

/** How loud the rain sounds, in words, for the intensity. */
function rainWord(intensity: number): string {
  if (intensity < 0.1) return 'пара капель';
  if (intensity < 0.35) return 'морось';
  if (intensity < 0.6) return 'дождь';
  if (intensity < 0.85) return 'сильный дождь';
  return 'ливень';
}

const RAIN_SLIDERS: {
  key: keyof RainSettings;
  label: string;
  hint: string;
  step: number;
  format(value: number): string;
}[] = [
  {
    key: 'intensity',
    label: 'Интенсивность',
    hint: 'От пары капель до ливня. Сохраняется в модели; в приложении умножается на его сигнал.',
    step: 0.01,
    format: (v) => `${Math.round(v * 100)}% · ${rainWord(v)}`,
  },
  {
    key: 'speed_m_s',
    label: 'Скорость падения',
    hint: 'Как быстро капля проходит сквозь модель сверху вниз.',
    step: 0.1,
    format: (v) => `${v.toFixed(1)} м/с`,
  },
  {
    key: 'streak_m',
    label: 'Хвост капли',
    hint: 'Длина светящегося следа за падающей каплей.',
    step: 0.01,
    format: (v) => `${Math.round(v * 100)} см`,
  },
  {
    key: 'trickle',
    label: 'Стекание',
    hint: 'Сколько воды медленно ползёт вниз по телу после удара.',
    step: 0.05,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    key: 'drop_px',
    label: 'Брызги',
    hint: 'Размер пикселя-брызги там, где капля бьёт в то, что смотрит вверх.',
    step: 1,
    format: (v) => `${v} px`,
  },
];

interface Props {
  modelId: string;
  enabledForApp: boolean;
  preview: boolean;
  onPreview(on: boolean): void;
  settings: RainSettings;
  onSettings(settings: RainSettings): void;
  /** 0..1: the app's signal, simulated. */
  signal: number;
  onSignal(signal: number): void;
}

export function RainPanel({ modelId, enabledForApp, preview, onPreview, settings, onSettings, signal, onSignal }: Props) {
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

  function change(next: RainSettings) {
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
          ? `Голо-дождь доступен приложению — оно включает его по своему сигналу.${data.catalogChanged ? '' : ' В каталоге появится после публикации модели.'}`
          : 'Голо-дождь выключен для приложения.',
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
        <strong>Голо-дождь</strong>
        <p className="muted small">
          Воду не рисуем — голограмма «попадает под дождь»: капли проходят сквозь модель сверху вниз со
          светящимся хвостом, бьют брызгами по голове и плечам и стекают по телу. В приложении включается по
          его сигналу.
        </p>
      </div>

      <div className="effect-switches">
        <label className="switch">
          <input type="checkbox" checked={preview} onChange={(e) => onPreview(e.target.checked)} />
          <span>Показывать в просмотре</span>
        </label>
        <label className="switch" title="Эффект и его настройки уходят в каталог; включает его приложение">
          <input type="checkbox" checked={enabledForApp} disabled={toggling} onChange={() => void toggleForApp()} />
          <span>Доступен приложению</span>
        </label>
      </div>

      <div className="effect-settings">
        <div className="effect-settings-head">
          <span className="small">Настройки</span>
          <span className="muted small">
            {saving === 'pending' ? 'сохраняю…' : saving === 'saved' ? 'сохранено в модели' : ''}
          </span>
          <button type="button" className="ghost small" onClick={() => change({ ...DEFAULT_RAIN_SETTINGS })}>
            по умолчанию
          </button>
        </div>
        {RAIN_SLIDERS.map((slider) => {
          const [low, high] = RAIN_LIMITS[slider.key];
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
              <span className="muted small">{slider.hint}</span>
            </label>
          );
        })}
        <label className="effect-slider">
          <span className="effect-slider-label">
            Сигнал приложения
            <span className="mono">{Math.round(signal * 100)}%</span>
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={signal}
            onChange={(e) => {
              onSignal(Number(e.target.value));
              if (!preview) onPreview(true);
            }}
          />
          <span className="muted small">
            Только для просмотра: так приложение усиливает или ослабляет дождь — например, по погоде.
          </span>
        </label>
      </div>
    </div>
  );
}
