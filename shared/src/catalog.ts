/**
 * The wire contract with the mobile app (05-api.md).
 *
 * This file is the single source of truth for the catalog shape. Everything in
 * it is `snake_case`, because that is what goes over the wire; the rest of the
 * service is `camelCase` and the mapping happens in exactly one place, the
 * catalog builder (05 §5.2).
 *
 * `shared/schema/catalog.schema.json` is generated from these types and is the
 * artefact handed to the mobile team. Changing anything here changes the
 * contract another team builds against.
 */

/** Bumped only on a breaking change to the manifest shape (05 §5.2). */
export const MANIFEST_VERSION = 1;

/**
 * Delivery formats a client may be handed (11 §11.4). `.blend` is deliberately
 * absent. `obj` is a `.zip` — the `.obj`, its `.mtl` and the textures — and
 * exists for models only: OBJ carries neither a skeleton nor an animation.
 */
import { pickQuality, type QualityChoice, type QualityTier } from './quality';

export type RuntimeFormat = 'glb' | 'usdz' | 'fbx' | 'obj';

/** Only value in pre-MVP; the field exists so more kinds can be added (03 §3.1). */
export type ModelKind = 'character';

export type AnimationCategory =
  | 'idle'
  | 'locomotion'
  | 'pose'
  | 'gesture'
  | 'interaction';

/**
 * A downloadable runtime file.
 *
 * `url` is always absolute and built from `PUBLIC_BASE_URL` — never `localhost`
 * and never a raw Storage URL (00 rule 3). `content_hash` is `"sha256:<hex>"`
 * computed server-side from the stored bytes (00 rule 5); the client uses it to
 * decide whether a cached copy is still current (05 §5.5).
 */
export interface CatalogFile {
  format: RuntimeFormat;
  url: string;
  content_hash: string;
  size_bytes: number;
  /**
   * GLB only (decision 0038): `original` — the canonical GLB, always first; `very_low` … `high` — the same model with
   * its textures at most `texture_px` on the long side. A client that ignores this field gets the original, as before.
   * `GET /catalog?quality=<tier>` leaves one GLB per model: the largest not above the tier.
   */
  quality?: QualityChoice;
  /** the long side of the file's largest texture, px (absent when unknown) */
  texture_px?: number;
}

/** A model entry narrowed to one GLB quality (decision 0038); other formats are left as they are. */
export function onlyQuality<T extends { files: CatalogFile[] }>(entry: T, want: QualityChoice): T {
  const glbs = entry.files.filter((file) => file.format === 'glb');
  if (glbs.length <= 1) return entry;
  const tiers = glbs.map((file) => file.quality).filter((q): q is QualityTier => !!q && q !== 'original');
  const original = glbs.find((file) => !file.quality || file.quality === 'original');
  const pick = pickQuality(tiers, original?.texture_px ?? null, want);
  const keep = glbs.find((file) => (file.quality ?? 'original') === pick) ?? original ?? glbs[0]!;
  return { ...entry, files: entry.files.filter((file) => file.format !== 'glb' || file === keep) };
}

/** A model's preview PNG. Same URL and hash rules as {@link CatalogFile}. */
export interface CatalogImage {
  url: string;
  content_hash: string;
  size_bytes: number;
}

/**
 * A skeleton referenced by published content.
 *
 * The app never needs the bone names themselves: compatibility is decided by
 * comparing `rig_id` (05 §5.5 rule 6). The counts are for display and support.
 */
export interface CatalogRig {
  id: string;
  name: string;
  bone_count: number;
  root_bone: string;
}

export interface CatalogApprovedAnimation {
  animation_id: string;
  /** Same `rig_id` as the model: plays as it is. */
  same_rig: boolean;
}

/**
 * An effect the app draws over models (decision 0027). The app keys its
 * renderer off `id` and skips an id it does not know.
 */
export interface CatalogEffect {
  id: string;
  name: string;
  /** What makes it appear; `deformation` — where an animation breaks the mesh. */
  trigger: string;
  /**
   * `service` — computed by the service (tracks, contact points), the app
   * draws; `app` — a shader the app runs from settings (decision 0031).
   */
  computed_by: string;
  /** May the app's user restyle it? `false` — the operator's settings are final. */
  customizable: boolean;
  /** How it looks; the app may ignore any it cannot honour. */
  params: Record<string, number | string>;
}

/** Where an effect goes for one animation on one model: a JSON file. */
export interface CatalogEffectTrackRef {
  animation_id: string;
  /** `GET` returns the track (effects.ts `EffectTrack`). */
  url: string;
  content_hash: string;
  size_bytes: number;
}

export interface CatalogGlitchSettings {
  /** 0..1: from which bugs it shows — 0 only the worst, 1 every artefact. */
  sensitivity: number;
  /** 0..1: how hard it glitches once it shows. */
  strength: number;
  /** A bug shorter than this is left alone, seconds. */
  min_duration_s: number;
  /** How long it takes to come and to go, seconds. */
  fade_s: number;
  /** Multiply every volume's radius by this. */
  radius_scale: number;
  /** `pixels` | `lines` | `mixed`; draw `pixels` for a value you do not know. */
  style: string;
  /** Glitch where the model touches a real object, live (decision 0028). */
  contact: boolean;
  /** How close to a real object counts as touching, metres. */
  contact_margin_m: number;
}

/**
 * The rain (`holo_rain`, decision 0029): on when the app's own signal says
 * so; drawn density = `intensity` × the signal's strength.
 */
export interface CatalogRainSettings {
  /** 0..1: a couple of drops … a downpour (`rainLevels`). */
  intensity: number;
  /** Falling speed, metres a second. */
  speed_m_s: number;
  /** A falling drop's tail, metres. */
  streak_m: number;
  /** 0..1: water running down the surface. */
  trickle: number;
  /** Side of a splash pixel, screen points. */
  drop_px: number;
}

/**
 * The shimmer (`holo_shimmer`, decision 0030): shown whenever the model is.
 */
export interface CatalogShimmerSettings {
  /** 0..1: the quiet hologram — scanlines, tint, flicker. */
  hologram: number;
  /** 0..1: glow along the silhouette. */
  rim: number;
  /** 0..1: brightness flicker. */
  flicker: number;
  /** 0..1: glitter density. */
  glitter: number;
  /** Side of a glitter pixel, screen points. */
  glitter_px: number;
  /** About how often a band sweeps down, seconds; 0 — never. */
  sweep_every_s: number;
  /** Band height, metres. */
  sweep_height_m: number;
  /** Band speed, metres a second. */
  sweep_speed_m_s: number;
  /** 0..1: how hard the band glitches. */
  sweep_strength: number;
  /** `down` | `up`. */
  sweep_direction: string;
  /** 0.1..1: the model's opacity. */
  opacity: number;
}

/**
 * `holo_style` (decision 0033): the look of every holo effect on the model —
 * draw the glitch, the contact, the shimmer, the rain and the wireframe in it.
 */
export interface CatalogStyleSettings {
  /** The palette, `#rrggbb`. */
  color: string;
  color2: string;
  /** 0..1: how far the surface takes the palette. */
  tint: number;
  /** Scanlines per metre of height. */
  scanlines_per_m: number;
  /** 0..1: how dark the gaps between scanlines are. */
  scanline_strength: number;
  /** 0..1: glow — silhouette, holo pixels, bands. */
  glow: number;
  /** Side of a hologram pixel, screen points. */
  pixel_px: number;
}

/** `holo_wireframe` (decision 0033): the polygon mesh in the palette, a band of light passing over it. */
export interface CatalogWireframeSettings {
  /** 0..1: edge visibility; 0 — only inside the band. Alpha = 0.15 × opacity² (`wireAlpha`). */
  opacity: number;
  /** 0..1: from the palette's first colour to its second. */
  color_mix: number;
  /** About how often the band passes, seconds; 0 — never. */
  sweep_every_s: number;
  /** Band height, metres. */
  sweep_height_m: number;
  /** Band speed, metres a second. */
  sweep_speed_m_s: number;
  /** 0..1: how much the edges brighten in the band. */
  sweep_glow: number;
  /** `down` | `up`. */
  sweep_direction: string;
}

export interface CatalogModelEffect {
  effect_id: string;
  /**
   * How it behaves on this model, set by the operator: apply to every track
   * exactly as `glitchTimeline` does (decision 0027, MOBILE-INTEGRATION §8).
   */
  settings:
    | CatalogGlitchSettings
    | CatalogRainSettings
    | CatalogShimmerSettings
    | CatalogStyleSettings
    | CatalogWireframeSettings;
  /**
   * One per animation of the model's rig in this catalog that the service
   * has analysed. An animation without a track: the analysis found nothing
   * to cover, or has not finished — play it without the effect.
   */
  tracks: CatalogEffectTrackRef[];
  /**
   * The model's contact points, for the live glitch where it touches a real
   * object (decision 0028). `null` until computed.
   */
  contact_points: CatalogContactPointsRef | null;
}

export interface CatalogContactPointsRef {
  /** `GET` returns them (contact.ts `ContactPointSet`). */
  url: string;
  content_hash: string;
  size_bytes: number;
  point_count: number;
}

export interface CatalogModel {
  id: string;
  kind: ModelKind;
  name: string;
  /**
   * The skeleton this model is on; animations with the same `rig_id` play on
   * it (05 §5.5 rule 6). `null` for a static model — no skeleton, no
   * animation (decision 0024).
   */
  rig_id: string | null;
  /** Per-entity version; independent of `catalog_version` (05 §5.2). */
  version: number;
  /** Bounding-box height in metres, for placement at real-world scale. */
  height_m: number;
  /**
   * What this entry supports. The app queries membership and must ignore
   * unknown values — never switch exhaustively over it (05 §5.2).
   */
  capabilities: string[];
  /** An app older than this hides the entry rather than crashing (05 §5.2). */
  min_app_version: string;
  /**
   * Entitlements that unlock this entry. Empty means free, and in pre-MVP it is
   * always empty. Present so the same backend can later serve the main app
   * without a contract change — do not omit it (01 §1.5).
   */
  unlocked_by: string[];
  /** Idle clip to play on placement, or `null` if none was chosen. */
  default_animation_id: string | null;
  /**
   * Animations an operator watched on this model and approved (decision
   * 0026), published ones only. `same_rig: false` was approved on a
   * retargeted preview: the app must retarget by bone role to play it.
   * An app that ignores this field plays every animation of the same
   * `rig_id`, as before.
   */
  approved_animations: CatalogApprovedAnimation[];
  /** Effects turned on for this model, with their tracks (decision 0027). */
  effects: CatalogModelEffect[];
  tags: string[];
  thumbnail: CatalogImage;
  files: CatalogFile[];
  /** ISO-8601 UTC, e.g. `"2026-09-21T13:50:02Z"`. */
  published_at: string;
}

export interface CatalogClip {
  name: string;
  duration_s: number;
}

export interface CatalogAnimation {
  id: string;
  /** Display label; changes freely. The app must not key off it (05 §5.5). */
  name: string;
  /** Stable key the app maps to its UI, e.g. `sit`. Unique per rig (03 §3.5). */
  command: string;
  rig_id: string;
  category: AnimationCategory;
  loop: boolean;
  version: number;
  clips: CatalogClip[];
  min_app_version: string;
  files: CatalogFile[];
  /** ISO-8601 UTC. */
  published_at: string;
}

/**
 * A value that changes over time, for an effect preset's layer param
 * (decision 0034). The app evaluates it; the service only checks its shape.
 */
export interface EffectCurveRamp {
  /** From the first value to the second. */
  ramp: [number, number];
  /** How long the ramp takes; > 0. */
  seconds: number;
  /** Wait before it starts, seconds; ≥ 0. Absent — 0. */
  delay_s?: number;
  /** Absent — `once`. */
  loop?: 'once' | 'loop' | 'pingpong';
  /** Absent — `linear`. */
  ease?: 'linear' | 'in' | 'out' | 'inout';
}

/** A smooth oscillation between two values, `hz` times a second. */
export interface EffectCurvePulse {
  pulse: [number, number];
  hz: number;
}

/** Random jumps between two values, about `hz` times a second. */
export interface EffectCurveFlicker {
  flicker: [number, number];
  hz: number;
}

export type EffectCurve = EffectCurveRamp | EffectCurvePulse | EffectCurveFlicker;

/**
 * One param of a layer: a number, a string (≤ 64 chars), a flag, up to four
 * colour strings, or a curve.
 */
export type EffectParamValue = number | string | boolean | string[] | EffectCurve;

/**
 * One layer of an effect preset. `type` names what the app draws
 * (`/^[a-z0-9_]{1,32}$/`); the service does not know the types — an app skips
 * a layer whose type it does not know. Every other key is a param of it.
 */
export interface EffectPresetLayer {
  type: string;
  /** Absent — on. */
  enabled?: boolean;
  [param: string]: EffectParamValue | undefined;
}

/** What an effect preset does: a stack of layers the app draws (decision 0034). */
export interface EffectPresetDefinition {
  /** `always` — while the model is shown; `place` — when it is placed. */
  trigger: 'always' | 'place';
  /** 0 — endless; otherwise seconds, up to 600. */
  duration_s: number;
  loop: boolean;
  /** 1..16, drawn in order. */
  layers: EffectPresetLayer[];
}

/**
 * An effect preset the operator put in the app's AR UI (decision 0034):
 * drawn entirely by the app, from `definition`. An app that does not draw
 * presets ignores the whole list.
 */
export interface CatalogEffectPreset {
  /** `fxp_…`; stable across edits. */
  id: string;
  name: string;
  /** A key from the app's icon set (`/^[a-z0-9_-]{1,32}$/`); unknown — the app's default icon. */
  icon: string;
  /** Moves on every edit of the preset; cache a compiled preset by `id` + `version`. */
  version: number;
  /** Position in the UI, ascending; the list is already in this order. */
  order: number;
  definition: EffectPresetDefinition;
}

/**
 * The full catalog — the response of `GET /api/v1/catalog`.
 *
 * `catalog_version` is the global counter behind the `ETag` (03 §3.1); it is
 * the only way the app learns that anything changed.
 */
export interface Catalog {
  manifest_version: number;
  catalog_version: number;
  /** ISO-8601 UTC timestamp of when this response was built. */
  generated_at: string;
  rigs: CatalogRig[];
  models: CatalogModel[];
  animations: CatalogAnimation[];
  /** Every effect the service knows, whether or not a model uses it (decision 0027). */
  effects: CatalogEffect[];
  /**
   * Effect presets for the app's AR UI, in UI order (decision 0034). Always
   * present; empty when there are none. A client that does not draw presets
   * may ignore it.
   */
  effect_presets: CatalogEffectPreset[];
}
