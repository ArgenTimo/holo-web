/**
 * Draft object paths (03 §3.4).
 *
 * ```
 * drafts/{kind}/{entityId}/{uploadId}/{filename}
 * ```
 *
 * `uploadId` separates successive draft uploads so a slow job cannot overwrite
 * the metadata of the upload that replaced it.
 */

import { isSourceFormat, type EntityKind, type SourceFormat } from '@holo/shared';

export interface DraftObjectLocation {
  kind: EntityKind;
  entityId: string;
  uploadId: string;
  filename: string;
}

const DRAFT_PATH = /^drafts\/(models|animations)\/([^/]+)\/([^/]+)\/([^/]+)$/;

export function parseDraftPath(path: string): DraftObjectLocation | null {
  const match = DRAFT_PATH.exec(path);
  if (!match) return null;
  const [, kind, entityId, uploadId, filename] = match;
  return {
    kind: kind as EntityKind,
    entityId: entityId as string,
    uploadId: uploadId as string,
    filename: filename as string,
  };
}

export function draftPathFor(location: DraftObjectLocation): string {
  const { kind, entityId, uploadId, filename } = location;
  return `drafts/${kind}/${entityId}/${uploadId}/${filename}`;
}

export const THUMBNAIL_FILENAME = 'thumbnail.png';

/** `source.blend`, `source.zip`, … (03 §3.4). */
const SOURCE_FILENAME = /^source\.([a-z0-9]+)$/;

/**
 * @returns the extension when `filename` is a source upload, else `null`.
 *          The extension may still be one this service does not accept; that is
 *          {@link isSourceFormat}'s answer, and the difference matters because
 *          an unaccepted source is reported to the operator while a file that
 *          is not a source at all is simply not this trigger's business.
 */
export function sourceExtension(filename: string): string | null {
  const match = SOURCE_FILENAME.exec(filename.toLowerCase());
  return match ? (match[1] as string) : null;
}

export function isAcceptedSourceFormat(extension: string): extension is SourceFormat {
  return isSourceFormat(extension);
}

/** The canonical GLB's filename for an entity kind (11 §11.3). */
export function canonicalFilename(kind: EntityKind): string {
  return kind === 'models' ? 'model.glb' : 'animation.glb';
}

/** The filename of an output format for an entity kind. */
export function outputFilename(kind: EntityKind, format: string): string {
  const stem = kind === 'models' ? 'model' : 'animation';
  return `${stem}.${format}`;
}
