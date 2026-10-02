/**
 * What a converted file says about itself, acted on (04 §4.6, 11 §11.7).
 *
 * A rigged file carries its skeleton, and a model file often carries a clip
 * library. Until 2026-09-28 both were the operator's to re-enter: pick a rig
 * by hand — the 5-bone sample failed a 222-bone character — and extract the
 * clips from a panel few found. Now a converted record without a rig gets the
 * rig that already is its skeleton, or one made from it; and a model's clips
 * become animation drafts on that rig, where every model with the same
 * skeleton can play them.
 */

import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';

import {
  commandsForClips,
  findRigFor,
  formatsForKind,
  newAnimationDoc,
  newId,
  newRigDoc,
  rigFromBones,
  standardSkeletonFor,
  type AnimationDoc,
  type EntityKind,
  type GlbInspection,
  type RigDoc,
  type RuntimeFormat,
  type Stored,
} from '@holo/shared';

import { CONVERSION_JOBS, queuedJob } from './queue';

export interface RigChoice {
  /** The rig the file is validated against, or `null`. */
  rig: RigDoc | null;
  /** Set when the record had no rig and this one was chosen or made for it. */
  adopt: { rigId: string; created: Stored<RigDoc> | null } | null;
}

async function allRigs(db: Firestore): Promise<RigDoc[]> {
  const snapshot = await db.collection('rigs').get();
  return snapshot.docs.map((doc) => ({ ...(doc.data() as RigDoc), id: doc.id }));
}

/**
 * The record's own rig when it has one; otherwise the rig its skeleton
 * matches (`findRigFor`), or — for a skinned model — a new rig made from it.
 * Nothing is written here: a new rig is created in the same transaction that
 * writes the draft, so a superseded upload leaves no orphan rig behind.
 */
export async function chooseRig(
  db: Firestore,
  kind: EntityKind,
  entityName: string,
  currentRigId: string | null,
  inspection: GlbInspection | null,
): Promise<RigChoice> {
  if (currentRigId) {
    const snapshot = await db.collection('rigs').doc(currentRigId).get();
    return {
      rig: snapshot.exists ? { ...(snapshot.data() as RigDoc), id: snapshot.id } : null,
      adopt: null,
    };
  }
  if (!inspection || inspection.boneNames.length === 0) return { rig: null, adopt: null };

  const rigs = await allRigs(db);

  // Mixamo, UE5: one rig per standard skeleton, whatever extra bones a
  // character brings (standard-skeletons.ts) — and before an exact match, or
  // a rig made earlier from one Mixamo character splits the standard in two
  // (it did: «Скелет «Maria…»» and «Mixamo», the same 62 bones, 2026-09-28).
  const standard = standardSkeletonFor(kind, inspection.boneNames);
  if (standard) {
    const existing = rigs.find((rig) => rig.id === standard.rigId);
    if (existing) return { rig: existing, adopt: { rigId: existing.id, created: null } };
    const created = newRigDoc(standard.rig, Timestamp.now());
    return { rig: { ...created, id: standard.rigId }, adopt: { rigId: standard.rigId, created } };
  }

  const match = findRigFor(kind, inspection.boneNames, rigs);
  if (match) return { rig: match, adopt: { rigId: match.id, created: null } };

  if (kind !== 'models' || !inspection.hasSkin) return { rig: null, adopt: null };

  const id = newId('rigs');
  const created = newRigDoc(
    rigFromBones(entityName, inspection.boneNames, inspection.rootBone ?? null),
    Timestamp.now(),
  );
  return { rig: { ...created, id }, adopt: { rigId: id, created } };
}

/**
 * Every clip embedded in a model, as an animation draft on the model's rig
 * (11 §11.7). The first conversion creates them; a later one — a new upload of
 * the model — re-extracts into the same records, so there is one `Idle` per
 * model, not one per upload. An operator's name and command are kept.
 *
 * @returns the number of clips queued.
 */
export async function extractEmbeddedClips(
  db: Firestore,
  model: { id: string; rigId: string | null; canonicalPath: string },
  clipNames: readonly string[],
  formats: readonly RuntimeFormat[],
  /** Each clip's content hash (clip-hash.ts); a clip the library has is linked, not extracted. */
  hashes: ReadonlyMap<string, string> = new Map(),
): Promise<number> {
  if (clipNames.length === 0) return 0;
  const now = Timestamp.now();

  const linked = await db.collection('animations').where('sourceModelId', '==', model.id).get();
  const byClip = new Map(linked.docs.map((doc) => [doc.get('sourceClipName') as string, doc]));

  // Clips the library already has, by hash (decision 0032): this model is
  // linked to them, and no record or Blender run is spent on a copy. Only a
  // clip the model has no record of its own for — a re-upload keeps its own.
  const existingByHash = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
  for (const hash of new Set(hashes.values())) {
    const same = await db.collection('animations').where('clipHash', '==', hash).get();
    const original = same.docs.find((doc) => !doc.get('duplicateOf'));
    if (original) existingByHash.set(hash, original);
  }
  const fresh: string[] = [];
  const reuse = db.batch();
  let reused = 0;
  for (const clip of clipNames) {
    const hash = hashes.get(clip);
    const existing = hash ? existingByHash.get(hash) : undefined;
    if (existing && !byClip.has(clip)) {
      if (existing.get('sourceModelId') !== model.id) {
        reuse.update(existing.ref, { alsoInModelIds: FieldValue.arrayUnion(model.id) });
      }
      reused += 1;
      continue;
    }
    fresh.push(clip);
  }
  if (reused > 0) {
    await reuse.commit();
    console.log(`[converter] ${model.id}: клипов уже в библиотеке — ${reused}, привязаны к модели без извлечения`);
  }
  clipNames = fresh;
  if (clipNames.length === 0) return 0;

  const taken = new Set<string>();
  if (model.rigId) {
    const onRig = await db.collection('animations').where('rigId', '==', model.rigId).get();
    for (const doc of onRig.docs) taken.add(doc.get('command') as string);
  }
  const commands = commandsForClips(
    clipNames.filter((clip) => !byClip.has(clip)),
    taken,
  );

  const batch = db.batch();
  for (const clip of clipNames) {
    const uploadId = newId('jobs');
    const existing = byClip.get(clip);
    let animationId: string;

    if (existing) {
      animationId = existing.id;
      batch.update(existing.ref, {
        // Follows its model's skeleton: a model given another rig takes its
        // clips with it.
        rigId: model.rigId,
        currentUploadId: uploadId,
        validation: { status: 'pending', issues: [], checkedAt: now },
        clipHash: hashes.get(clip) ?? null,
        updatedAt: now,
      });
    } else {
      animationId = newId('animations');
      batch.set(db.collection('animations').doc(animationId), {
        ...newAnimationDoc(
          {
            name: clip,
            command: commands.get(clip) ?? '',
            rigId: model.rigId,
            source: { modelId: model.id, clipName: clip },
          },
          now,
        ),
        currentUploadId: uploadId,
        clipHash: hashes.get(clip) ?? null,
      } satisfies Stored<AnimationDoc>);
    }

    batch.set(
      db.collection(CONVERSION_JOBS).doc(newId('jobs')),
      queuedJob(
        {
          entityType: 'animations',
          entityId: animationId,
          uploadId,
          mode: 'extract_clip',
          sourcePath: model.canonicalPath,
          sourceFormat: 'glb',
          targetFormats: formatsForKind('animations', formats),
          clipName: clip,
          droppedObjects: null,
        },
        now,
      ),
    );
  }
  await batch.commit();
  return clipNames.length;
}
