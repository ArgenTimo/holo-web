/**
 * Effects: what the app draws over a model, and when (decision 0027).
 *
 * An effect has a *trigger* — what makes it appear — and *params* for how it
 * looks. The first is the holo glitch, triggered by deformation: where an
 * animation stretches, collapses or creases the mesh (linear blend skinning
 * at a bent knee, a twisted wrist), the app shows a translucent, broken,
 * flickering hologram instead of the broken geometry.
 *
 * The app is not asked to find the deformation itself. The service analyses
 * every model × animation pair (deformation.ts) and ships an *effect track*:
 * spheres pinned to bones, each with an intensity per frame. Drawing a
 * glitch inside a sphere that moves with a bone is something any engine can
 * do; finding a collapsing triangle on a phone's GPU is not.
 */

export type EffectTrigger = 'deformation';

export interface EffectDefinition {
  /** Stable key; the app maps its renderer to it and ignores unknown ones. */
  id: string;
  name: string;
  trigger: EffectTrigger;
  /** How it looks. The app may ignore any it cannot honour. */
  params: Record<string, number | string>;
}

/** The effects the service knows. Code, not data: each needs a renderer. */
export const EFFECTS: readonly EffectDefinition[] = [
  {
    id: 'holo_glitch',
    name: 'Голо-глитч',
    trigger: 'deformation',
    params: {
      /** The hologram's colours, sRGB: a share of the glitched pixels take them. */
      color: '#63e6ff',
      color2: '#ff4fd8',
      /** Opacity of the surface at full intensity (1 — the model as is). */
      opacity: 0.35,
      /** Side of a glitched pixel, in screen points; tears are 4× that. */
      block_px: 2,
      /** Share of blocks dropped out at full intensity. */
      dropout: 0.35,
      /** How far slices of the surface jump sideways, metres. */
      jitter_m: 0.012,
      /** How often the noise changes, per second. */
      flicker_hz: 14,
      /** Scanlines per metre of height. */
      scanlines_per_m: 180,
      /** The soft edge of a sphere, as a share of its radius. */
      falloff: 0.35,
    },
  },
];

export function effectById(id: string): EffectDefinition | undefined {
  return EFFECTS.find((effect) => effect.id === id);
}

export const HOLO_GLITCH = 'holo_glitch';

/**
 * Bumped whenever the analysis would give different numbers for the same
 * files: the converter recomputes every track made by an older one.
 */
export const DEFORMATION_ALGORITHM = 5;

/** The model's intensity when the operator has not set one: 0..1. */
export const DEFAULT_EFFECT_INTENSITY = 0.5;

/**
 * What is drawn, from a volume's score at a moment and the model's
 * intensity (decision 0027). The score says how badly a place is *bugged*,
 * 0..1 — ordinary movement scores 0, the analysis counts only artefacts;
 * intensity says from which bugs the glitch shows, and how hard: at 0 only
 * the worst (above 0.6), faintly; at 0.5 from 0.3; at 1 every artefact, at
 * full strength. The app computes exactly this.
 */
export function shownIntensity(score: number, intensity: number): number {
  const level = Math.min(1, Math.max(0, intensity));
  const threshold = 0.6 * (1 - level);
  if (score <= threshold) return 0;
  return Math.min(1, ((score - threshold) / (1 - threshold)) * (0.6 + 0.8 * level));
}

/** Why a volume glitches — for the operator; the app need not care. */
export type DeformationReason = 'collapse' | 'stretch' | 'crease' | 'intersect';

/**
 * A sphere pinned to a bone. Its centre is in the bone's space at bind:
 * it moves exactly as a vertex bound 100% to that bone would —
 * `world = boneWorldMatrix(t) × center`.
 */
export interface EffectVolume {
  /** The bone's node name, as in the model file. */
  bone: string;
  center: [number, number, number];
  /** Metres. */
  radius: number;
  /**
   * How broken the place is, 0..1 per frame, `fps` frames a second from
   * time 0; linear in between. Drawn as `shownIntensity(score, model's intensity)`.
   */
  intensity: number[];
  peak: number;
  reason: DeformationReason;
}

export interface EffectClipTrack {
  /** The clip's name in the animation file. */
  clip: string;
  duration_s: number;
  fps: number;
  volumes: EffectVolume[];
}

/** One model × one animation (05 §5.2, decision 0027). */
export interface EffectTrack {
  format: 'holo-effect-track';
  version: 1;
  effect: string;
  algorithm: number;
  model_id: string;
  animation_id: string;
  clips: EffectClipTrack[];
}

/** `effectTracks/{modelId}__{animationId}` — what the converter found. */
export interface EffectTrackDoc {
  id: string;
  modelId: string;
  animationId: string;
  effect: string;
  algorithm: number;
  /** The canonical GLBs the track was computed from. */
  modelHash: string;
  animationHash: string;
  /** The track as served, JSON; `null` when the analysis failed. */
  track: string | null;
  contentHash: string | null;
  sizeBytes: number;
  volumeCount: number;
  peak: number;
  error: string | null;
  computedAt: unknown;
}

export function effectTrackId(modelId: string, animationId: string): string {
  return `${modelId}__${animationId}`;
}

/** Intensity of a volume at `time` seconds, looping or held at the end. */
export function intensityAt(volume: EffectVolume, fps: number, time: number, loop: boolean, duration: number): number {
  const frames = volume.intensity;
  if (frames.length === 0) return 0;
  let t = time;
  if (duration > 0) t = loop ? ((t % duration) + duration) % duration : Math.min(Math.max(t, 0), duration);
  const position = t * fps;
  const index = Math.floor(position);
  const a = frames[Math.min(index, frames.length - 1)] as number;
  const b = frames[Math.min(index + 1, frames.length - 1)] as number;
  return a + (b - a) * (position - index);
}
