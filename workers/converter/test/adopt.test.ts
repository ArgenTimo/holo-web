/**
 * A converted file's skeleton and clips, acted on (adopt.ts; 04 §4.6,
 * 11 §11.7). Found 2026-09-28: a rigged Rigify character with six clips
 * arrived with no rig and no animations; the only rig offered was the 5-bone
 * sample, and the clips were one select away from being noticed.
 *
 * Against the emulator, in a project of its own. Skipped, loudly, without it.
 */
import { Timestamp } from 'firebase-admin/firestore';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { STANDARD_SKELETONS, newRigDoc, type AnimationDoc, type GlbInspection } from '@holo/shared';

import { chooseRig, extractEmbeddedClips } from '../src/adopt';
import { CONVERSION_JOBS } from '../src/queue';
import {
  clearCollection,
  closeTestFirestore,
  firestoreEmulatorRunning,
  testFirestore,
} from './support/emulator';

const running = await firestoreEmulatorRunning();

const RIGIFY = ['root', 'hips', 'chest', 'head', 'DEF-spine'];

function inspection(overrides: Partial<GlbInspection> = {}): GlbInspection {
  return {
    triangleCount: 65_000,
    boneNames: RIGIFY,
    clips: [
      { name: 'Idle', durationS: 4 },
      { name: 'Walk_InPlace', durationS: 1 },
    ],
    heightM: 1.7,
    textureMaxSize: 2048,
    hasSkin: true,
    textureCount: 3,
    missingTextures: [],
    rootBone: 'root',
    ...overrides,
  };
}

describe.skipIf(!running)('adopt', () => {
  const db = running ? testFirestore('demo-holo-web-adopt') : (null as never);

  beforeEach(async () => {
    for (const name of ['rigs', 'animations', CONVERSION_JOBS]) await clearCollection(db, name);
  });

  afterAll(async () => {
    for (const name of ['rigs', 'animations', CONVERSION_JOBS]) await clearCollection(db, name);
    await closeTestFirestore();
  });

  describe('chooseRig', () => {
    it('makes a rig from a new skeleton, rooted where the file is', async () => {
      const choice = await chooseRig(db, 'models', 'ARBlonde_rigged', null, inspection());

      expect(choice.adopt?.created).toMatchObject({ boneNames: RIGIFY, rootBone: 'root' });
      expect(choice.rig?.name).toContain('ARBlonde_rigged');
      // Not written yet: that happens with the draft, in one transaction.
      expect((await db.collection('rigs').get()).size).toBe(0);
    });

    it('recognises a skeleton it already has a rig for', async () => {
      await db.collection('rigs').doc('rig_known').set(newRigDoc({ name: 'K', boneNames: RIGIFY, rootBone: 'root' }, Timestamp.now()));

      const choice = await chooseRig(db, 'models', 'Second', null, inspection());

      expect(choice.adopt).toEqual({ rigId: 'rig_known', created: null });
    });

    it('leaves a rig the operator chose alone', async () => {
      await db.collection('rigs').doc('rig_chosen').set(newRigDoc({ name: 'C', boneNames: ['Hips'], rootBone: 'Hips' }, Timestamp.now()));

      const choice = await chooseRig(db, 'models', 'M', 'rig_chosen', inspection());

      expect(choice.adopt).toBeNull();
      expect(choice.rig?.id).toBe('rig_chosen');
    });

    it('puts a character on the standard skeleton its bones make, and makes that rig once', async () => {
      const mixamo = STANDARD_SKELETONS.find((s) => s.rigId === 'rig_std_mixamo')!;
      const medea = inspection({ boneNames: [...mixamo.rig.boneNames, 'mixamorig:LeftEye'], rootBone: 'mixamorig:Hips' });

      const first = await chooseRig(db, 'models', 'Medea', null, medea);
      expect(first.adopt).toMatchObject({ rigId: 'rig_std_mixamo' });
      expect(first.adopt?.created?.name).toBe('Mixamo');

      await db.collection('rigs').doc('rig_std_mixamo').set(first.adopt!.created!);
      const second = await chooseRig(db, 'models', 'Pirate', null, medea);
      expect(second.adopt).toEqual({ rigId: 'rig_std_mixamo', created: null });
    });

    // A rig the converter made from a Mixamo character before standards
    // existed has exactly the standard's bones; the standard still wins.
    it('prefers the standard rig to an older exact rig of the same bones', async () => {
      const mixamo = STANDARD_SKELETONS.find((s) => s.rigId === 'rig_std_mixamo')!;
      await db.collection('rigs').doc('rig_skeleton_maria').set(newRigDoc({ ...mixamo.rig, name: 'Скелет «Maria»' }, Timestamp.now()));

      const choice = await chooseRig(db, 'models', 'Ch26', null, inspection({ boneNames: mixamo.rig.boneNames }));

      expect(choice.adopt?.rigId).toBe('rig_std_mixamo');
    });

    // An animation file names only the bones it moves: not a skeleton.
    it('never makes a rig from an animation', async () => {
      const choice = await chooseRig(db, 'animations', 'A', null, inspection({ hasSkin: false }));
      expect(choice).toEqual({ rig: null, adopt: null });
    });
  });

  describe('extractEmbeddedClips', () => {
    const MODEL = { id: 'mdl_blonde', rigId: 'rig_x', canonicalPath: 'drafts/models/mdl_blonde/up_1/model.glb' };

    async function linked(): Promise<AnimationDoc[]> {
      const snapshot = await db.collection('animations').where('sourceModelId', '==', MODEL.id).get();
      return snapshot.docs.map((doc) => ({ ...(doc.data() as AnimationDoc), id: doc.id }));
    }

    it('makes each clip an animation draft on the model\'s rig, and queues its export', async () => {
      expect(await extractEmbeddedClips(db, MODEL, ['Idle', 'Walk_InPlace'], ['glb', 'fbx', 'obj'])).toBe(2);

      const animations = await linked();
      expect(animations.map((a) => [a.sourceClipName, a.command, a.rigId, a.status]).sort()).toEqual([
        ['Idle', 'idle', 'rig_x', 'draft'],
        ['Walk_InPlace', 'walk_inplace', 'rig_x', 'draft'],
      ]);

      const jobs = (await db.collection(CONVERSION_JOBS).get()).docs.map((d) => d.data());
      expect(jobs).toHaveLength(2);
      expect(jobs[0]).toMatchObject({ mode: 'extract_clip', sourcePath: MODEL.canonicalPath });
      // An animation is never produced as obj (FORMATS_BY_KIND).
      expect(jobs[0]?.['targetFormats']).toEqual(['glb', 'fbx']);
    });

    // A new upload of the same model: the same records, re-extracted.
    it('re-extracts into the same records on the next upload, keeping the operator\'s edits', async () => {
      await extractEmbeddedClips(db, MODEL, ['Idle'], ['glb']);
      const [first] = await linked();
      await db.collection('animations').doc(first!.id).update({ name: 'Стоит', command: 'stand' });

      await extractEmbeddedClips(db, { ...MODEL, rigId: 'rig_y' }, ['Idle'], ['glb']);

      const after = await linked();
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ id: first!.id, name: 'Стоит', command: 'stand', rigId: 'rig_y' });
      expect(after[0]!.currentUploadId).not.toBe(first!.currentUploadId);
    });

    // Decision 0032: a clip the library has, by content hash, is linked — no
    // record, no Blender run.
    it('links a clip the library already has instead of extracting it', async () => {
      await db.collection('animations').doc('anim_known').set({ name: 'Idle', sourceModelId: 'mdl_other', clipHash: 'sha256:idle' });

      const queued = await extractEmbeddedClips(db, MODEL, ['Idle', 'Wave'], ['glb'], new Map([['Idle', 'sha256:idle'], ['Wave', 'sha256:wave']]));

      expect(queued).toBe(1);
      expect((await linked()).map((a) => [a.sourceClipName, a.clipHash])).toEqual([['Wave', 'sha256:wave']]);
      const known = (await db.collection('animations').doc('anim_known').get()).data();
      expect(known?.['alsoInModelIds']).toEqual([MODEL.id]);
      expect((await db.collection(CONVERSION_JOBS).get()).docs.map((d) => d.get('clipName'))).toEqual(['Wave']);
    });

    // Its own record for the clip stays its own, re-extracted as before.
    it('keeps re-extracting a clip the model already has a record of', async () => {
      await extractEmbeddedClips(db, MODEL, ['Idle'], ['glb'], new Map([['Idle', 'sha256:idle']]));
      expect(await extractEmbeddedClips(db, MODEL, ['Idle'], ['glb'], new Map([['Idle', 'sha256:idle']]))).toBe(1);
      expect(await linked()).toHaveLength(1);
    });

    it('steps around a command another animation on the rig already has', async () => {
      await db.collection('animations').doc('anim_other').set({ rigId: 'rig_x', command: 'idle' });

      await extractEmbeddedClips(db, MODEL, ['Idle'], ['glb']);

      expect((await linked())[0]?.command).toBe('idle_2');
    });
  });
});

describe.skipIf(running)('adopt (skipped)', () => {
  it('needs the emulators; start them with `npm run dev`', () => {
    expect(running).toBe(false);
  });
});
