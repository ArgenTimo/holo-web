#!/usr/bin/env node
/**
 * `npm run friend:release` — what the friend's instance serves, frozen
 * (docs/FRIEND-INSTANCE.md).
 *
 * Copies out of the dev stand's emulators everything the public API needs and
 * nothing else: the published models and animations (their records and every
 * published file, every version — a URL once served keeps working), the rigs,
 * approvals, effect tracks and contact points, the effect presets in the
 * app's UI (decision 0034 — only those: the rest are the studio's drafts), and
 * the catalog version. Into
 * `.friend/releases/<time>/`, then points `.friend/current` at it; a running
 * friend server picks it up within seconds, same address.
 *
 * Needs the dev stand's emulators running (`npm run dev` or `npm run share`).
 * The friend's instance does not: once released, it serves from these files.
 */

import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FRIEND = join(ROOT, '.friend');
const PROJECT = 'demo-holo-web';

process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_STORAGE_EMULATOR_HOST ??= '127.0.0.1:9199';
initializeApp({ projectId: PROJECT, storageBucket: `${PROJECT}.appspot.com` });
const db = getFirestore();
const bucket = getStorage().bucket();

/** Firestore timestamps → `{ "__ms": n }`; the server revives them. */
function plain(value) {
  if (value && typeof value === 'object') {
    if (typeof value.toMillis === 'function') return { __ms: value.toMillis() };
    if (Array.isArray(value)) return value.map(plain);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

const all = async (query) => (await query.get()).docs.map((d) => plain({ ...d.data(), id: d.id }));

async function main() {
  const started = Date.now();
  const [models, animations, rigs, reviews, effectTracks, contactPoints, effectPresets, meta] = await Promise.all([
    all(db.collection('models').where('status', '==', 'published')),
    all(db.collection('animations').where('status', '==', 'published')),
    all(db.collection('rigs')),
    all(db.collection('animationReviews').where('verdict', '==', 'approved')),
    all(db.collection('effectTracks')),
    all(db.collection('contactPoints')),
    all(db.collection('effectPresets').where('inUi', '==', true)),
    db.collection('meta').doc('catalog').get(),
  ]).catch((error) => {
    console.error('Не достучался до эмуляторов. Стенд запущен (npm run dev / npm run share)?');
    throw error;
  });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = join(FRIEND, 'releases', stamp);
  await mkdir(join(dir, 'files'), { recursive: true });

  // Every published file of every version: a URL once served keeps working.
  const paths = new Set();
  for (const doc of [...models, ...animations]) {
    for (const set of [doc.publishedFiles, ...Object.values(doc.publishedVersions ?? {})]) {
      if (!set) continue;
      for (const ref of [set.canonical, set.thumbnail, ...Object.values(set.outputs ?? {})]) {
        if (ref?.path?.startsWith('published/')) paths.add(ref.path);
      }
    }
  }
  let bytes = 0;
  const missing = [];
  for (const path of paths) {
    const target = join(dir, 'files', path);
    await mkdir(dirname(target), { recursive: true });
    try {
      await bucket.file(path).download({ destination: target });
      const [metadata] = await bucket.file(path).getMetadata();
      bytes += Number(metadata.size ?? 0);
    } catch {
      missing.push(path);
    }
  }

  const data = {
    releasedAt: new Date().toISOString(),
    catalogVersion: meta.data()?.version ?? 0,
    models,
    animations,
    rigs,
    reviews,
    effectTracks,
    contactPoints,
    effectPresets,
    files: [...paths].filter((path) => !missing.includes(path)),
  };
  await writeFile(join(dir, 'data.json'), JSON.stringify(data));

  // Switch in one step: the server never sees half a release.
  await writeFile(join(FRIEND, 'current.next'), stamp);
  await rename(join(FRIEND, 'current.next'), join(FRIEND, 'current'));

  console.log(
    `Выпуск ${stamp}: моделей ${models.length}, анимаций ${animations.length}, файлов ${data.files.length} ` +
      `(${(bytes / 1024 / 1024).toFixed(1)} МБ), пресетов эффектов ${effectPresets.length}, каталог v${data.catalogVersion}, за ${((Date.now() - started) / 1000).toFixed(1)} с.`,
  );
  if (missing.length) console.warn(`Не нашлось в Storage (${missing.length}): ${missing.slice(0, 5).join(', ')}…`);
  if (models.length === 0) console.warn('Опубликованных моделей нет — другу будет пусто. Опубликуйте что-нибудь в консоли.');
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
