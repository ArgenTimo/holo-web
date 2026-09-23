/**
 * `OUTPUT_FORMATS` — which runtime formats the phone is offered (11 §11.4).
 *
 * Configuration, not code: the set is read from the environment and changing it
 * requires no edit here. Both the API and the converter worker parse it through
 * this function so they cannot disagree about what is required.
 */

import type { RuntimeFormat } from './catalog';

/** The formats the converter knows how to produce. */
export const RUNTIME_FORMATS = ['glb', 'usdz'] as const;

export const DEFAULT_OUTPUT_FORMATS: readonly RuntimeFormat[] = ['glb'];

export function isRuntimeFormat(value: string): value is RuntimeFormat {
  return (RUNTIME_FORMATS as readonly string[]).includes(value);
}

export class InvalidOutputFormatsError extends Error {
  constructor(raw: string, reason: string) {
    super(
      `OUTPUT_FORMATS is unusable (${reason}): "${raw}". ` +
        `Expected a comma-separated subset of ${RUNTIME_FORMATS.join(', ')} (08 §8.2).`,
    );
    this.name = 'InvalidOutputFormatsError';
  }
}

/**
 * @param raw the environment value, e.g. `"glb,usdz"`. Empty or absent means
 *            the default.
 * @throws InvalidOutputFormatsError on an unknown format or an empty list,
 *         because a typo here silently changes what publishing requires.
 */
export function parseOutputFormats(raw: string | undefined): RuntimeFormat[] {
  if (raw === undefined || raw.trim() === '') return [...DEFAULT_OUTPUT_FORMATS];

  const parts = raw
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);

  if (parts.length === 0) throw new InvalidOutputFormatsError(raw, 'no formats listed');

  const unknown = parts.filter((part) => !isRuntimeFormat(part));
  if (unknown.length > 0) {
    throw new InvalidOutputFormatsError(raw, `unknown format ${unknown.join(', ')}`);
  }

  // Deduplicate but keep the canonical order, so `usdz,glb` and `glb,usdz`
  // produce the same required set and the same file order everywhere.
  return RUNTIME_FORMATS.filter((format) => parts.includes(format));
}

/**
 * The switch that lets `usdz` into `OUTPUT_FORMATS` at all.
 *
 * USDZ is **disabled**: it has never been checked on a device, and with models
 * and animations as separate entities it is not a working delivery — a USDZ
 * carries one clip bound to its own skeleton, and the matrix showed a clip lost
 * on the way in (11 §11.8, decision 0022). The export code stays, behind this
 * flag, for when someone can test it on an iPhone.
 */
export const UNVERIFIED_USDZ_FLAG = 'HOLO_ENABLE_UNVERIFIED_USDZ';

export const USDZ_DISABLED_MESSAGE =
  `usdz в OUTPUT_FORMATS проигнорирован: не проверено на устройстве, отключено ` +
  `(decisions/0022). Включить можно только явно: ${UNVERIFIED_USDZ_FLAG}=1.`;

export interface ResolvedOutputFormats {
  /** What is actually required and produced. */
  formats: RuntimeFormat[];
  /** Listed in `OUTPUT_FORMATS` but switched off — say so at startup. */
  disabled: RuntimeFormat[];
}

/**
 * `OUTPUT_FORMATS` as every reader must apply it: the functions, the worker
 * and the web build. One function, so the three cannot disagree about USDZ.
 */
export function resolveOutputFormats(
  env: Record<string, string | undefined>,
): ResolvedOutputFormats {
  const listed = parseOutputFormats(env['OUTPUT_FORMATS']);
  const usdzAllowed = env[UNVERIFIED_USDZ_FLAG] === '1';
  const disabled: RuntimeFormat[] = usdzAllowed ? [] : listed.filter((format) => format === 'usdz');
  const formats = listed.filter((format) => !disabled.includes(format));
  return { formats: formats.length > 0 ? formats : [...DEFAULT_OUTPUT_FORMATS], disabled };
}

/** Order-insensitive equality of two format sets. */
export function sameOutputFormats(
  a: readonly RuntimeFormat[],
  b: readonly RuntimeFormat[],
): boolean {
  return a.length === b.length && a.every((format) => b.includes(format));
}

/**
 * Formats a record still needs before it can be published (04 §4.5).
 *
 * Widening `OUTPUT_FORMATS` makes existing records unpublishable until they are
 * regenerated. That is the intended behaviour: a catalog where some entries
 * lack the format the app asked for is worse than one that says so.
 */
export function missingOutputFormats(
  present: Partial<Record<RuntimeFormat, unknown>>,
  required: readonly RuntimeFormat[],
): RuntimeFormat[] {
  return required.filter((format) => present[format] === undefined);
}
