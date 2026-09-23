/**
 * What to do with an object that has just appeared under `drafts/` (04 §4.3).
 *
 * A pure decision, separated from the trigger that acts on it, so every branch
 * — including the ones that are awkward to provoke through a real upload — is
 * covered by an ordinary unit test.
 */

import {
  FILE_SIZE_LIMITS,
  uploadRejection,
  type SourceFormat,
  type ValidationCode,
} from '@holo/shared';

import {
  THUMBNAIL_FILENAME,
  parseDraftPath,
  sourceExtension,
  type DraftObjectLocation,
} from './draft-paths';

export type IntakeDecision =
  /** Not this trigger's business: an output the converter wrote, or not a draft. */
  | { action: 'ignore'; reason: string }
  /** Hash it and record it as the draft's source, then queue a conversion. */
  | { action: 'convert'; location: DraftObjectLocation; format: SourceFormat }
  /** Hash it and record it. Thumbnails are captured in the browser (04 §4.8). */
  | { action: 'record-thumbnail'; location: DraftObjectLocation }
  /** Record the failure on the draft so the operator sees why nothing happened. */
  | {
      action: 'reject';
      location: DraftObjectLocation;
      code: ValidationCode;
      message: string;
    };

function humanMegabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} МБ`;
}

/**
 * @param sizeBytes as reported by Storage. Re-checked here because
 *        `storage.rules` runs inside the client's request, and a limit that
 *        exists only there exists only for well-behaved clients (04 §4.2).
 */
export function decideIntake(path: string, sizeBytes: number): IntakeDecision {
  const location = parseDraftPath(path);
  if (!location) return { action: 'ignore', reason: `not a draft object: ${path}` };

  if (location.filename === THUMBNAIL_FILENAME) {
    if (sizeBytes > FILE_SIZE_LIMITS.thumbnail) {
      return {
        action: 'reject',
        location,
        code: 'NO_THUMBNAIL',
        message: `Превью больше ${humanMegabytes(FILE_SIZE_LIMITS.thumbnail)} — не принято.`,
      };
    }
    return { action: 'record-thumbnail', location };
  }

  const extension = sourceExtension(location.filename);
  if (extension === null) {
    // model.glb, model.usdz and the rest are written by the converter, which
    // records them itself. Reacting to them here would race with it.
    return { action: 'ignore', reason: `not a source upload: ${location.filename}` };
  }

  // The web UI refuses these before a draft exists; this is the backstop for
  // a client that did not ask it (11 §11.2).
  //
  // One gate, not two: a second check behind this one left each of them
  // unproven — red-proof mutated either and the suite stayed green.
  const rejection = uploadRejection(extension);
  if (rejection !== null) {
    return { action: 'reject', location, code: 'SOURCE_FORMAT_UNSUPPORTED', message: rejection };
  }

  if (sizeBytes > FILE_SIZE_LIMITS.source) {
    return {
      action: 'reject',
      location,
      code: 'SOURCE_FORMAT_UNSUPPORTED',
      message: `Файл больше ${humanMegabytes(FILE_SIZE_LIMITS.source)} — не принят.`,
    };
  }

  // Every upload format is a source format (UPLOAD_FORMATS ⊂ SOURCE_FORMATS).
  return { action: 'convert', location, format: extension as SourceFormat };
}
