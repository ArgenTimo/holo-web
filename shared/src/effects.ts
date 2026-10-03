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

/**
 * `deformation` — where an animation breaks the model (the service finds the
 * places); `signal` — when the app says so (rain: the app's weather);
 * `always` — whenever the model is shown (the shimmer: it *is* a hologram).
 */
export type EffectTrigger = 'deformation' | 'signal' | 'always';

export interface EffectDefinition {
  /** Stable key; the app maps its renderer to it and ignores unknown ones. */
  id: string;
  name: string;
  trigger: EffectTrigger;
  /**
   * Who does the heavy part (decision 0031): `service` — the service computes
   * it and serves the result (the glitch's tracks and contact points); the
   * app only draws. `app` — a shader the app runs on its own, from settings.
   */
  computed_by: 'service' | 'app';
  /**
   * May the app's user change its look? `false`: the operator's settings on
   * the model are final (the glitch hides bugs the service found — its
   * thresholds are not a matter of taste). `true`: the settings are defaults
   * the user may restyle.
   */
  customizable: boolean;
  /** How it looks. The app may ignore any it cannot honour. */
  params: Record<string, number | string>;
}

/** The effects the service knows. Code, not data: each needs a renderer. */
export const EFFECTS: readonly EffectDefinition[] = [
  {
    id: 'holo_glitch',
    name: 'Голо-глитч',
    trigger: 'deformation',
    computed_by: 'service',
    customizable: false,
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
  {
    id: 'holo_rain',
    name: 'Голо-дождь',
    trigger: 'signal',
    computed_by: 'app',
    customizable: true,
    params: {
      /** The two hologram colours of the rain. */
      color: '#63e6ff',
      color2: '#ff4fd8',
      /** Width of a falling drop's column, metres. */
      column_m: 0.004,
      /** A splash pixel's clock, per second, and how long its flash lasts. */
      rate_hz: 5,
      drop_life_s: 0.18,
      /** A surface facing up at least this much (normal·up) splashes, fully at 0.75. */
      up_from: 0.15,
      /** Water runs down this slowly, metres a second, in tails this long. */
      trickle_speed_m_s: 0.07,
      trickle_m: 0.035,
    },
  },
  {
    id: 'holo_shimmer',
    name: 'Голо-мерцание',
    trigger: 'always',
    computed_by: 'app',
    customizable: true,
    params: {
      color: '#63e6ff',
      color2: '#ff4fd8',
      /** Scanlines per metre of height, and how fast they climb, metres a second. */
      scanlines_per_m: 140,
      scan_speed_m_s: 0.05,
      /**
       * A glitter pixel's clock, per second, and how long its flash lasts —
       * the rain's splashes' (the owner, 2026-10-03: they look better).
       */
      glitter_rate_hz: 5,
      glitter_life_s: 0.18,
    },
  },
  {
    // One look for every holo effect (decision 0033): the palette, the
    // scanlines, the glow, the pixel. The glitch over bugs, the contact, the
    // shimmer, the rain and the wireframe all take it from here, so a bug
    // covered by the glitch looks like the rest of the hologram, failing.
    id: 'holo_style',
    name: 'Голо-стиль',
    trigger: 'always',
    computed_by: 'app',
    customizable: true,
    params: {},
  },
  {
    // The polygon mesh, outlined in the palette, with a band of light passing
    // over it now and then (decision 0033).
    id: 'holo_wireframe',
    name: 'Голо-сетка',
    trigger: 'always',
    computed_by: 'app',
    customizable: true,
    params: {
      /** The edges brighten this much inside the band, at most. */
      line_px: 1,
    },
  },
];

export function effectById(id: string): EffectDefinition | undefined {
  return EFFECTS.find((effect) => effect.id === id);
}

export const HOLO_GLITCH = 'holo_glitch';
export const HOLO_RAIN = 'holo_rain';
export const HOLO_SHIMMER = 'holo_shimmer';
export const HOLO_STYLE = 'holo_style';
export const HOLO_WIREFRAME = 'holo_wireframe';

/**
 * The rain on one model (decision 0029). The app turns it on by its own
 * signal and may scale it: everything below uses `intensity × signal`.
 */
export interface RainSettings {
  /** 0..1: from a couple of drops (0) to a downpour (1) — not linear, see `rainLevels`. */
  intensity: number;
  /** How fast a drop falls through the model, metres a second. */
  speed_m_s: number;
  /** A falling drop's tail, metres. */
  streak_m: number;
  /** 0..1: how much water runs down the surface after it lands. */
  trickle: number;
  /** Side of a splash pixel, screen points. */
  drop_px: number;
}

export const DEFAULT_RAIN_SETTINGS: RainSettings = {
  intensity: 0.35,
  speed_m_s: 3,
  streak_m: 0.12,
  trickle: 0.5,
  drop_px: 1,
};

export const RAIN_LIMITS: Record<keyof RainSettings, [number, number]> = {
  intensity: [0, 1],
  speed_m_s: [0.5, 8],
  streak_m: [0.02, 0.4],
  trickle: [0, 1],
  drop_px: [1, 4],
};

/**
 * What the rain shader is fed, from the settings and the app's signal —
 * the one place the knobs become numbers (decision 0029, MOBILE-INTEGRATION §10).
 * Falling drops live in 4 mm vertical columns over the model: `falling` is
 * the share of columns with a drop in them — 0.0006 (a couple of drops on a
 * person) at intensity 0, 0.14 (a downpour) at 1, on a square curve.
 */
export function rainLevels(settings: RainSettings, signal = 1) {
  const k = Math.min(1, Math.max(0, settings.intensity * signal));
  const on = signal > 0;
  return {
    on,
    /** Share of 4 mm columns with falling drops, two layers. */
    falling: on ? 0.0006 + 0.14 * k * k : 0,
    /** Metres between one drop and the next in a column: sparse → dense. */
    gap_m: 1.5 - 1.2 * k,
    /** Share of 3 mm columns with water running down the surface. */
    trickling: on ? settings.trickle * (0.002 + 0.03 * k) : 0,
    /** Share of pixels on up-facing surfaces splashing per slot. */
    splashing: on ? 0.005 + 0.06 * k : 0,
    speed: settings.speed_m_s,
    tail: settings.streak_m,
    drop_px: settings.drop_px,
  };
}

/**
 * The shimmer on one model (decision 0030): that it is a hologram, quietly;
 * glitter; now and then a glitch band sweeping top to bottom.
 */
export interface ShimmerSettings {
  /** 0..1: the quiet hologram — scanlines, tint, flicker. */
  hologram: number;
  /** 0..1: the glow along the silhouette. */
  rim: number;
  /** 0..1: how much the brightness flickers. */
  flicker: number;
  /** 0..1: glitter — micro pixels sparkling. */
  glitter: number;
  /** Side of a glitter pixel, screen points. */
  glitter_px: number;
  /** A band sweeps top to bottom about this often, seconds; 0 — never. */
  sweep_every_s: number;
  /** The band's height, metres. */
  sweep_height_m: number;
  /** How fast it sweeps down, metres a second. */
  sweep_speed_m_s: number;
  /** 0..1: how hard the band glitches. */
  sweep_strength: number;
  /** `down` — top to bottom; `up` — bottom to top. */
  sweep_direction: SweepDirection;
  /** 0.1..1: how opaque the model is — 1 solid, lower see-through. */
  opacity: number;
}

export type SweepDirection = 'down' | 'up';

export const DEFAULT_SHIMMER_SETTINGS: ShimmerSettings = {
  hologram: 0.3,
  rim: 0.4,
  flicker: 0.25,
  glitter: 0.3,
  glitter_px: 1,
  sweep_every_s: 7,
  sweep_height_m: 0.08,
  sweep_speed_m_s: 1.2,
  sweep_strength: 0.7,
  sweep_direction: 'down',
  opacity: 1,
};

export const SHIMMER_LIMITS: Record<Exclude<keyof ShimmerSettings, 'sweep_direction'>, [number, number]> = {
  hologram: [0, 1],
  rim: [0, 1],
  flicker: [0, 1],
  glitter: [0, 1],
  glitter_px: [1, 3],
  sweep_every_s: [0, 30],
  sweep_height_m: [0.01, 0.4],
  sweep_speed_m_s: [0.2, 5],
  sweep_strength: [0, 1],
  opacity: [0.1, 1],
};

/** Stored, possibly partial → complete and in range. */
export function shimmerSettings(stored: Partial<ShimmerSettings> | undefined): ShimmerSettings {
  const out: ShimmerSettings = { ...DEFAULT_SHIMMER_SETTINGS };
  for (const [key, [low, high]] of Object.entries(SHIMMER_LIMITS) as [keyof typeof SHIMMER_LIMITS, [number, number]][]) {
    const value = stored?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.min(high, Math.max(low, value));
  }
  if (stored?.sweep_direction === 'up' || stored?.sweep_direction === 'down') out.sweep_direction = stored.sweep_direction;
  return out;
}

/**
 * Share of pixels that may sparkle per slot, from `glitter` 0..1: a cubic
 * curve, so the low end is single pixels on the whole model and the top a
 * dense shimmer (decision 0030).
 */
export function glitterDensity(glitter: number): number {
  const g = Math.min(1, Math.max(0, glitter));
  return g === 0 ? 0 : 0.00002 + 0.035 * g * g * g;
}

/**
 * Where the sweep band is at `time` (decision 0030): its centre's height,
 * or `null` between sweeps. A sweep always crosses the whole model, from
 * beyond one end to beyond the other: the period is at least the crossing
 * time, and the start is jittered (by the shader's hash of the cycle) only
 * within what is left of it. The app computes exactly this.
 */
/** What a sweeping band needs: the shimmer's glitch band, the wireframe's light. */
export type SweepSettings = Pick<ShimmerSettings, 'sweep_every_s' | 'sweep_height_m' | 'sweep_speed_m_s' | 'sweep_direction'>;

export function sweepAt(time: number, settings: SweepSettings, top: number, bottom: number): number | null {
  const every = settings.sweep_every_s;
  if (every <= 0) return null;
  const h = settings.sweep_height_m;
  const path = top - bottom + 2 * h;
  const crossing = path / settings.sweep_speed_m_s;
  const period = Math.max(every, crossing * 1.05);
  const cycle = Math.floor(time / period);
  const start = cycle * period + sweepHash(cycle) * (period - crossing) * 0.9;
  const travelled = (time - start) * settings.sweep_speed_m_s;
  if (travelled < 0 || travelled > path) return null;
  return settings.sweep_direction === 'up' ? bottom - h + travelled : top + h - travelled;
}

/** The shader's hash, `fract(sin(dot((c, 0), (127.1, 311.7))) × 43758.5453)`, for the sweep's timing. */
export function sweepHash(cycle: number): number {
  const v = Math.sin(cycle * 127.1) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * The hologram's look, one for all its effects (decision 0033). The shimmer
 * says how much of it shows all the time; a bug glitch shows all of it, and
 * breaks it up.
 */
export interface StyleSettings {
  /** The palette, sRGB `#rrggbb`: the hologram's two colours. */
  color: string;
  color2: string;
  /** 0..1: how far the surface takes the palette (its shading stays). */
  tint: number;
  /** Scanlines per metre of height. */
  scanlines_per_m: number;
  /** 0..1: how dark the gaps between scanlines are. */
  scanline_strength: number;
  /** 0..1: the glow — along the silhouette, of the holo pixels, of the band. */
  glow: number;
  /** Side of a hologram pixel — glitter, glitch, splash — screen points. */
  pixel_px: number;
}

export const DEFAULT_STYLE_SETTINGS: StyleSettings = {
  color: '#63e6ff',
  color2: '#ff4fd8',
  tint: 0.6,
  scanlines_per_m: 160,
  scanline_strength: 0.5,
  glow: 0.6,
  pixel_px: 2,
};

export const STYLE_LIMITS: Record<Exclude<keyof StyleSettings, 'color' | 'color2'>, [number, number]> = {
  tint: [0, 1],
  scanlines_per_m: [40, 400],
  scanline_strength: [0, 1],
  glow: [0, 1],
  pixel_px: [1, 4],
};

const HEX = /^#[0-9a-f]{6}$/i;

export function styleSettings(stored: Partial<StyleSettings> | undefined): StyleSettings {
  const out: StyleSettings = { ...DEFAULT_STYLE_SETTINGS, ...clampNumbers(stored, STYLE_LIMITS) };
  if (typeof stored?.color === 'string' && HEX.test(stored.color)) out.color = stored.color.toLowerCase();
  if (typeof stored?.color2 === 'string' && HEX.test(stored.color2)) out.color2 = stored.color2.toLowerCase();
  return out;
}

/** The wireframe on one model (decision 0033). */
export interface WireframeSettings {
  /**
   * 0..1: how visible the edges are; 0 — only inside the band. On a curve:
   * the edges' alpha is `wireAlpha(opacity)`, at most 0.15 — a dense mesh
   * is a fill above that, and the low end is where the fine choices are.
   */
  opacity: number;
  /** 0..1: the edges' colour, from the palette's first (0) to its second (1). */
  color_mix: number;
  /** A band of light passes about this often, seconds; 0 — never. */
  sweep_every_s: number;
  /** The band's height, metres. */
  sweep_height_m: number;
  /** How fast it passes, metres a second. */
  sweep_speed_m_s: number;
  /** 0..1: how much the edges brighten in it. It lights, it does not glitch. */
  sweep_glow: number;
  sweep_direction: SweepDirection;
}

export const DEFAULT_WIREFRAME_SETTINGS: WireframeSettings = {
  opacity: 0.5,
  color_mix: 0,
  sweep_every_s: 5,
  sweep_height_m: 0.15,
  sweep_speed_m_s: 0.8,
  sweep_glow: 0.8,
  sweep_direction: 'down',
};

export const WIREFRAME_LIMITS: Record<Exclude<keyof WireframeSettings, 'sweep_direction'>, [number, number]> = {
  opacity: [0, 1],
  color_mix: [0, 1],
  sweep_every_s: [0, 30],
  sweep_height_m: [0.02, 0.6],
  sweep_speed_m_s: [0.2, 5],
  sweep_glow: [0, 1],
};

/** The most the edges' alpha reaches, at `opacity` 1 (the owner, 2026-10-03). */
export const WIRE_MAX_ALPHA = 0.15;

/** The edges' alpha from the setting: a square curve, fine at the faint end. */
export function wireAlpha(opacity: number): number {
  const o = Math.min(1, Math.max(0, opacity));
  return WIRE_MAX_ALPHA * o * o;
}

export function wireframeSettings(stored: Partial<WireframeSettings> | undefined): WireframeSettings {
  const out: WireframeSettings = { ...DEFAULT_WIREFRAME_SETTINGS, ...clampNumbers(stored, WIREFRAME_LIMITS) };
  if (stored?.sweep_direction === 'up' || stored?.sweep_direction === 'down') out.sweep_direction = stored.sweep_direction;
  return out;
}

function clampNumbers<K extends string>(stored: object | undefined, limits: Record<K, [number, number]>): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  for (const [key, [low, high]] of Object.entries(limits) as [K, [number, number]][]) {
    const value = (stored as Record<string, unknown> | undefined)?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.min(high, Math.max(low, value));
  }
  return out;
}

/**
 * The effects the app computes from settings alone (decision 0031), each
 * with how a stored value is completed and how a request is checked: one
 * table for the callable and the catalog, instead of a branch per effect.
 */
export const APP_EFFECT_SETTINGS: Record<
  string,
  { normalize(stored: unknown): object; validate(raw: unknown): Record<string, number | string> | null }
> = {
  holo_rain: { normalize: (s) => rainSettings(s as never), validate: (r) => checkSettings(r, RAIN_LIMITS, {}) },
  holo_shimmer: {
    normalize: (s) => shimmerSettings(s as never),
    validate: (r) => checkSettings(r, SHIMMER_LIMITS, { sweep_direction: (v) => v === 'up' || v === 'down' }),
  },
  holo_style: {
    normalize: (s) => styleSettings(s as never),
    validate: (r) => checkSettings(r, STYLE_LIMITS, { color: (v) => typeof v === 'string' && HEX.test(v), color2: (v) => typeof v === 'string' && HEX.test(v) }),
  },
  holo_wireframe: {
    normalize: (s) => wireframeSettings(s as never),
    validate: (r) => checkSettings(r, WIREFRAME_LIMITS, { sweep_direction: (v) => v === 'up' || v === 'down' }),
  },
};

/** A settings request: numbers in their limits, the rest by its own check; `null` when anything is off. */
function checkSettings(
  raw: unknown,
  limits: Record<string, [number, number]>,
  others: Record<string, (value: unknown) => boolean>,
): Record<string, number | string> | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: Record<string, number | string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const range = limits[key];
    if (range) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < range[0] || value > range[1]) return null;
      out[key] = value;
    } else if (others[key]) {
      if (!others[key](value)) return null;
      out[key] = value as string;
    } else {
      return null;
    }
  }
  return out;
}

/** Stored, possibly partial → complete and in range. */
export function rainSettings(stored: Partial<RainSettings> | undefined): RainSettings {
  const out: RainSettings = { ...DEFAULT_RAIN_SETTINGS };
  for (const [key, [low, high]] of Object.entries(RAIN_LIMITS) as [keyof RainSettings, [number, number]][]) {
    const value = stored?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.min(high, Math.max(low, value));
  }
  return out;
}

/**
 * Bumped whenever the analysis would give different numbers for the same
 * files: the converter recomputes every track made by an older one.
 */
export const DEFORMATION_ALGORITHM = 6;

/**
 * How the glitch behaves on one model — the operator's knobs, sent to the app
 * with the model (`effects[].settings`) and applied by it at play time: one
 * track serves every setting, nothing is recomputed when a knob moves.
 */
export interface GlitchSettings {
  /** 0..1: from which bugs it shows — 0 only the worst, 1 every artefact. */
  sensitivity: number;
  /** 0..1: how hard it glitches once it shows. */
  strength: number;
  /** A bug shorter than this is left alone, seconds (a brush of half a second). */
  min_duration_s: number;
  /** How long it takes to come and to go, seconds. */
  fade_s: number;
  /** The zones' size, × the analysed radius. */
  radius_scale: number;
  /** `pixels` — fine broken pixels; `lines` — torn horizontal bands; `mixed`. */
  style: GlitchStyle;
  /** Glitch where the model touches a real object, live (decision 0028). */
  contact: boolean;
  /** How close to a real object counts as touching, metres. */
  contact_margin_m: number;
}

export type GlitchStyle = 'pixels' | 'lines' | 'mixed';
export const GLITCH_STYLES: readonly GlitchStyle[] = ['pixels', 'lines', 'mixed'];

export const DEFAULT_GLITCH_SETTINGS: GlitchSettings = {
  sensitivity: 0.5,
  strength: 0.5,
  min_duration_s: 0.2,
  fade_s: 0.15,
  radius_scale: 1,
  style: 'pixels',
  contact: true,
  contact_margin_m: 0.01,
};

/** The allowed range of each numeric setting. */
export const GLITCH_LIMITS: Record<Exclude<keyof GlitchSettings, 'style' | 'contact'>, [number, number]> = {
  sensitivity: [0, 1],
  strength: [0, 1],
  min_duration_s: [0, 2],
  fade_s: [0, 1],
  radius_scale: [0.5, 2],
  contact_margin_m: [0, 0.1],
};

/** Stored, possibly partial or from before the settings (`effectIntensity`), → complete. */
export function glitchSettings(
  stored: Partial<GlitchSettings> | undefined,
  legacyIntensity?: number,
): GlitchSettings {
  const out: GlitchSettings = { ...DEFAULT_GLITCH_SETTINGS };
  if (legacyIntensity !== undefined) out.sensitivity = legacyIntensity;
  for (const [key, [low, high]] of Object.entries(GLITCH_LIMITS) as [keyof typeof GLITCH_LIMITS, [number, number]][]) {
    const value = stored?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.min(high, Math.max(low, value));
  }
  if (stored?.style && GLITCH_STYLES.includes(stored.style)) out.style = stored.style;
  if (typeof stored?.contact === 'boolean') out.contact = stored.contact;
  return out;
}

/** The default sensitivity, for code that has no settings at hand. */
export const DEFAULT_EFFECT_INTENSITY = DEFAULT_GLITCH_SETTINGS.sensitivity;

/**
 * What is drawn at one moment, from a volume's score and the model's
 * settings (decision 0027). The score says how badly a place is *bugged*,
 * 0..1 — ordinary movement scores 0, the analysis counts only artefacts.
 * Sensitivity says from which bugs it shows (at 0 only above 0.6, at 0.5
 * from 0.3, at 1 all); strength how hard. The app computes exactly this.
 */
export function shownIntensity(score: number, sensitivity: number, strength = 0.5): number {
  const level = Math.min(1, Math.max(0, sensitivity));
  const threshold = 0.6 * (1 - level);
  if (score <= threshold) return 0;
  const gain = 0.4 + 1.2 * Math.min(1, Math.max(0, strength)) + 0.4 * (level - 0.5);
  return Math.min(1, ((score - threshold) / (1 - threshold)) * gain);
}

/**
 * A volume's glitch over the whole clip, one value per frame, with every
 * setting applied — what the app plays (decision 0027):
 *
 * 1. `shownIntensity` per frame;
 * 2. runs shorter than `min_duration_s` are dropped — a brush, not a bug;
 * 3. each remaining run fades in and out over `fade_s`.
 *
 * Looping clips wrap: a run across the loop point is one run.
 */
export function glitchTimeline(volume: EffectVolume, fps: number, settings: GlitchSettings, loop: boolean): number[] {
  const n = volume.intensity.length;
  const shown = volume.intensity.map((score) => shownIntensity(score, settings.sensitivity, settings.strength));
  if (n === 0) return shown;

  // Runs of frames that show, found on the (possibly wrapped) timeline.
  const minFrames = Math.max(1, Math.ceil(settings.min_duration_s * fps));
  const on = shown.map((value) => value > 0);
  const keep = new Array<boolean>(n).fill(false);
  if (on.every(Boolean)) keep.fill(true);
  else {
    // Start from a frame that is off, so a wrapped run is walked whole.
    const start = loop ? on.indexOf(false) : 0;
    let run: number[] = [];
    const flush = () => {
      if (run.length >= minFrames) for (const f of run) keep[f] = true;
      run = [];
    };
    for (let k = 0; k < n; k += 1) {
      const f = (start + k) % n;
      if (on[f]) run.push(f);
      else flush();
    }
    flush();
  }
  const kept = shown.map((value, f) => (keep[f] ? value : 0));

  // Fade: every frame near a glitch takes some of it, less the further off.
  const fade = Math.round(settings.fade_s * fps);
  if (fade === 0) return kept;
  return kept.map((_, f) => {
    let best = 0;
    for (let d = -fade; d <= fade; d += 1) {
      let g = f + d;
      if (loop) g = ((g % n) + n) % n;
      else if (g < 0 || g >= n) continue;
      best = Math.max(best, (kept[g] as number) * (1 - Math.abs(d) / (fade + 1)));
    }
    return best;
  });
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

/** `contactPoints/{modelId}` — the model's contact points (decision 0028). */
export interface ContactPointsDoc {
  id: string;
  modelId: string;
  /** The canonical GLB they were taken from. */
  modelHash: string;
  /** Bumped when the sampling changes. */
  algorithm: number;
  /** The set as served, JSON; `null` when it failed. */
  points: string | null;
  contentHash: string | null;
  sizeBytes: number;
  pointCount: number;
  error: string | null;
  computedAt: unknown;
}

export const CONTACT_POINTS_ALGORITHM = 1;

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
