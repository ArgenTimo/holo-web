/**
 * A clip extracted from a model that another model already carried, byte for
 * byte (decision 0032): one animation record for the clip, linked to both.
 *
 * Only a record this extraction has just created is merged away — never
 * converted before, never published. One that existed already may carry the
 * operator's verdicts and choices; the dedup script handles those, moving
 * what is attached to them.
 */

import { FieldValue, type Firestore } from 'firebase-admin/firestore';

import { isDeletable, keeperOrder, type AnimationDoc, type ConversionJobDoc } from '@holo/shared';

/** @returns the animation this clip was merged into, or `null` when it is not a duplicate. */
export async function mergeDuplicateClip(
  db: Firestore,
  job: Pick<ConversionJobDoc, 'entityId' | 'uploadId'>,
  canonicalHash: string,
): Promise<{ keptId: string; modelId: string | null } | null> {
  const selfRef = db.collection('animations').doc(job.entityId);

  return db.runTransaction(async (tx) => {
    const self = await tx.get(selfRef);
    if (!self.exists) return null;
    const mine = { ...(self.data() as AnimationDoc), id: self.id };
    // Not this extraction's own fresh record: leave it to the operator.
    if (mine.currentUploadId !== job.uploadId || mine.draftFiles?.canonical || !isDeletable(mine)) return null;

    const same = await tx.get(
      db.collection('animations').where('draftFiles.canonical.contentHash', '==', canonicalHash),
    );
    const others = same.docs
      .filter((doc) => doc.id !== self.id)
      .map((doc) => ({ ...(doc.data() as AnimationDoc), id: doc.id }));
    if (others.length === 0) return null;
    const keep = [...others].sort((a, b) => keeperOrder(a, b))[0] as AnimationDoc;

    const modelId = mine.sourceModelId ?? null;
    if (modelId && modelId !== keep.sourceModelId) {
      tx.update(db.collection('animations').doc(keep.id), { alsoInModelIds: FieldValue.arrayUnion(modelId) });
    }
    tx.delete(selfRef);
    return { keptId: keep.id, modelId };
  });
}
