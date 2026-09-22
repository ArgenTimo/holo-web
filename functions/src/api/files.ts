/**
 * `GET /api/v1/files/{kind}/{id}/v{version}/{filename}` (05 §5.1).
 *
 * Every byte the phone receives passes through here, which is what keeps the
 * Storage layout invisible to the app and the backend replaceable (01 §1.2,
 * 02 §2.4 rule 3).
 */

import type { Firestore } from 'firebase-admin/firestore';
import type { Request, Response } from 'express';
import { getStorage } from 'firebase-admin/storage';

import type { EntityKind, FileRef, FileSet, ModelDoc } from '@holo/shared';

import { collectionFor } from '../lib/collections';
import { notFound } from './errors';

/** A year, as 05 §5.3 specifies: a published path never changes. */
export const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';

const CONTENT_TYPES: Record<string, string> = {
  glb: 'model/gltf-binary',
  usdz: 'model/vnd.usdz+zip',
  png: 'image/png',
};

function contentTypeFor(filename: string): string {
  const dot = filename.lastIndexOf('.');
  const extension = dot === -1 ? '' : filename.slice(dot + 1).toLowerCase();
  return CONTENT_TYPES[extension] ?? 'application/octet-stream';
}

function findInFileSet(files: FileSet | null | undefined, path: string): FileRef | null {
  if (!files) return null;

  const candidates: (FileRef | undefined)[] = [
    files.canonical,
    files.thumbnail,
    ...Object.values(files.outputs),
  ];

  for (const candidate of candidates) {
    if (candidate && candidate.path === path) return candidate;
  }
  return null;
}

/**
 * Finds the file among EVERY version this entity has published.
 *
 * The path is not taken from the URL: it is looked up in the record, so a
 * request can only reach bytes the operator published. Anything else — a
 * draft, another entity's file, a path with `..` in it — simply is not in any
 * set, and is a 404.
 *
 * Every version, not just the latest, because 00 rule 2 says a published URL
 * keeps working: a phone mid-download must not break when the operator
 * publishes again.
 */
export function findPublishedFile(doc: ModelDoc, path: string): FileRef | null {
  const latest = findInFileSet(doc.publishedFiles, path);
  if (latest) return latest;

  for (const files of Object.values(doc.publishedVersions ?? {})) {
    const found = findInFileSet(files, path);
    if (found) return found;
  }
  return null;
}

export interface FileHandlerDeps {
  db: Firestore;
}

export function createFileHandler(deps: FileHandlerDeps) {
  return async function serveFile(req: Request, res: Response): Promise<void> {
    const kind = req.params['kind'] as EntityKind;
    const entityId = req.params['id'] as string;
    const version = Number(req.params['version']);
    const filename = req.params['filename'] as string;

    if (kind !== 'models' && kind !== 'animations') throw notFound('Not found');
    if (!Number.isInteger(version) || version < 0) throw notFound('Not found');

    const snapshot = await deps.db.collection(collectionFor(kind)).doc(entityId).get();
    if (!snapshot.exists) throw notFound('Not found');

    const doc = snapshot.data() as ModelDoc;

    // An unpublished entity keeps serving its files: a phone mid-download must
    // not break, and a published URL keeps working (00 rule 2, 03 §3.3).
    const path = `published/${kind}/${entityId}/v${version}/${filename}`;
    const file = findPublishedFile(doc, path);
    if (!file) throw notFound('Not found');

    // 05 §5.3 — the content hash is the validator, and the bytes at a published
    // path never change, so this is safe to cache for ever.
    const etag = `"${file.contentHash}"`;
    res.set('ETag', etag);
    res.set('Cache-Control', IMMUTABLE_CACHE);
    res.set('Content-Type', contentTypeFor(filename));

    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }

    res.set('Content-Length', String(file.sizeBytes));

    await new Promise<void>((resolve, reject) => {
      getStorage()
        .bucket()
        .file(path)
        .createReadStream()
        .on('error', reject)
        .on('end', resolve)
        .pipe(res);
    });
  };
}
