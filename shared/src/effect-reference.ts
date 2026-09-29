/**
 * Worked examples of the glitch's arithmetic, for the app's developer to
 * check an implementation against (`GET /effects/holo_glitch/reference`,
 * decision 0028): inputs, and what the service's own code gives for them.
 * Generated from the same functions the viewer runs — never typed by hand.
 */

import { contactShown, contactSpheres } from './contact';
import {
  DEFAULT_GLITCH_SETTINGS,
  glitchTimeline,
  shownIntensity,
  type EffectVolume,
  type GlitchSettings,
} from './effects';

const round = (value: number) => Math.round(value * 10000) / 10000;

export function glitchReference() {
  const scores = [0, 0.2, 0.4, 0.6, 0.8, 1];
  const levels = [0, 0.5, 1];
  const shown = scores.flatMap((score) =>
    levels.flatMap((sensitivity) =>
      levels.map((strength) => ({
        score,
        sensitivity,
        strength,
        expected: round(shownIntensity(score, sensitivity, strength)),
      })),
    ),
  );

  const volume = (intensity: number[]): EffectVolume => ({
    bone: 'b',
    center: [0, 0, 0],
    radius: 0.05,
    intensity,
    peak: Math.max(...intensity),
    reason: 'collapse',
  });
  const timelineCases: { name: string; fps: number; loop: boolean; settings: Partial<GlitchSettings>; intensity: number[] }[] = [
    { name: 'a short bug is dropped', fps: 10, loop: false, settings: { min_duration_s: 0.5, fade_s: 0 }, intensity: [0, 1, 1, 0, 0, 0, 0, 0, 0, 0] },
    { name: 'a long bug stays', fps: 10, loop: false, settings: { min_duration_s: 0.5, fade_s: 0 }, intensity: [0, 1, 1, 1, 1, 1, 1, 0, 0, 0] },
    { name: 'a bug across the loop point is one', fps: 10, loop: true, settings: { min_duration_s: 0.5, fade_s: 0 }, intensity: [1, 1, 1, 0, 0, 0, 0, 0, 1, 1] },
    { name: 'fade in and out', fps: 10, loop: false, settings: { min_duration_s: 0, fade_s: 0.2 }, intensity: [0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0] },
    { name: 'sensitivity and strength', fps: 10, loop: false, settings: { sensitivity: 1, strength: 1, min_duration_s: 0, fade_s: 0 }, intensity: [0, 0.2, 0.5, 0.8, 0.5, 0.2, 0] },
  ];
  const timelines = timelineCases.map((c) => {
    const settings = { ...DEFAULT_GLITCH_SETTINGS, ...c.settings };
    return { ...c, settings, expected: glitchTimeline(volume(c.intensity), c.fps, settings, c.loop).map(round) };
  });

  // Contact: points on a ring (radius 7 cm, 16 around, at 0.5 m up) and a
  // 10 cm ball pushed into it from +X — as a leg meeting a real object.
  const ring: number[] = [];
  for (let s = 0; s < 16; s += 1) {
    const angle = (s / 16) * Math.PI * 2;
    ring.push(round(Math.cos(angle) * 0.07), 0.5, round(Math.sin(angle) * 0.07));
  }
  const balls = [
    { center: [0.14, 0.5, 0] as [number, number, number], radius: 0.1, margin: 0.01 },
    { center: [0.3, 0.5, 0] as [number, number, number], radius: 0.1, margin: 0.01 },
    { center: [0.185, 0.5, 0] as [number, number, number], radius: 0.1, margin: 0.03 },
  ];
  const contacts = balls.map((ball) => ({
    points: ring,
    ball,
    expected: contactSpheres(
      ring,
      (x, y, z) => Math.hypot(x - ball.center[0], y - ball.center[1], z - ball.center[2]) - ball.radius,
      { margin: ball.margin },
    ),
  }));

  return {
    effect: 'holo_glitch',
    version: 1,
    about:
      'Inputs and the outputs the service computes for them. shown: shownIntensity(score, sensitivity, strength). ' +
      'timelines: glitchTimeline(volume, fps, settings, loop). contacts: contactSpheres(points, ball signed distance, margin). ' +
      'contact_shown: contactShown(intensity, strength). Match these to 4 decimals.',
    shown,
    timelines,
    contacts,
    contact_shown: [0, 0.3, 0.7, 1].flatMap((intensity) =>
      levels.map((strength) => ({ intensity, strength, expected: round(contactShown(intensity, strength)) })),
    ),
  };
}
