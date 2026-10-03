/**
 * The hologram's look on one model (decision 0033): one place for the
 * palette, the scanlines, the glow and the pixel of every holo effect — the
 * glitch over bugs, the contact, the shimmer, the rain, the wireframe. It has
 * no switch: it goes to the app with whichever effect is on.
 */

import { DEFAULT_STYLE_SETTINGS, STYLE_LIMITS, type StyleSettings } from '@holo/shared';

import { useEffectSaver } from './useEffectSaver';

const percent = (v: number) => `${Math.round(v * 100)}%`;

/** Pairs that read as one hologram. */
const PAIRS: [string, string][] = [
  ['#63e6ff', '#ff4fd8'],
  ['#3dff7a', '#b7ff3d'],
  ['#ff3df2', '#3de1ff'],
  ['#ffd36b', '#ff8a3d'],
  ['#8be9ff', '#ffffff'],
  ['#b18cff', '#5cf2ff'],
];

const SLIDERS: { key: keyof typeof STYLE_LIMITS; label: string; hint: string; step: number; format(v: number): string }[] = [
  { key: 'tint', label: 'Окраска поверхности', hint: 'Насколько поверхность уходит в палитру; светотень остаётся.', step: 0.05, format: percent },
  { key: 'scanlines_per_m', label: 'Частота сканлиний', hint: 'Сканлиний на метр высоты.', step: 10, format: (v) => `${v}/м` },
  { key: 'scanline_strength', label: 'Глубина сканлиний', hint: 'Насколько темны промежутки между линиями.', step: 0.05, format: percent },
  { key: 'glow', label: 'Свечение', hint: 'Контур, вспышки пикселей, полосы.', step: 0.05, format: percent },
  { key: 'pixel_px', label: 'Пиксель глитча', hint: 'Размер пикселя, которым распадается голограмма в глитче. У глиттера — свой размер, в «Голо-мерцании».', step: 1, format: (v) => `${v} px` },
];

interface Props {
  modelId: string;
  settings: StyleSettings;
  onSettings(settings: StyleSettings): void;
}

export function StylePanel({ modelId, settings, onSettings }: Props) {
  const saver = useEffectSaver(modelId, 'holo_style');

  function change(next: StyleSettings) {
    onSettings(next);
    saver.save(next);
  }

  return (
    <div className="effect-panel">
      <div className="effect-panel-head">
        <strong>Голо-стиль</strong>
        <p className="muted small">
          Один вид на все голо-эффекты модели: глитч на багах и при касании, мерцание, дождь и сетка рисуются этой
          палитрой и этими сканлиниями. В приложение уходит вместе с любым включённым эффектом.
        </p>
      </div>

      <div className="effect-settings">
        <div className="effect-settings-head">
          <span className="small">Палитра</span>
          <span className="muted small">{saver.status}</span>
          <button type="button" className="ghost small" onClick={() => change({ ...DEFAULT_STYLE_SETTINGS })}>
            по умолчанию
          </button>
        </div>
        <div className="style-pairs">
          {PAIRS.map(([a, b]) => (
            <button
              key={a + b}
              type="button"
              className={settings.color === a && settings.color2 === b ? 'style-pair on' : 'style-pair'}
              style={{ background: `linear-gradient(135deg, ${a} 0 50%, ${b} 50% 100%)` }}
              aria-label={`${a} и ${b}`}
              onClick={() => change({ ...settings, color: a, color2: b })}
            />
          ))}
        </div>
        <div className="style-colors">
          {(['color', 'color2'] as const).map((key, i) => (
            <label key={key} className="style-color">
              <span className="small">{i === 0 ? 'Основной' : 'Второй'}</span>
              <input type="color" value={settings[key]} onChange={(e) => change({ ...settings, [key]: e.target.value })} />
            </label>
          ))}
        </div>
        <div className="effect-group">
          {SLIDERS.map((slider) => {
            const [low, high] = STYLE_LIMITS[slider.key];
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
