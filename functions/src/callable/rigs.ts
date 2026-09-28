/**
 * `saveRig` — creating a rig and editing its bone list (04 §4.6, 06 §6.1).
 *
 * A callable rather than a direct Firestore write, because the edit has to be
 * checked against every entity that references the rig, and a client cannot be
 * trusted to have looked at all of them.
 */

import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { Timestamp, getFirestore } from 'firebase-admin/firestore';

import {
  newId,
  newRigDoc,
  parseBoneList,
  recheckBones,
  rigEditImpact,
  type AnimationDoc,
  type ModelDoc,
  type RigDoc,
} from '@holo/shared';

import { COLLECTIONS } from '../lib/collections';

function requireOperator(auth: { uid: string } | undefined): string {
  if (!auth?.uid) throw new HttpsError('unauthenticated', 'Требуется вход оператора.');
  return auth.uid;
}

interface SaveRigRequest {
  /** Absent to create a new rig. */
  rigId?: string;
  name: string;
  description?: string;
  /** One bone per line, as the operator pasted it. */
  boneNames: string[];
  rootBone: string;
}

export const saveRig = onCall<SaveRigRequest>({ timeoutSeconds: 60 }, async (request) => {
  requireOperator(request.auth);

  const data = request.data ?? ({} as SaveRigRequest);
  const boneNames = parseBoneList((data.boneNames ?? []).join('\n'));

  if (!data.name?.trim()) throw new HttpsError('invalid-argument', 'Не задано название рига.');
  if (boneNames.length === 0) throw new HttpsError('invalid-argument', 'Список костей пуст.');
  if (!data.rootBone || !boneNames.includes(data.rootBone)) {
    throw new HttpsError(
      'invalid-argument',
      `Корневая кость «${data.rootBone ?? ''}» не входит в список костей.`,
    );
  }

  const db = getFirestore();
  const now = Timestamp.now();

  if (!data.rigId) {
    const rigId = newId('rigs');
    await db.collection(COLLECTIONS.rigs).doc(rigId).set(
      newRigDoc(
        {
          name: data.name.trim(),
          description: data.description ?? '',
          boneNames,
          rootBone: data.rootBone,
        },
        now,
      ),
    );
    return { rigId, boneCount: boneNames.length, breaks: [], warns: [] };
  }

  const ref = db.collection(COLLECTIONS.rigs).doc(data.rigId);
  const snapshot = await ref.get();
  if (!snapshot.exists) throw new HttpsError('not-found', `Нет такого рига: ${data.rigId}`);

  const rig: RigDoc = { ...(snapshot.data() as RigDoc), id: snapshot.id };

  const [models, animations] = await Promise.all([
    db.collection(COLLECTIONS.models).where('rigId', '==', rig.id).get(),
    db.collection(COLLECTIONS.animations).where('rigId', '==', rig.id).get(),
  ]);

  const impact = rigEditImpact({
    rig,
    nextBoneNames: boneNames,
    models: models.docs.map((doc) => ({ ...(doc.data() as ModelDoc), id: doc.id })),
    animations: animations.docs.map((doc) => ({ ...(doc.data() as AnimationDoc), id: doc.id })),
  });

  if (impact.breaks.length > 0) {
    // 04 §4.6 — rejected with the list, so the operator can see what to fix
    // rather than guess which entity objected.
    throw new HttpsError(
      'failed-precondition',
      `Изменение сломает опубликованные записи: ${impact.breaks
        .map((entry) => `${entry.name} (${entry.bones.join(', ')})`)
        .join('; ')}.`,
      { breaks: impact.breaks },
    );
  }

  const nextRig: RigDoc = { ...rig, boneNames, rootBone: data.rootBone };
  const batch = db.batch();
  batch.update(ref, {
    name: data.name.trim(),
    description: data.description ?? rig.description,
    boneNames,
    rootBone: data.rootBone,
    updatedAt: now,
  });
  // Every record on this rig gets its bone checks redone against the new
  // bone list, in the same write (04 §4.6): `warns` below is what the
  // operator is told, and this is what the records then say.
  for (const [kind, result] of [
    ['models', models],
    ['animations', animations],
  ] as const) {
    for (const doc of result.docs) {
      const entity = doc.data() as ModelDoc | AnimationDoc;
      batch.update(doc.ref, {
        validation: recheckBones(entity.validation, kind, nextRig, entity.metadata?.boneNames ?? null, now),
      });
    }
  }
  await batch.commit();

  return {
    rigId: rig.id,
    boneCount: boneNames.length,
    breaks: [],
    // Drafts that would start failing: the operator's problem to fix, not a
    // reason to refuse the edit — nothing on a phone depends on a draft.
    warns: impact.warns,
  };
});
