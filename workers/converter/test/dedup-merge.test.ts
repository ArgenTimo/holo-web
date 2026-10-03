/**
 * Full duplicates merged after each job (dedup-merge.ts, decision 0032).
 * Against the emulator, in a project of its own. Skipped, loudly, without it.
 */
import { Timestamp } from 'firebase-admin/firestore';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { newAnimationDoc, newModelDoc, reviewId } from '@holo/shared';

import { sweepDuplicates } from '../src/dedup-merge';
import { clearCollection, closeTestFirestore, firestoreEmulatorRunning, testFirestore } from './support/emulator';

const running = await firestoreEmulatorRunning();
const COLLECTIONS = ['models', 'animations', 'animationReviews', 'effectTracks', 'contactPoints', 'meta'];

describe.skipIf(!running)('sweepDuplicates', () => {
  const db = running ? testFirestore('demo-holo-web-dedup-merge') : (null as never);
  const at = (ms: number) => Timestamp.fromMillis(ms);
  const source = (hash: string) => ({ path: 'p', sizeBytes: 1, contentHash: hash, uploadedAt: at(1) });
  const exists = async (c: string, id: string) => (await db.collection(c).doc(id).get()).exists;

  beforeEach(async () => {
    for (const c of COLLECTIONS) await clearCollection(db, c);
  });
  afterAll(async () => {
    for (const c of COLLECTIONS) await clearCollection(db, c);
    await closeTestFirestore();
  });

  it('removes a model uploaded twice and moves its verdicts and clips to the original', async () => {
    await db.collection('models').doc('mdl_old').set({ ...newModelDoc({ name: 'A' }, at(1000)), draftFiles: { source: source('sha256:m') } });
    await db.collection('models').doc('mdl_new').set({ ...newModelDoc({ name: 'A' }, at(2000)), draftFiles: { source: source('sha256:m') } });
    await db.collection('animations').doc('anim_x').set({ ...newAnimationDoc({ name: 'Idle' }, at(1000)), sourceModelId: 'mdl_new' });
    await db.collection('animationReviews').doc(reviewId('mdl_new', 'anim_x')).set({ id: reviewId('mdl_new', 'anim_x'), modelId: 'mdl_new', animationId: 'anim_x', verdict: 'approved' });

    const log: string[] = [];
    expect(await sweepDuplicates(db, (m) => log.push(m))).toBe(1);

    expect(await exists('models', 'mdl_new')).toBe(false);
    expect((await db.collection('animations').doc('anim_x').get()).get('sourceModelId')).toBe('mdl_old');
    expect((await db.collection('animationReviews').doc(reviewId('mdl_old', 'anim_x')).get()).get('verdict')).toBe('approved');
    expect(log[0]).toContain('mdl_new');
  });

  it('merges two animations of the same clip, linking both models', async () => {
    await db.collection('animations').doc('anim_a').set({ ...newAnimationDoc({ name: 'Idle' }, at(1000)), sourceModelId: 'mdl_1', clipHash: 'sha256:c' });
    await db.collection('animations').doc('anim_b').set({ ...newAnimationDoc({ name: 'mixamo.com' }, at(2000)), sourceModelId: 'mdl_2', clipHash: 'sha256:c' });

    expect(await sweepDuplicates(db, () => undefined)).toBe(1);

    expect(await exists('animations', 'anim_b')).toBe(false);
    expect((await db.collection('animations').doc('anim_a').get()).get('alsoInModelIds')).toEqual(['mdl_2']);
  });

  it('keeps the once-published copy over a draft, and never deletes a published one', async () => {
    const was = { status: 'unpublished', version: 1 };
    await db.collection('models').doc('mdl_draft').set({ ...newModelDoc({ name: 'A' }, at(1000)), draftFiles: { source: source('sha256:p') } });
    await db.collection('models').doc('mdl_pub1').set({ ...newModelDoc({ name: 'A' }, at(2000)), draftFiles: { source: source('sha256:p') }, ...was });
    await db.collection('models').doc('mdl_pub2').set({ ...newModelDoc({ name: 'A' }, at(3000)), draftFiles: { source: source('sha256:p') }, ...was });

    expect(await sweepDuplicates(db, () => undefined)).toBe(1);

    expect(await exists('models', 'mdl_draft')).toBe(false);
    expect(await exists('models', 'mdl_pub1')).toBe(true);
    expect(await exists('models', 'mdl_pub2')).toBe(true);
  });

  it('keeps the favourite one', async () => {
    await db.collection('models').doc('mdl_old').set({ ...newModelDoc({ name: 'A' }, at(1000)), draftFiles: { source: source('sha256:f') } });
    await db.collection('models').doc('mdl_fav').set({ ...newModelDoc({ name: 'A' }, at(2000)), draftFiles: { source: source('sha256:f') }, favorite: true });

    await sweepDuplicates(db, () => undefined);

    expect(await exists('models', 'mdl_fav')).toBe(true);
    expect(await exists('models', 'mdl_old')).toBe(false);
  });

  // A bug, or a mass re-upload: not something to apply unattended.
  it('leaves a large batch for a human', async () => {
    for (let i = 0; i < 4; i += 1) {
      await db.collection('models').doc(`mdl_${i}`).set({ ...newModelDoc({ name: 'A' }, at(1000 + i)), draftFiles: { source: source('sha256:many') } });
    }
    const log: string[] = [];

    expect(await sweepDuplicates(db, (m) => log.push(m), 2)).toBe(0);

    expect((await db.collection('models').get()).size).toBe(4);
    expect(log[0]).toContain('сам не трогаю');
  });
});
