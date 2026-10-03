/**
 * A clip another model already carried becomes a link, not a second record
 * (clip-dedup.ts, decision 0032). Against the emulator, in a project of its
 * own. Skipped, loudly, without it.
 */
import { Timestamp } from 'firebase-admin/firestore';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { newAnimationDoc, type AnimationDoc } from '@holo/shared';

import { mergeDuplicateClip } from '../src/clip-dedup';
import { clearCollection, closeTestFirestore, firestoreEmulatorRunning, testFirestore } from './support/emulator';

const running = await firestoreEmulatorRunning();
const CLIP = 'sha256:c11pc11pc11pc11pc11pc11pc11pc11pc11pc11pc11pc11pc11pc11pc11pc11p';

describe.skipIf(!running)('mergeDuplicateClip', () => {
  const db = running ? testFirestore('demo-holo-web-clip-dedup') : (null as never);

  async function seed(id: string, fields: Partial<AnimationDoc> & { createdMs?: number }): Promise<void> {
    const { createdMs, ...rest } = fields;
    const now = Timestamp.fromMillis(createdMs ?? Date.now());
    await db
      .collection('animations')
      .doc(id)
      .set({ ...newAnimationDoc({ name: 'Idle', rigId: 'rig_x' }, now), ...rest });
  }
  const read = async (id: string) => (await db.collection('animations').doc(id).get()).data() as AnimationDoc | undefined;

  beforeEach(() => clearCollection(db, 'animations'));
  afterAll(async () => {
    await clearCollection(db, 'animations');
    await closeTestFirestore();
  });

  it('deletes the fresh copy and links the kept clip to its model', async () => {
    await seed('anim_kept', {
      sourceModelId: 'mdl_a',
      draftFiles: { canonical: { path: 'a', sizeBytes: 1, contentHash: CLIP, uploadedAt: Timestamp.now() } },
    });
    await seed('anim_new', { sourceModelId: 'mdl_b', currentUploadId: 'up_new' });

    const merged = await mergeDuplicateClip(db, { entityId: 'anim_new', uploadId: 'up_new' }, CLIP);

    expect(merged).toEqual({ keptId: 'anim_kept', modelId: 'mdl_b' });
    expect(await read('anim_new')).toBeUndefined();
    expect((await read('anim_kept'))?.alsoInModelIds).toEqual(['mdl_b']);
  });

  it('leaves a clip nobody else carries', async () => {
    await seed('anim_new', { sourceModelId: 'mdl_b', currentUploadId: 'up_new' });

    expect(await mergeDuplicateClip(db, { entityId: 'anim_new', uploadId: 'up_new' }, CLIP)).toBeNull();
    expect(await read('anim_new')).toBeDefined();
  });

  // A re-extraction into a record that already existed: it may carry the
  // operator's verdicts, so it is not merged away here.
  it('leaves a record that was converted before', async () => {
    const canonical = { path: 'x', sizeBytes: 1, contentHash: CLIP, uploadedAt: Timestamp.now() };
    await seed('anim_kept', { sourceModelId: 'mdl_a', draftFiles: { canonical } });
    await seed('anim_old', { sourceModelId: 'mdl_b', currentUploadId: 'up_re', draftFiles: { canonical: { ...canonical, contentHash: 'sha256:old' } } });

    expect(await mergeDuplicateClip(db, { entityId: 'anim_old', uploadId: 'up_re' }, CLIP)).toBeNull();
    expect(await read('anim_old')).toBeDefined();
  });

  it('does not link a model to its own clip twice', async () => {
    await seed('anim_kept', {
      sourceModelId: 'mdl_a',
      draftFiles: { canonical: { path: 'a', sizeBytes: 1, contentHash: CLIP, uploadedAt: Timestamp.now() } },
    });
    await seed('anim_new', { sourceModelId: 'mdl_a', currentUploadId: 'up_new' });

    await mergeDuplicateClip(db, { entityId: 'anim_new', uploadId: 'up_new' }, CLIP);

    expect((await read('anim_kept'))?.alsoInModelIds).toBeUndefined();
  });
});
