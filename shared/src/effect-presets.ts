/**
 * Effect presets (decision 0034): a stack of layers the app draws, composed
 * in the effects studio and stored here so the ones in the AR UI reach the
 * app through the catalog.
 *
 * The check is structural only. The service does not know the layer types
 * or their params — the studio adds new kinds without a change here, and an
 * app skips a layer type it does not know. What is checked is what keeps the
 * document small, finite and of a shape every app can parse.
 */

import type { EffectPresetDefinition } from './catalog';
import type { TimestampLike } from './domain';
import { ulid } from './ids';

/** `effectPresets/{presetId}` (03 §3.1). camelCase, like every document; the wire is snake_case. */
export interface EffectPresetDoc {
  id: string;
  name: string;
  icon: string;
  /** 1 on create; +1 on every save of the name, icon or definition. */
  version: number;
  /** In the app's AR UI — and so in the catalog. */
  inUi: boolean;
  order: number;
  /** Stored as the wire has it: it goes to the catalog as is. */
  definition: EffectPresetDefinition;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  createdBy: string;
  updatedBy: string;
}

export const EFFECT_PRESET_LIMITS = {
  nameChars: 60,
  maxLayers: 16,
  maxParamsPerLayer: 48,
  maxStringChars: 64,
  maxColors: 4,
  maxDurationS: 600,
  /** The definition as JSON, UTF-8 bytes. */
  maxDefinitionBytes: 16 * 1024,
} as const;

export const EFFECT_PRESET_ICON = /^[a-z0-9_-]{1,32}$/;
export const EFFECT_LAYER_TYPE = /^[a-z0-9_]{1,32}$/;
/** A param's key: a name, not a path — Firestore and every app can hold it as is. */
export const EFFECT_PARAM_NAME = /^[A-Za-z0-9_]{1,32}$/;
export const EFFECT_PRESET_ID = /^fxp_[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * `fxp_…`: a ULID, like every id here (decisions/0007) — but not an entity
 * id: a preset has no files, no publish and no place in `isEntityId`.
 */
export function newEffectPresetId(now?: number): string {
  return `fxp_${ulid(now)}`;
}

const TRIGGERS = ['always', 'place'] as const;
const RAMP_LOOPS = ['once', 'loop', 'pingpong'] as const;
const EASES = ['linear', 'in', 'out', 'inout'] as const;

export type EffectPresetCheck<T> = { ok: true; value: T } | { ok: false; error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function pair(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && finite(value[0]) && finite(value[1]);
}

function onlyKeys(value: Record<string, unknown>, allowed: string[]): string | null {
  const extra = Object.keys(value).find((key) => !allowed.includes(key));
  return extra === undefined ? null : extra;
}

/** @returns an error, or `null` when the curve is well formed. */
function curveError(value: Record<string, unknown>): string | null {
  if ('ramp' in value) {
    const extra = onlyKeys(value, ['ramp', 'seconds', 'delay_s', 'loop', 'ease']);
    if (extra !== null) return `ramp: unknown key "${extra}"`;
    if (!pair(value['ramp'])) return 'ramp: two finite numbers';
    if (!finite(value['seconds']) || value['seconds'] <= 0) return 'ramp: seconds > 0';
    if (value['delay_s'] !== undefined && (!finite(value['delay_s']) || value['delay_s'] < 0)) {
      return 'ramp: delay_s ≥ 0';
    }
    if (value['loop'] !== undefined && !RAMP_LOOPS.includes(value['loop'] as never)) {
      return 'ramp: loop is once, loop or pingpong';
    }
    if (value['ease'] !== undefined && !EASES.includes(value['ease'] as never)) {
      return 'ramp: ease is linear, in, out or inout';
    }
    return null;
  }
  for (const kind of ['pulse', 'flicker']) {
    if (!(kind in value)) continue;
    const extra = onlyKeys(value, [kind, 'hz']);
    if (extra !== null) return `${kind}: unknown key "${extra}"`;
    if (!pair(value[kind])) return `${kind}: two finite numbers`;
    if (!finite(value['hz']) || value['hz'] <= 0) return `${kind}: hz > 0`;
    return null;
  }
  return 'an object param must be a curve: ramp, pulse or flicker';
}

function paramError(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? null : 'numbers must be finite';
  if (typeof value === 'boolean') return null;
  if (typeof value === 'string') {
    return value.length <= EFFECT_PRESET_LIMITS.maxStringChars
      ? null
      : `strings up to ${EFFECT_PRESET_LIMITS.maxStringChars} chars`;
  }
  if (Array.isArray(value)) {
    if (value.length < 1 || value.length > EFFECT_PRESET_LIMITS.maxColors) {
      return `a list is 1..${EFFECT_PRESET_LIMITS.maxColors} colours`;
    }
    const bad = value.some(
      (item) => typeof item !== 'string' || item.length === 0 || item.length > EFFECT_PRESET_LIMITS.maxStringChars,
    );
    return bad ? 'a list holds colour strings only' : null;
  }
  if (isPlainObject(value)) return curveError(value);
  return 'a param is a number, string, boolean, list of colours or curve';
}

function layerError(raw: unknown, index: number): string | null {
  const at = `layers[${index}]`;
  if (!isPlainObject(raw)) return `${at}: an object`;
  const type = raw['type'];
  // A pattern, never a list of known types: the app ignores a type it does
  // not know, and the studio adds types without the service (decision 0034).
  if (typeof type !== 'string' || !EFFECT_LAYER_TYPE.test(type)) return `${at}.type: /^[a-z0-9_]{1,32}$/`;
  if (raw['enabled'] !== undefined && typeof raw['enabled'] !== 'boolean') return `${at}.enabled: a boolean`;
  const params = Object.keys(raw).filter((key) => key !== 'type' && key !== 'enabled');
  if (params.length > EFFECT_PRESET_LIMITS.maxParamsPerLayer) {
    return `${at}: up to ${EFFECT_PRESET_LIMITS.maxParamsPerLayer} params`;
  }
  for (const key of params) {
    // `__name__` is reserved by Firestore (and `__proto__` by JavaScript).
    if (!EFFECT_PARAM_NAME.test(key) || /^__.*__$/.test(key)) return `${at}: param name "${key.slice(0, 40)}" — /^[A-Za-z0-9_]{1,32}$/`;
    const error = paramError(raw[key]);
    if (error) return `${at}.${key}: ${error}`;
  }
  return null;
}

/** UTF-8 bytes, in the browser as in Node. */
function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Checks a definition's structure.
 *
 * @returns the definition as given (it is stored and served as is), or the
 *          first thing wrong with it.
 */
export function checkEffectDefinition(raw: unknown): EffectPresetCheck<EffectPresetDefinition> {
  const fail = (error: string): EffectPresetCheck<EffectPresetDefinition> => ({ ok: false, error });
  if (!isPlainObject(raw)) return fail('definition: an object');
  const extra = onlyKeys(raw, ['trigger', 'duration_s', 'loop', 'layers']);
  if (extra !== null) return fail(`definition: unknown key "${extra.slice(0, 40)}"`);
  if (!TRIGGERS.includes(raw['trigger'] as never)) return fail('trigger: always or place');
  const duration = raw['duration_s'];
  if (!finite(duration) || duration < 0 || duration > EFFECT_PRESET_LIMITS.maxDurationS) {
    return fail(`duration_s: 0..${EFFECT_PRESET_LIMITS.maxDurationS}, finite`);
  }
  if (typeof raw['loop'] !== 'boolean') return fail('loop: a boolean');
  const layers = raw['layers'];
  if (!Array.isArray(layers) || layers.length < 1 || layers.length > EFFECT_PRESET_LIMITS.maxLayers) {
    return fail(`layers: 1..${EFFECT_PRESET_LIMITS.maxLayers}`);
  }
  for (let i = 0; i < layers.length; i++) {
    const error = layerError(layers[i], i);
    if (error) return fail(error);
  }
  if (byteLength(JSON.stringify(raw)) > EFFECT_PRESET_LIMITS.maxDefinitionBytes) {
    return fail(`definition: up to ${EFFECT_PRESET_LIMITS.maxDefinitionBytes} bytes as JSON`);
  }
  return { ok: true, value: raw as unknown as EffectPresetDefinition };
}

/** A preset's name, trimmed, or the reason it is not one. */
export function checkEffectPresetName(raw: unknown): EffectPresetCheck<string> {
  if (typeof raw !== 'string') return { ok: false, error: 'name: a string' };
  const name = raw.trim();
  if (name.length < 1 || name.length > EFFECT_PRESET_LIMITS.nameChars) {
    return { ok: false, error: `name: 1..${EFFECT_PRESET_LIMITS.nameChars} chars` };
  }
  return { ok: true, value: name };
}

export function checkEffectPresetIcon(raw: unknown): EffectPresetCheck<string> {
  return typeof raw === 'string' && EFFECT_PRESET_ICON.test(raw)
    ? { ok: true, value: raw }
    : { ok: false, error: 'icon: /^[a-z0-9_-]{1,32}$/' };
}

