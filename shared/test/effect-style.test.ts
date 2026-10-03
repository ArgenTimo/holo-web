import { describe, expect, it } from 'vitest';

import { APP_EFFECT_SETTINGS, DEFAULT_STYLE_SETTINGS, styleSettings, sweepAt, wireframeSettings } from '../src/effects';

describe('styleSettings', () => {
  it('completes, clamps and keeps only real colours', () => {
    expect(styleSettings({ color: '#ABCDEF', color2: 'red', glow: 7, pixel_px: 0 })).toEqual({
      ...DEFAULT_STYLE_SETTINGS,
      color: '#abcdef',
      glow: 1,
      pixel_px: 1,
    });
  });
});

describe('wireframeSettings', () => {
  it('completes, clamps, keeps a known direction', () => {
    const w = wireframeSettings({ opacity: -1, sweep_direction: 'up', sweep_height_m: 9 });
    expect(w).toMatchObject({ opacity: 0, sweep_direction: 'up', sweep_height_m: 0.6, color_mix: 0 });
  });

  it('sweeps with the same arithmetic as the shimmer band', () => {
    const w = wireframeSettings({ sweep_every_s: 4, sweep_speed_m_s: 1, sweep_height_m: 0.1 });
    const seen = Array.from({ length: 400 }, (_, i) => sweepAt(i * 0.05, w, 1.8, 0)).filter((y) => y !== null);
    expect(seen.length).toBeGreaterThan(0);
    expect(Math.max(...(seen as number[]))).toBeLessThanOrEqual(1.9 + 1e-9);
  });
});

describe('APP_EFFECT_SETTINGS', () => {
  it('accepts a valid request and refuses anything off', () => {
    const style = APP_EFFECT_SETTINGS['holo_style']!;
    expect(style.validate({ color: '#112233', tint: 0.5 })).toEqual({ color: '#112233', tint: 0.5 });
    expect(style.validate({ color: 'blue' })).toBeNull();
    expect(style.validate({ tint: 2 })).toBeNull();
    expect(style.validate({ unknown: 1 })).toBeNull();
    const wire = APP_EFFECT_SETTINGS['holo_wireframe']!;
    expect(wire.validate({ sweep_direction: 'up', sweep_glow: 0.4 })).toEqual({ sweep_direction: 'up', sweep_glow: 0.4 });
    expect(wire.validate({ sweep_direction: 'left' })).toBeNull();
  });
});
