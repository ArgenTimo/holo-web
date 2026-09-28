/**
 * `OUTPUT_FORMATS` — which runtime formats the phone is offered (11 §11.4).
 *
 * Configuration, not code: the set is read from the environment and changing it
 * requires no edit here. Both the API and the converter worker parse it through
 * this function so they cannot disagree about what is required.
 */

import type { RuntimeFormat } from './catalog';
import type { EntityKind } from './domain';

/** The formats the converter knows how to produce, in their canonical order. */
export const RUNTIME_FORMATS = ['glb', 'usdz', 'fbx', 'obj'] as const;

/** Every format: what a client gets unless `OUTPUT_FORMATS` narrows it. */
export const DEFAULT_OUTPUT_FORMATS: readonly RuntimeFormat[] = RUNTIME_FORMATS;

/**
 * Which formats can carry which kind of record (11 §11.4).
 *
 * An animation is a skeleton and its clips; OBJ has neither, so an animation
 * is never offered, required or produced as `obj`. Every other format carries
 * both kinds.
 */
export const FORMATS_BY_KIND: Readonly<Record<EntityKind, readonly RuntimeFormat[]>> = {
  models: ['glb', 'usdz', 'fbx', 'obj'],
  animations: ['glb', 'usdz', 'fbx'],
};

/**
 * `OUTPUT_FORMATS` as it applies to one kind: what the converter produces for
 * it and what publishing it requires. The one place that says `obj` is for
 * models only, so the worker, the publish check and the UI cannot disagree.
 */
export function formatsForKind(kind: EntityKind, formats: readonly RuntimeFormat[]): RuntimeFormat[] {
  return formats.filter((format) => FORMATS_BY_KIND[kind].includes(format));
}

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
 * The stored and served filename of an output: `model.glb`, `animation.fbx`.
 *
 * `obj` is `model.obj.zip`: OBJ cannot embed its material or its textures, so
 * the three travel together, and the name says what is inside.
 */
export function outputFilename(kind: EntityKind, format: RuntimeFormat): string {
  const stem = kind === 'models' ? 'model' : 'animation';
  return format === 'obj' ? `${stem}.obj.zip` : `${stem}.${format}`;
}

/** What `/files` sends for each served extension; the last one decides. */
export const FILE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  glb: 'model/gltf-binary',
  usdz: 'model/vnd.usdz+zip',
  // No registered type; octet-stream is what every FBX consumer expects.
  fbx: 'application/octet-stream',
  zip: 'application/zip',
  png: 'image/png',
};

/**
 * `OUTPUT_FORMATS` as every reader must apply it: the functions, the worker
 * and the web build. One function, so the three cannot disagree.
 *
 * usdz was switched off behind a flag until 2026-09-28 (decision 0022); the
 * owner asked for it, and decision 0023 turned it back on.
 */
export function resolveOutputFormats(env: Record<string, string | undefined>): RuntimeFormat[] {
  return parseOutputFormats(env['OUTPUT_FORMATS']);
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
