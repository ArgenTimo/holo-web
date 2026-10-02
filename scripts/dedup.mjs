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
const { clipKey, planDuplicates, sourceKey } = require('@holo/shared');
// Built by `npm run build:converter`.
const { clipHashesOfGlb } = require('../workers/converter/lib/clip-hash.js');
const { applyDuplicatePlan, planAllDuplicates } = require('../workers/converter/lib/dedup-merge.js');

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

// Hashes first, so the plan applied below — read again from the database —
// sees them; the plan and the merge are the worker's own (dedup-merge.ts).
for (const [id, hash] of newClipHashes) {
  if (!dropped.has(id)) await db.collection('animations').doc(id).update({ clipHash: hash });
}
const done = await applyDuplicatePlan(db, await planAllDuplicates(db));
for (const line of done) console.log(`удалена ${line}`);
console.log('Готово.');
