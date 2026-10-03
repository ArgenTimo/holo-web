/**
 * The holo wireframe on one model (decision 0033): the polygon mesh outlined
 * in the palette, and now and then a band of light passing over it — it
 * lights the edges up, it does not glitch. In the app it is on whenever the
 * model is shown, if the model has it.
 */

import { DEFAULT_WIREFRAME_SETTINGS, WIREFRAME_LIMITS, type WireframeSettings } from '@holo/shared';

import { useToast } from '../lib/toast';
import { useEffectSaver } from './useEffectSaver';

const percent = (v: number) => `${Math.round(v * 100)}%`;

const SLIDERS: { key: keyof typeof WIREFRAME_LIMITS; label: string; hint: string; step: number; format(v: number): string }[] = [
  { key: 'opacity', label: 'Видимость сетки', hint: '0 — сетка видна только в полосе. Шкала плавная: внизу — едва заметная.', step: 0.01, format: percent },
  { key: 'color_mix', label: 'Цвет', hint: 'От основного цвета палитры к второму.', step: 0.05, format: (v) => (v === 0 ? 'основной' : v === 1 ? 'второй' : percent(v)) },
  { key: 'sweep_every_s', label: 'Полоса: как часто', hint: 'Примерно раз в столько секунд; 0 — никогда.', step: 0.5, format: (v) => (v === 0 ? 'никогда' : `~${v.toFixed(1)} с`) },
  { key: 'sweep_height_m', label: 'Полоса: высота', hint: 'Толщина светлой полосы.', step: 0.01, format: (v) => `${Math.round(v * 100)} см` },
  { key: 'sweep_speed_m_s', label: 'Полоса: скорость', hint: 'Как быстро она проходит модель.', step: 0.1, format: (v) => `${v.toFixed(1)} м/с` },
  { key: 'sweep_glow', label: 'Полоса: яркость', hint: 'Насколько подсвечиваются рёбра в полосе.', step: 0.05, format: percent },
];

interface Props {
  modelId: string;
  enabledForApp: boolean;
  preview: boolean;
  onPreview(on: boolean): void;
  settings: WireframeSettings;
  onSettings(settings: WireframeSettings): void;
}

export function WireframePanel({ modelId, enabledForApp, preview, onPreview, settings, onSettings }: Props) {
  const toast = useToast();
  const saver = useEffectSaver(modelId, 'holo_wireframe');

  function change(next: WireframeSettings) {
    onSettings(next);
    if (!preview) onPreview(true);
    saver.save(next);
  }

  async function toggleForApp() {
    const next = !enabledForApp;
    const changed = await saver.toggle(next);
    if (changed === null) return;
    toast.success(
      next
        ? `Голо-сетка включена: в приложении модель будет с ней всегда.${changed ? '' : ' В каталоге появится после публикации модели.'}`
        : 'Голо-сетка выключена для приложения.',
    );
  }

  return (
    <div className="effect-panel">
      <div className="effect-panel-head">
        <strong>Голо-сетка</strong>
        <p className="muted small">
          Полигональная сетка модели, выделенная цветом палитры, и время от времени проходящая по ней полоса света —
          подсвечивает рёбра, не глитчит. На местах багов сетка распадается вместе с глитчем.
        </p>
      </div>

      <div className="effect-switches">
        <label className="switch">
          <input type="checkbox" checked={preview} onChange={(e) => onPreview(e.target.checked)} />
          <span>Показывать в просмотре</span>
        </label>
        <label className="switch">
          <input type="checkbox" checked={enabledForApp} disabled={saver.toggling} onChange={() => void toggleForApp()} />
          <span>Включено для приложения</span>
        </label>
      </div>

      <div className="effect-settings">
        <div className="effect-settings-head">
          <span className="small">Настройки</span>
          <span className="muted small">{saver.status}</span>
          <button type="button" className="ghost small" onClick={() => change({ ...DEFAULT_WIREFRAME_SETTINGS })}>
            по умолчанию
          </button>
        </div>
        <div className="effect-group">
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
          {SLIDERS.map((slider) => {
            const [low, high] = WIREFRAME_LIMITS[slider.key];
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
      </div>
    </div>
  );
}
