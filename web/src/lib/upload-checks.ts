/**
 * What the browser refuses before anything is written (11 §11.2).
 *
 * Kept apart from `upload.ts`, which talks to Firebase, so the checks are
 * testable without a Firebase app.
 */

import { FILE_SIZE_LIMITS, UPLOAD_FORMATS, uploadRejection } from '@holo/shared';

export const ACCEPTED_EXTENSIONS: readonly string[] = UPLOAD_FORMATS;

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot === -1 ? '' : fileName.slice(dot + 1).toLowerCase();
}

/** Only `name` and `size` are read, so a test need not build a `File`. */
export function describeFileProblem(file: Pick<File, 'name' | 'size'>): string | null {
  // Checked before the draft record is written, so a refused file leaves no
  // record behind that would sit at «ожидает проверки» for ever.
  const rejection = uploadRejection(extensionOf(file.name));
  if (rejection) return rejection;
  if (file.size > FILE_SIZE_LIMITS.source) {
    return `Файл ${Math.round(file.size / 1024 / 1024)} МБ — больше ${FILE_SIZE_LIMITS.source / 1024 / 1024} МБ.`;
  }
  if (file.size === 0) {
    return 'Файл пустой.';
  }
  return null;
}
