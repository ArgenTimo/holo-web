/**
 * `publish` and `unpublish` (03 §3.3, 07 §7.1).
 *
 * Storage copies happen first; the Firestore transaction commits only after
 * they succeed (03 §3.3). A record that claims to be published while its bytes
 * are missing is worse than one that is still a draft: the first breaks the
 * phone, the second only disappoints the operator.
 */

import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { Timestamp, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

import {
  animationSnapshotOf,
  modelSnapshotOf,
  planPublish,
  publishBlockers,
  publishedFileSetOf,
  recheckBones,
  type AnimationDoc,
  type AuditDoc,
  type EntityKind,
  type ModelDoc,
  type PublishPlan,
  type RigDoc,
} from '@holo/shared';

import { COLLECTIONS, collectionFor } from '../lib/collections';
import { outputFormatsFromEnv } from '../lib/intake-store';

function requireOperator(auth: { uid: string } | undefined): string {
  if (!auth?.uid) throw new HttpsError('unauthenticated', 'Требуется вход оператора.');
  return auth.uid;
}

/**
 * Commands already held by published animations on a rig (03 §3.5 invariant 3).
 */
async function publishedCommandsOnRig(
  db: Firestore,
  rigId: string,
): Promise<Map<string, string>> {
  const snapshot = await db
    .collection(COLLECTIONS.animations)
    .where('status', '==', 'published')
    .where('rigId', '==', rigId)
    .get();

  const commands = new Map<string, string>();
  for (const doc of snapshot.docs) {
    // The published command, not the draft one: the draft may have moved on
    // (03 §3.3).
    const command = (doc.get('publishedSnapshot.command') as string | undefined) ?? '';
    if (command !== '') commands.set(command, doc.id);
  }
  return commands;
}

/** Copies the planned files. Storage first, Firestore after (03 §3.3). */
async function copyFiles(plan: PublishPlan): Promise<void> {
  const bucket = getStorage().bucket();
  const seen = new Set<string>();

  for (const copy of plan.copies) {
    // The canonical GLB appears twice, as itself and as the `glb` output.
    if (seen.has(copy.to)) continue;
    seen.add(copy.to);
    await bucket.file(copy.from).copy(bucket.file(copy.to));
  }
}

interface PublishRequest {
  kind: EntityKind;
  entityId: string;
}

export const publish = onCall<PublishRequest>({ timeoutSeconds: 300 }, async (request) => {
  const uid = requireOperator(request.auth);
  const { kind, entityId } = request.data ?? {};
  if (!kind || !entityId) {
    throw new HttpsError('invalid-argument', 'Нужны kind и entityId.');
  }

  const db = getFirestore();
  const ref = db.collection(collectionFor(kind)).doc(entityId);
  const snapshot = await ref.get();
  if (!snapshot.exists) throw new HttpsError('not-found', `Нет такой записи: ${entityId}`);

  const doc = snapshot.data() as ModelDoc & AnimationDoc;
  const requiredFormats = outputFormatsFromEnv();

  const commands =
    kind === 'animations' && doc.rigId
      ? await publishedCommandsOnRig(db, doc.rigId)
      : new Map<string, string>();

  // The last word on bones is the rig as it is now, not as it was when the
  // file was converted: a record's stored validation can predate its rig
  // (recheckBones). The phone trusts `rig_id` to mean the bones match.
  const rigSnapshot = doc.rigId ? await db.collection('rigs').doc(doc.rigId).get() : null;
  const rig = rigSnapshot?.exists ? ({ ...(rigSnapshot.data() as RigDoc), id: rigSnapshot.id }) : null;
  const validation = recheckBones(
    doc.validation,
    kind,
    rig,
    doc.metadata?.boneNames ?? null,
    Timestamp.now(),
  );

  const blockers = publishBlockers({
    kind,
    files: doc.draftFiles,
    rigId: doc.rigId,
    fileBones: doc.metadata?.boneNames ?? null,
    validation,
    requiredFormats,
    command: doc.command,
    publishedCommandsOnRig: commands,
    entityId,
  });

  if (blockers.length > 0) {
    // Every reason at once: 06 §6.3 puts the whole list in front of the
    // operator rather than one per attempt.
    throw new HttpsError(
      'failed-precondition',
      blockers.map((blocker) => blocker.message).join(' '),
      { blockers },
    );
  }

  const nextSnapshot =
    kind === 'models' ? modelSnapshotOf(doc) : animationSnapshotOf(doc);

  const plan = planPublish({
    kind,
    entityId,
    status: doc.status,
    version: doc.version,
    draftFiles: doc.draftFiles,
    publishedFiles: doc.publishedFiles,
    nextSnapshot,
    publishedSnapshot: doc.publishedSnapshot,
  });

  // Storage first. A Firestore record pointing at bytes that were never copied
  // is a broken catalog; a copy with no record is an orphan nobody serves.
  await copyFiles(plan);

  const publishedFiles = publishedFileSetOf(plan, doc.draftFiles);

  const catalogVersion = await db.runTransaction(async (tx) => {
    const metaRef = db.collection(COLLECTIONS.meta).doc('catalog');
    const meta = await tx.get(metaRef);
    const current = (meta.data()?.['version'] as number | undefined) ?? 0;
    const next = plan.catalogChanged ? current + 1 : current;
    const now = Timestamp.now();

    tx.update(ref, {
      status: 'published',
      version: plan.version,
      publishedFiles,
      publishedSnapshot: nextSnapshot,
      // 00 rule 2 — the previous version's files stay servable. Never removed.
      [`publishedVersions.v${plan.version}`]: publishedFiles,
      publishedAt: now,
      updatedAt: now,
    });

    if (plan.catalogChanged) {
      tx.set(metaRef, { version: next, updatedAt: now }, { merge: true });
    }

    const audit: Omit<AuditDoc, 'id'> = {
      action: 'publish',
      entityType: kind,
      entityId,
      version: plan.version,
      actorUid: uid,
      at: now,
    };
    tx.set(db.collection(COLLECTIONS.audit).doc(), audit);

    return next;
  });

  return {
    version: plan.version,
    contentChanged: plan.contentChanged,
    catalogVersion,
    files: plan.copies.length,
  };
});

export const unpublish = onCall<PublishRequest>({ timeoutSeconds: 60 }, async (request) => {
  const uid = requireOperator(request.auth);
  const { kind, entityId } = request.data ?? {};
  if (!kind || !entityId) {
    throw new HttpsError('invalid-argument', 'Нужны kind и entityId.');
  }

  const db = getFirestore();
  const ref = db.collection(collectionFor(kind)).doc(entityId);

  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) throw new HttpsError('not-found', `Нет такой записи: ${entityId}`);

    const doc = snapshot.data() as ModelDoc;
    if (doc.status !== 'published') {
      throw new HttpsError('failed-precondition', 'Запись не опубликована.');
    }

    const metaRef = db.collection(COLLECTIONS.meta).doc('catalog');
    const meta = await tx.get(metaRef);
    const next = ((meta.data()?.['version'] as number | undefined) ?? 0) + 1;
    const now = Timestamp.now();

    // Published files are NOT deleted: a phone mid-download must not break,
    // and a URL once issued keeps working (00 rule 2, 03 §3.3).
    tx.update(ref, { status: 'unpublished', updatedAt: now });
    tx.set(metaRef, { version: next, updatedAt: now }, { merge: true });

    const audit: Omit<AuditDoc, 'id'> = {
      action: 'unpublish',
      entityType: kind,
      entityId,
      version: doc.version,
      actorUid: uid,
      at: now,
    };
    tx.set(db.collection(COLLECTIONS.audit).doc(), audit);

    return { catalogVersion: next };
  });
});
