/**
 * Validation codes from 04 §4.4, shared so the web UI can label an issue
 * without duplicating the list that the server produces.
 */

export type IssueSeverity = 'warn' | 'error';

export type ValidationStatus = 'ok' | 'warn' | 'error' | 'pending';

export const VALIDATION_CODES = [
  'GLB_PARSE_FAILED',
  'NO_SKIN',
  'NO_RIG_ASSIGNED',
  'BONES_MISSING',
  'BONES_EXTRA',
  'NO_CLIPS',
  'TRI_HIGH',
  'TEXTURE_LARGE',
  'HEIGHT_IMPLAUSIBLE',
  'COMMAND_TAKEN',
  'NO_THUMBNAIL',
] as const;

export type ValidationCode = (typeof VALIDATION_CODES)[number];

/** Thresholds the warn-level rules compare against (04 §4.4). */
export const VALIDATION_THRESHOLDS = {
  /** `TRI_HIGH` above this triangle count. */
  triangleCount: 100_000,
  /** `TEXTURE_LARGE` above this pixel dimension. */
  textureSize: 4096,
  /** `HEIGHT_IMPLAUSIBLE` outside this range, in metres. */
  heightMinM: 0.1,
  heightMaxM: 3.0,
} as const;

/**
 * A stable key an animation is addressed by (03 §3.1). Anchored, because an
 * unanchored test would accept `Сядь sit` and the app maps UI to this string.
 */
export const COMMAND_PATTERN = /^[a-z][a-z0-9_]{1,40}$/;

export function isValidCommand(command: string): boolean {
  return COMMAND_PATTERN.test(command);
}
