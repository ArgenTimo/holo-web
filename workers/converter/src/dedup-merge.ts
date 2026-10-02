/**
 * Full duplicates merged away (decision 0032): the plan and its application,
 * shared by `npm run dedup` and the worker, which runs it after every job.
 *
 * Keys (shared/src/dedup.ts): an upload's source hash plus its archive asset;
 * an animation's canonical GLB hash; the clip's content hash. In each group
 * one record stays — published first, then the one with verdicts, favourite,
 * thumbnail, then the oldest — and every copy that was never published goes,
 * its links moved onto the one that stays: verdicts, the models a clip
 * belongs to, default animations, favourites. A copy that was published once
 * is kept and reported.
 */

import { FieldValue, type Firestore } from 'firebase-admin/firestore';

import {
  clipKey,
  clipModels,
  planDuplicates,
  reviewId,
  sourceKey,
  type AnimationDoc,
  type AnimationReviewDoc,
  type DuplicateGroup,
  type ModelDoc,
} from '@holo/shared';

export interface DuplicatePlan {
  models: DuplicateGroup<ModelDoc>[];
  animations: DuplicateGroup<AnimationDoc>[];
  /** Records that would go. */
  drops: number;
  /** Copies kept because they were published once. */
  blocked: number;
}

async function all<T>(db: Firestore, name: string): Promise<T[]> {
  return (await db.collection(name).get()).docs.map((d) => ({ ...(d.data() as object), id: d.id }) as T);
}

export async function planAllDuplicates(db: Firestore): Promise<DuplicatePlan> {
  const [models, animations, reviews] = await Promise.all([
    all<ModelDoc>(db, 'models'),
    all<AnimationDoc>(db, 'animations'),
    all<AnimationReviewDoc>(db, 'animationReviews'),
  ]);
  const approvals = new Map<string, number>();
  for (const r of reviews) if (r.verdict === 'approved') approvals.set(r.animationId, (approvals.get(r.animationId) ?? 0) + 1);
  const approvalsOf = (id: string) => approvals.get(id) ?? 0;

  const modelPlan = planDuplicates(models, sourceKey);
  const dropped = new Set<string>();
  const animationPlan: DuplicateGroup<AnimationDoc>[] = [];
  for (const keyOf of [sourceKey, clipKey, (a: AnimationDoc) => a.clipHash ?? null]) {
    const plan = planDuplicates(
      animations.filter((a) => !dropped.has(a.id)),
      keyOf,
      approvalsOf,
    );
    for (const group of plan) for (const d of group.drop) dropped.add(d.id);
    animationPlan.push(...plan);
  }
  const groups = [...modelPlan, ...animationPlan];
  return {
    models: modelPlan,
    animations: animationPlan,
    drops: groups.reduce((n, g) => n + g.drop.length, 0),
    blocked: groups.reduce((n, g) => n + g.blocked.length, 0),
  };
}

/** Applies a plan. @returns the records deleted, by name, for the log. */
export async function applyDuplicatePlan(db: Firestore, plan: DuplicatePlan): Promise<string[]> {
  const reviews = await all<AnimationReviewDoc>(db, 'animationReviews');
  let catalogTouched = false;
  const done: string[] = [];

  /** Moves verdicts given to `from` onto `to`, where `to` has none for that pair. */
  async function moveReviews(field: 'modelId' | 'animationId', from: string, to: string): Promise<void> {
    for (const r of reviews.filter((x) => x[field] === from)) {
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
  async function deleteKeyed(collection: string, field: string, id: string): Promise<void> {
    for (const doc of (await db.collection(collection).where(field, '==', id).get()).docs) await doc.ref.delete();
  }

  // Animations first: a dropped model's clips are then already merged.
  for (const group of plan.animations) {
    const keep = group.keep;
    const keepRef = db.collection('animations').doc(keep.id);
    for (const copy of group.drop) {
      const carriers = clipModels(copy).filter((m) => m !== keep.sourceModelId);
      const update: Record<string, unknown> = {};
      if (carriers.length) update['alsoInModelIds'] = FieldValue.arrayUnion(...carriers);
      if (copy.favorite) update['favorite'] = true;
      if (!keep.sourceModelId && copy.sourceModelId) {
        update['sourceModelId'] = copy.sourceModelId;
        update['sourceClipName'] = copy.sourceClipName ?? null;
      }
      if (!keep.clipHash && copy.clipHash) update['clipHash'] = copy.clipHash;
      if (Object.keys(update).length) await keepRef.update(update);
      await moveReviews('animationId', copy.id, keep.id);
      for (const m of (await db.collection('models').where('defaultAnimationId', '==', copy.id).get()).docs) {
        await m.ref.update({ defaultAnimationId: keep.id });
      }
      await deleteKeyed('effectTracks', 'animationId', copy.id);
      await db.collection('animations').doc(copy.id).delete();
      done.push(`анимация «${copy.name}» ${copy.id} → ${keep.id}`);
    }
  }

  for (const group of plan.models) {
    const keep = group.keep;
    for (const copy of group.drop) {
      // The same file: its clips are the kept model's clips.
      for (const a of (await db.collection('animations').where('sourceModelId', '==', copy.id).get()).docs) {
        const others = ((a.get('alsoInModelIds') as string[] | undefined) ?? []).filter((m) => m !== keep.id && m !== copy.id);
        await a.ref.update({ sourceModelId: keep.id, alsoInModelIds: others });
      }
      for (const a of (await db.collection('animations').where('alsoInModelIds', 'array-contains', copy.id).get()).docs) {
        const ids = ((a.get('alsoInModelIds') as string[] | undefined) ?? []).filter((m) => m !== copy.id);
        if (a.get('sourceModelId') !== keep.id && !ids.includes(keep.id)) ids.push(keep.id);
        await a.ref.update({ alsoInModelIds: ids });
      }
      if (copy.favorite) await db.collection('models').doc(keep.id).update({ favorite: true });
      await moveReviews('modelId', copy.id, keep.id);
      await deleteKeyed('effectTracks', 'modelId', copy.id);
      await db.collection('contactPoints').doc(copy.id).delete();
      await db.collection('models').doc(copy.id).delete();
      done.push(`модель «${copy.name}» ${copy.id} → ${keep.id}`);
    }
  }

  // A verdict moved onto a published pair can change the catalog.
  if (catalogTouched) {
    const meta = db.collection('meta').doc('catalog');
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(meta);
      tx.set(meta, { version: ((snap.get('version') as number | undefined) ?? 0) + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    });
  }
  return done;
}

/**
 * What the worker runs after each job. More than `maxDrops` at once is not
 * routine — a bug or a mass re-upload — so it is reported and left to
 * `npm run dedup`, never applied unattended.
 */
export async function sweepDuplicates(
  db: Firestore,
  log: (message: string) => void,
  maxDrops = 20,
): Promise<number> {
  const plan = await planAllDuplicates(db);
  if (plan.drops === 0) return 0;
  if (plan.drops > maxDrops) {
    log(`[dedup] дублей ${plan.drops} — больше ${maxDrops} за раз, сам не трогаю: проверьте npm run dedup`);
    return 0;
  }
  const done = await applyDuplicatePlan(db, plan);
  for (const line of done) log(`[dedup] удалён полный дубль: ${line}`);
  return done.length;
}
