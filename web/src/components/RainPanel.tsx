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
          Сам дождь не рисуется: сверху по модели — на голове, плечах, всём, что смотрит вверх — вспыхивают и
          гаснут крошечные голо-пиксели. В приложении включается по его сигналу.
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
        <label className="effect-slider">
          <span className="effect-slider-label">
            Интенсивность
            <span className="mono">{Math.round(settings.intensity * 100)}%</span>
          </span>
          <input
            type="range"
            min={RAIN_LIMITS.intensity[0]}
            max={RAIN_LIMITS.intensity[1]}
            step={0.05}
            value={settings.intensity}
            onChange={(e) => change({ ...settings, intensity: Number(e.target.value) })}
          />
          <span className="muted small">Сколько капель при полном дожде. Сохраняется в модели.</span>
        </label>
        <label className="effect-slider">
          <span className="effect-slider-label">
            Размер капли
            <span className="mono">{settings.drop_px} px</span>
          </span>
          <input
            type="range"
            min={RAIN_LIMITS.drop_px[0]}
            max={RAIN_LIMITS.drop_px[1]}
            step={1}
            value={settings.drop_px}
            onChange={(e) => change({ ...settings, drop_px: Number(e.target.value) })}
          />
        </label>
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
