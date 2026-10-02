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
  // Conversion (11). Every upload now passes through Blender, so a failure
  // there is a validation outcome like any other.
  'SOURCE_FORMAT_UNSUPPORTED',
  'ZIP_NO_MODEL',
  'CONVERSION_FAILED',
  'TEXTURES_MISSING',
  'TEXTURES_NONE',
  // A normal, AO or bump map the upload did not carry: dropped, the model
  // converted without it (decision 0025).
  'TEXTURES_PARTIAL',
  'OUTPUT_FORMAT_MISSING',
  // The same file is already behind another record (decision 0032).
  'DUPLICATE',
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

/**
 * Normalises a Blender action name into a `command` (11 §11.7).
 *
 * `Sit_Down` → `sit_down`, `Wave Hand` → `wave_hand`, `Armature|Sit` → `sit`.
 *
 * @returns `null` when nothing usable remains. An empty field the operator has
 *          to fill is better than a plausible-looking wrong command: the app
 *          maps its UI through this string, and `03` §3.1 pins the pattern.
 */
export function commandFromClipName(clipName: string): string | null {
  // Exporters prefix the action with the armature: `Armature|Sit`.
  const withoutPrefix = clipName.includes('|')
    ? (clipName.split('|').pop() as string)
    : clipName;

  let candidate = withoutPrefix
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  // The pattern requires a leading letter; a name like `2_hand_wave` is
  // otherwise unusable.
  if (/^[0-9]/.test(candidate)) candidate = `a${candidate}`;

  // `[a-z][a-z0-9_]{1,40}` — 42 characters at most.
  candidate = candidate.slice(0, 41).replace(/_+$/, '');

  return COMMAND_PATTERN.test(candidate) ? candidate : null;
}
