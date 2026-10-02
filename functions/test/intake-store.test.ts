/**
 * 09 §9.2, "Stale trigger": out-of-order extraction must not overwrite newer
 * draft metadata (03 §3.4).
 *
 * Against the real emulator, because the rule lives inside a transaction and a
 * fake that did not implement transactions would be testing itself.
 *
 * Requires `npm run dev`; skipped, loudly, without it.
 */

import { Timestamp } from 'firebase-admin/firestore';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { newAnimationDoc, newModelDoc, type ConversionJobDoc, type ModelDoc } from '@holo/shared';

import { applyIntake, type IntakeDependencies } from '../src/lib/intake-store';
import { decideIntake } from '../src/lib/upload-intake';
import {
  clearCollections,
  closeTestFirestore,
  firestoreEmulatorRunning,
  testFirestore,
} from './support/emulator';

const running = await firestoreEmulatorRunning();

const MODEL_ID = 'mdl_intake_test';
const HASH = 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

describe.skipIf(!running)('applyIntake', () => {
  const db = running ? testFirestore() : (null as never);

  const deps: IntakeDependencies = {
    db,
    hashObject: async () => ({ contentHash: HASH, sizeBytes: 4096 }),
    outputFormats: ['glb'],
    now: () => Timestamp.now(),
  };

  async function seedModel(currentUploadId: string | null): Promise<void> {
    const doc = newModelDoc({ name: 'Ирис' }, Timestamp.now());
    await db.collection('models').doc(MODEL_ID).set({ ...doc, currentUploadId });
  }

  async function readModel(): Promise<ModelDoc> {
    const snapshot = await db.collection('models').doc(MODEL_ID).get();
    return snapshot.data() as ModelDoc;
  }

  async function jobs(): Promise<ConversionJobDoc[]> {
    const snapshot = await db.collection('conversionJobs').get();
    return snapshot.docs.map((doc) => ({ ...(doc.data() as ConversionJobDoc), id: doc.id }));
  }

  beforeEach(async () => {
    await clearCollections(db, ['models', 'animations', 'conversionJobs']);
  });

  afterAll(async () => {
    await clearCollections(db, ['models', 'animations', 'conversionJobs']);
    await closeTestFirestore();
  });

  describe('a source upload', () => {
    it('records the source with a server-computed hash and queues a job', async () => {
      await seedModel('up_1');
      const path = `drafts/models/${MODEL_ID}/up_1/source.blend`;

      const outcome = await applyIntake(deps, decideIntake(path, 4096), path);

      expect(outcome.applied).toBe(true);

      const model = await readModel();
      expect(model.draftFiles.source).toMatchObject({
        path,
        contentHash: HASH,
        sizeBytes: 4096,
      });

      const queued = await jobs();
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({
        entityType: 'models',
        entityId: MODEL_ID,
        uploadId: 'up_1',
        mode: 'normalize',
        sourceFormat: 'blend',
        targetFormats: ['glb'],
        status: 'queued',
        attempt: 0,
      });
      expect(outcome.jobId).toBe(queued[0]!.id);
    });

    // 11 §11.4: an animation is never produced as obj, so its job never asks.
    it('queues an animation without obj, and a model with it', async () => {
      const all: IntakeDependencies = { ...deps, outputFormats: ['glb', 'usdz', 'fbx', 'obj'] };
      await db
        .collection('animations')
        .doc('anim_intake_test')
        .set({ ...newAnimationDoc({ name: 'Сядь' }, Timestamp.now()), currentUploadId: 'up_a' });
      await seedModel('up_m');

      const animationPath = 'drafts/animations/anim_intake_test/up_a/source.fbx';
      const modelPath = `drafts/models/${MODEL_ID}/up_m/source.fbx`;
      await applyIntake(all, decideIntake(animationPath, 4096), animationPath);
      await applyIntake(all, decideIntake(modelPath, 4096), modelPath);

      const byKind = Object.fromEntries((await jobs()).map((job) => [job.entityType, job.targetFormats]));
      expect(byKind).toEqual({
        animations: ['glb', 'usdz', 'fbx'],
        models: ['glb', 'usdz', 'fbx', 'obj'],
      });
    });

    it('sets validation back to pending and clears the previous canonical', async () => {
      await seedModel('up_2');
      await db
        .collection('models')
        .doc(MODEL_ID)
        .update({
          'draftFiles.canonical': { path: 'old', sizeBytes: 1, contentHash: HASH, uploadedAt: Timestamp.now() },
          'draftFiles.outputs': { glb: { path: 'old', sizeBytes: 1, contentHash: HASH, uploadedAt: Timestamp.now() } },
          metadata: { triangleCount: 99, boneNames: [], clipNames: [], heightM: 1, textureMaxSize: null },
          validation: { status: 'ok', issues: [], checkedAt: Timestamp.now() },
        });

      const path = `drafts/models/${MODEL_ID}/up_2/source.fbx`;
      await applyIntake(deps, decideIntake(path, 100), path);

      const model = await readModel();
      // The old metadata described a file that is no longer the draft's.
      expect(model.draftFiles.canonical).toBeUndefined();
      expect(model.draftFiles.outputs).toEqual({});
      expect(model.metadata).toBeNull();
      expect(model.validation.status).toBe('pending');
    });
  });

  // Decision 0032: the same bytes behind another record are a duplicate.
  describe('a duplicate upload', () => {
    async function seedOriginal(id: string, archiveEntry: string | null): Promise<void> {
      const doc = newModelDoc({ name: 'Оригинал' }, Timestamp.now());
      await db
        .collection('models')
        .doc(id)
        .set({
          ...doc,
          currentUploadId: 'up_orig',
          archiveEntry,
          draftFiles: { source: { path: 'orig', sizeBytes: 4096, contentHash: HASH, uploadedAt: Timestamp.now() } },
        });
    }

    it('is recorded as an error naming the original, and not converted', async () => {
      await seedOriginal('mdl_original', null);
      await seedModel('up_dup');
      const path = `drafts/models/${MODEL_ID}/up_dup/source.fbx`;

      const outcome = await applyIntake(deps, decideIntake(path, 4096), path);

      expect(outcome.reason).toBe('duplicate of mdl_original');
      const model = await readModel();
      expect(model.validation.status).toBe('error');
      expect(model.validation.issues[0]).toMatchObject({ code: 'DUPLICATE' });
      expect(model.validation.issues[0]?.message).toContain('mdl_original');
      expect(model.duplicateOf).toBe('mdl_original');
      expect(await jobs()).toHaveLength(0);
    });

    // An archive of several models is one file behind several records, on purpose.
    it('is not another asset of the same archive', async () => {
      await seedOriginal('mdl_original', 'Girl');
      await seedModel('up_boy');
      await db.collection('models').doc(MODEL_ID).update({ archiveEntry: 'Boy' });
      const path = `drafts/models/${MODEL_ID}/up_boy/source.zip`;

      await applyIntake(deps, decideIntake(path, 4096), path);

      expect((await readModel()).validation.status).toBe('pending');
      expect(await jobs()).toHaveLength(1);
    });

    // A new upload into the same record is not a duplicate of itself.
    it("is not the record's own previous file", async () => {
      await seedModel('up_again');
      await db
        .collection('models')
        .doc(MODEL_ID)
        .update({ 'draftFiles.source': { path: 'old', sizeBytes: 4096, contentHash: HASH, uploadedAt: Timestamp.now() } });
      const path = `drafts/models/${MODEL_ID}/up_again/source.fbx`;

      await applyIntake(deps, decideIntake(path, 4096), path);

      expect(await jobs()).toHaveLength(1);
    });
  });

  describe('the staleness rule (03 §3.4)', () => {
    // The scenario: the operator uploads, then uploads again before the first
    // job finishes. The first upload's trigger must not touch the record.
    it('writes nothing for an upload that is no longer current', async () => {
      await seedModel('up_2');
      const stale = `drafts/models/${MODEL_ID}/up_1/source.blend`;

      const outcome = await applyIntake(deps, decideIntake(stale, 4096), stale);

      expect(outcome.applied).toBe(false);
      expect(outcome.reason).toContain('up_1');
      expect((await readModel()).draftFiles.source).toBeUndefined();
      expect(await jobs()).toEqual([]);
    });

    it('does not queue a second job for a superseded upload', async () => {
      await seedModel('up_1');
      const first = `drafts/models/${MODEL_ID}/up_1/source.blend`;
      await applyIntake(deps, decideIntake(first, 4096), first);

      // A newer upload takes over.
      await db.collection('models').doc(MODEL_ID).update({ currentUploadId: 'up_2' });
      await applyIntake(deps, decideIntake(first, 4096), first);

      expect(await jobs()).toHaveLength(1);
    });

    it('applies a thumbnail only for the current upload', async () => {
      await seedModel('up_2');
      const stale = `drafts/models/${MODEL_ID}/up_1/thumbnail.png`;
      const current = `drafts/models/${MODEL_ID}/up_2/thumbnail.png`;

      expect((await applyIntake(deps, decideIntake(stale, 1000), stale)).applied).toBe(false);
      expect((await applyIntake(deps, decideIntake(current, 1000), current)).applied).toBe(true);

      expect((await readModel()).draftFiles.thumbnail?.path).toBe(current);
    });

    it('writes nothing when the record does not exist at all', async () => {
      const path = 'drafts/models/mdl_never_created/up_1/source.blend';

      const outcome = await applyIntake(deps, decideIntake(path, 4096), path);

      expect(outcome.applied).toBe(false);
      expect(outcome.reason).toContain('no such');
    });
  });

  describe('a thumbnail', () => {
    it('is recorded without disturbing validation', async () => {
      await seedModel('up_1');
      await db
        .collection('models')
        .doc(MODEL_ID)
        .update({ validation: { status: 'warn', issues: [], checkedAt: Timestamp.now() } });

      const path = `drafts/models/${MODEL_ID}/up_1/thumbnail.png`;
      await applyIntake(deps, decideIntake(path, 500_000), path);

      const model = await readModel();
      expect(model.draftFiles.thumbnail?.contentHash).toBe(HASH);
      // A thumbnail says nothing about the geometry.
      expect(model.validation.status).toBe('warn');
      expect(await jobs()).toEqual([]);
    });
  });

  describe('a rejected upload', () => {
    it('records why, so the operator is not left staring at nothing', async () => {
      await seedModel('up_1');
      const path = `drafts/models/${MODEL_ID}/up_1/source.max`;

      const outcome = await applyIntake(deps, decideIntake(path, 4096), path);

      expect(outcome.applied).toBe(true);
      const model = await readModel();
      expect(model.validation.status).toBe('error');
      expect(model.validation.issues[0]?.code).toBe('SOURCE_FORMAT_UNSUPPORTED');
      expect(await jobs()).toEqual([]);
    });
  });
});

describe.skipIf(running)('applyIntake (skipped)', () => {
  it('needs the emulators; start them with `npm run dev`', () => {
    expect(running).toBe(false);
  });
});
