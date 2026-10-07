/**
 * The friend's instance (docs/FRIEND-INSTANCE.md): the public API, the
 * Swagger page and the guide, served from a release (`.friend/current`), not
 * from the dev stand. Our restarts, rebuilds and half-finished work do not
 * reach it; a new release is picked up within seconds, same address.
 *
 * Bundled by `npm run friend` into `.friend/app/server.cjs` — frozen code too:
 * rebuilding the project does not change what is running.
 *
 * The API is the real one (functions' `createApi` and `buildCatalog`), fed
 * from the release's JSON and files instead of Firestore and Storage.
 */

import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import express from 'express';

import {
  FILE_CONTENT_TYPES,
  type AnimationDoc,
  type AnimationReviewDoc,
  type ContactPointsDoc,
  type EffectPresetDoc,
  type EffectTrackDoc,
  type FileSet,
  type ModelDoc,
  type RigDoc,
  type RuntimeFormat,
} from '@holo/shared';

import { createApi } from '../../functions/src/api/app';
import { buildCatalog } from '../../functions/src/lib/catalog-builder';
import { catalogEtag } from '../../functions/src/lib/catalog-source';
import type { FileUrlStrategy } from '../../functions/src/lib/file-url-strategy';

const FRIEND = resolve(process.env['FRIEND_DIR'] ?? '.friend');
const PORT = Number(process.env['PORT'] ?? 5100);
const BASE = (process.env['FRIEND_BASE_URL'] ?? `http://127.0.0.1:${PORT}`).replace(/\/+$/, '');
const PUBLIC = resolve(process.env['FRIEND_PUBLIC'] ?? join(__dirname, 'public'));

interface Release {
  name: string;
  dir: string;
  catalogVersion: number;
  models: ModelDoc[];
  animations: AnimationDoc[];
  rigs: RigDoc[];
  reviews: AnimationReviewDoc[];
  effectTracks: EffectTrackDoc[];
  contactPoints: ContactPointsDoc[];
  /** In the app's UI only (decision 0034); absent in a release made before them. */
  effectPresets?: EffectPresetDoc[];
  files: Set<string>;
  releasedAt: string;
}

/** `{ "__ms": n }` → a timestamp the builder can read. */
function revive(value: unknown): unknown {
  if (value && typeof value === 'object') {
    if (Array.isArray(value)) return value.map(revive);
    const record = value as Record<string, unknown>;
    if (typeof record['__ms'] === 'number' && Object.keys(record).length === 1) {
      const ms = record['__ms'] as number;
      return { toMillis: () => ms, toDate: () => new Date(ms) };
    }
    return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, revive(v)]));
  }
  return value;
}

let release: Release | null = null;

function load(): void {
  const pointer = join(FRIEND, 'current');
  if (!existsSync(pointer)) return;
  const name = readFileSync(pointer, 'utf8').trim();
  if (release?.name === name) return;
  const dir = join(FRIEND, 'releases', name);
  try {
    const data = revive(JSON.parse(readFileSync(join(dir, 'data.json'), 'utf8'))) as Omit<Release, 'name' | 'dir' | 'files'> & {
      files: string[];
    };
    release = { ...data, name, dir, files: new Set(data.files) };
    console.log(
      `[friend] выпуск ${name}: моделей ${release.models.length}, анимаций ${release.animations.length}, каталог v${release.catalogVersion}`,
    );
  } catch (error) {
    console.error(`[friend] выпуск ${name} не читается, остаюсь на прежнем`, error);
  }
}
load();
setInterval(load, 3000).unref();

/** URLs on this instance's own address — the one the friend has. */
const urls: FileUrlStrategy = {
  urlForPublishedFile(path: string): string {
    const match = /^published\/(models|animations)\/([^/]+)\/v(\d+)\/([^/]+)$/.exec(path);
    if (!match) throw new Error(`Not a published file path: ${path}`);
    const [, kind, id, version, filename] = match;
    return `${BASE}/api/v1/files/${kind}/${encodeURIComponent(id as string)}/v${version}/${encodeURIComponent(filename as string)}`;
  },
  urlForEffectTrack(modelId: string, animationId: string): string {
    return `${BASE}/api/v1/effect-tracks/${encodeURIComponent(modelId)}/${encodeURIComponent(animationId)}`;
  },
  urlForContactPoints(modelId: string): string {
    return `${BASE}/api/v1/contact-points/${encodeURIComponent(modelId)}`;
  },
};

function current(): Release {
  if (!release) throw Object.assign(new Error('Нет выпуска: запустите npm run friend:release'), { status: 503 });
  return release;
}

function inSet(files: FileSet | null | undefined, path: string): boolean {
  if (!files) return false;
  return [files.canonical, files.thumbnail, ...Object.values(files.outputs)].some((ref) => ref?.path === path);
}

const api = createApi({
  catalogVersion: { currentVersion: async () => current().catalogVersion },
  loadCatalog: async (version: number, format?: RuntimeFormat) => {
    const r = current();
    return buildCatalog({
      catalogVersion: version,
      generatedAt: new Date(r.releasedAt),
      rigs: r.rigs,
      models: r.models,
      animations: r.animations,
      reviews: r.reviews,
      effectTracks: r.effectTracks,
      contactPoints: r.contactPoints,
      effectPresets: r.effectPresets ?? [],
      fileUrls: urls,
      ...(format ? { format } : {}),
    });
  },
  catalogEtag,
  loadEffectTrack: async (modelId: string, animationId: string) => {
    const doc = current().effectTracks.find((t) => t.modelId === modelId && t.animationId === animationId);
    return doc?.track && doc.contentHash ? { track: doc.track, contentHash: doc.contentHash } : null;
  },
  loadContactPoints: async (modelId: string) => {
    const doc = current().contactPoints.find((c) => c.modelId === modelId);
    return doc?.points && doc.contentHash ? { points: doc.points, contentHash: doc.contentHash } : null;
  },
  serveFile: (req, res) => {
    const r = current();
    const kind = req.params['kind'];
    const path = `published/${kind}/${req.params['id']}/v${req.params['version']}/${req.params['filename']}`;
    const doc = (kind === 'models' ? r.models : r.animations).find((d) => d.id === req.params['id']);
    const published =
      doc && (inSet(doc.publishedFiles, path) || Object.values(doc.publishedVersions ?? {}).some((set) => inSet(set, path)));
    const onDisk = join(r.dir, 'files', path);
    if (!published || !r.files.has(path) || !existsSync(onDisk)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
      return;
    }
    const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    res.set('Content-Type', FILE_CONTENT_TYPES[extension] ?? 'application/octet-stream');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.set('Content-Length', String(statSync(onDisk).size));
    createReadStream(onDisk).pipe(res);
  },
});

const app = express();
app.disable('x-powered-by');

// Swagger and the guide: this instance's own copies, frozen with it.
app.get('/api-docs/openapi.json', (_req, res) => {
  const spec = JSON.parse(readFileSync(join(PUBLIC, 'api-docs', 'openapi.json'), 'utf8')) as { servers?: unknown };
  // "Try it out" goes to this address, whatever the page was opened at.
  spec.servers = [{ url: `${BASE}/api/v1`, description: 'This instance' }];
  res.set('Cache-Control', 'no-cache').set('Access-Control-Allow-Origin', '*').json(spec);
});
app.use('/api-docs', express.static(join(PUBLIC, 'api-docs'), { fallthrough: true }));
app.get('/', (_req, res) => res.redirect('/api-docs/guide.html'));
app.get('/docs', (_req, res) => res.redirect('/api-docs/guide.html'));
app.use(api);

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[friend] http://127.0.0.1:${PORT} → ${BASE}`);
});
