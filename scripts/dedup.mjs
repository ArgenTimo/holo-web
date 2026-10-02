#!/usr/bin/env node
/**
 * `npm run dedup` — find records that are the same bytes and merge them
 * (decision 0032). Without `--apply` it only prints the plan.
 *
 * Keys (shared/src/dedup.ts): an upload's source hash plus its archive
 * asset; an animation's canonical GLB hash (a clip two models carried comes
 * out byte-identical); and the clip's content hash (clip-hash.ts), computed
 * here for records made before it existed — from the source model's file for
 * an extracted clip, from its own for an upload — and stored with --apply. In each group one record stays — published first, then
 * the one with verdicts, favourite, thumbnail, then the oldest — and every
 * copy that was never published goes, its links moved onto the one that
 * stays: verdicts, the models a clip belongs to, default animations,
 * favourites. A copy that was published once is kept and reported.
 *
 * Emulators only: it refuses to run without FIRESTORE_EMULATOR_HOST, and sets
 * it to the stand's own when unset.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_STORAGE_EMULATOR_HOST ??= '127.0.0.1:9199';
if (!/^(127\.0\.0\.1|localhost):/.test(process.env.FIRESTORE_EMULATOR_HOST)) {
  console.error('dedup: только эмуляторы — FIRESTORE_EMULATOR_HOST должен быть локальным.');
  process.exit(2);
}

const { initializeApp } = require('firebase-admin/app');
const { FieldValue, getFirestore } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { clipModels, clipKey, planDuplicates, reviewId, sourceKey } = require('@holo/shared');
// Built by `npm run build:converter`.
const { clipHashesOfGlb } = require('../workers/converter/lib/clip-hash.js');

const APPLY = process.argv.includes('--apply');
const PROJECT = process.env.GCLOUD_PROJECT ?? 'demo-holo-web';
initializeApp({ projectId: PROJECT, storageBucket: `${PROJECT}.appspot.com` });
const db = getFirestore();
const bucket = getStorage().bucket();

const all = async (name) => (await db.collection(name).get()).docs.map((d) => ({ ...d.data(), id: d.id }));

const models = await all('models');
const animations = await all('animations');
const reviews = await all('animationReviews');

// Clip hashes for records made before them.
const glbHashes = new Map();
async function hashesOf(path) {
  if (!path) return new Map();
  if (!glbHashes.has(path)) {
    glbHashes.set(
      path,
      bucket
        .file(path)
        .download()
        .then(([bytes]) => clipHashesOfGlb(new Uint8Array(bytes)))
        .catch(() => new Map()),
    );
  }
  return glbHashes.get(path);
}
const modelById = new Map(models.map((m) => [m.id, m]));
const newClipHashes = new Map();
for (const a of animations) {
  if (a.clipHash) continue;
  let hash = null;
  if (a.sourceModelId && a.sourceClipName) {
    hash = (await hashesOf(modelById.get(a.sourceModelId)?.draftFiles?.canonical?.path)).get(a.sourceClipName) ?? null;
  } else {
    hash = (await hashesOf(a.draftFiles?.canonical?.path)).values().next().value ?? null;
  }
  if (hash) {
    a.clipHash = hash;
    newClipHashes.set(a.id, hash);
  }
}
console.log(`Хеш клипа посчитан для записей без него: ${newClipHashes.size}`);

const approvals = new Map();
for (const r of reviews) if (r.verdict === 'approved') approvals.set(r.animationId, (approvals.get(r.animationId) ?? 0) + 1);
const approvalsOf = (id) => approvals.get(id) ?? 0;

// Rejected uploads (`duplicateOf`) are copies by definition: in the plan too.
const modelPlan = planDuplicates(models, sourceKey);
const dropped = new Set();
const animationPlans = [];
for (const keyOf of [sourceKey, clipKey, (a) => a.clipHash ?? null]) {
  const live = animations.filter((a) => !dropped.has(a.id));
  const plan = planDuplicates(live, keyOf, approvalsOf);
  for (const group of plan) for (const d of group.drop) dropped.add(d.id);
  animationPlans.push(...plan);
}

const name = (e) => `«${e.name}» ${e.id}`;
let drops = 0;
let blocked = 0;
console.log(`Модели: ${models.length}, анимации: ${animations.length}`);
for (const [title, plan] of [['Модели', modelPlan], ['Анимации', animationPlans]]) {
  console.log(`\n${title}: групп дублей ${plan.length}`);
  for (const group of plan) {
    drops += group.drop.length;
    blocked += group.blocked.length;
    console.log(`  оставить ${name(group.keep)} [${group.keep.status}]`);
    for (const d of group.drop) console.log(`    удалить ${name(d)} [${d.status}]`);
    for (const b of group.blocked) console.log(`    НЕ трогаю (публиковалась) ${name(b)} [${b.status}]`);
  }
}
console.log(`\nИтого: удалить ${drops}, оставить опубликованных копий ${blocked}.`);
if (!APPLY) {
  console.log('Это план. Выполнить: npm run dedup -- --apply');
  process.exit(0);
}

let catalogTouched = false;

for (const [id, hash] of newClipHashes) {
  if (!dropped.has(id)) await db.collection('animations').doc(id).update({ clipHash: hash });
}

/** Moves verdicts given to `from` onto `to`, where `to` has none for that pair. */
async function moveReviews(field, from, to) {
  const theirs = reviews.filter((r) => r[field] === from);
  for (const r of theirs) {
    const modelId = field === 'modelId' ? to : r.modelId;
    const animationId = field === 'animationId' ? to : r.animationId;
    const targetId = reviewId(modelId, animationId);
    const target = await db.collection('animationReviews').doc(targetId).get();
    const batch = db.batch();
    if (!target.exists || target.get('verdict') == null) {
      batch.set(db.collection('animationReviews').doc(targetId), { ...r, id: targetId, modelId, animationId });
      if (r.verdict) catalogTouched = true;
    }
    batch.delete(db.collection('animationReviews').doc(r.id));
    await batch.commit();
  }
}

async function deleteKeyed(collection, field, id) {
  const snap = await db.collection(collection).where(field, '==', id).get();
  for (const doc of snap.docs) await doc.ref.delete();
}

// Animations first: a dropped model's clips are then already merged.
for (const group of animationPlans) {
  const keep = group.keep;
  const keepRef = db.collection('animations').doc(keep.id);
  for (const copy of group.drop) {
    const carriers = clipModels(copy).filter((m) => m !== keep.sourceModelId);
    const update = {};
    if (carriers.length) update.alsoInModelIds = FieldValue.arrayUnion(...carriers);
    if (copy.favorite) update.favorite = true;
    if (!keep.sourceModelId && copy.sourceModelId) {
      update.sourceModelId = copy.sourceModelId;
      update.sourceClipName = copy.sourceClipName ?? null;
    }
    if (Object.keys(update).length) await keepRef.update(update);
    await moveReviews('animationId', copy.id, keep.id);
    const defaults = await db.collection('models').where('defaultAnimationId', '==', copy.id).get();
    for (const m of defaults.docs) await m.ref.update({ defaultAnimationId: keep.id });
    await deleteKeyed('effectTracks', 'animationId', copy.id);
    await db.collection('animations').doc(copy.id).delete();
    console.log(`удалена анимация ${name(copy)} → ${keep.id}`);
  }
}

for (const group of modelPlan) {
  const keep = group.keep;
  for (const copy of group.drop) {
    // The same file: its clips are the kept model's clips.
    const own = await db.collection('animations').where('sourceModelId', '==', copy.id).get();
    for (const a of own.docs) {
      const others = (a.get('alsoInModelIds') ?? []).filter((m) => m !== keep.id && m !== copy.id);
      await a.ref.update({ sourceModelId: keep.id, alsoInModelIds: others });
    }
    const carried = await db.collection('animations').where('alsoInModelIds', 'array-contains', copy.id).get();
    for (const a of carried.docs) {
      const ids = (a.get('alsoInModelIds') ?? []).filter((m) => m !== copy.id);
      if (a.get('sourceModelId') !== keep.id && !ids.includes(keep.id)) ids.push(keep.id);
      await a.ref.update({ alsoInModelIds: ids });
    }
    if (copy.favorite) await db.collection('models').doc(keep.id).update({ favorite: true });
    await moveReviews('modelId', copy.id, keep.id);
    await deleteKeyed('effectTracks', 'modelId', copy.id);
    await db.collection('contactPoints').doc(copy.id).delete();
    await db.collection('models').doc(copy.id).delete();
    console.log(`удалена модель ${name(copy)} → ${keep.id}`);
  }
}

// A verdict moved onto a published pair can change the catalog.
if (catalogTouched) {
  const meta = db.collection('meta').doc('catalog');
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(meta);
    tx.set(meta, { version: (snap.get('version') ?? 0) + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
  console.log('Вердикты перенесены — версия каталога поднята.');
}
console.log('Готово.');
