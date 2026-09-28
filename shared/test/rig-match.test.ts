/**
 * 04 §4.6 — a rigged file is matched to the rig it already is. Found
 * 2026-09-28: a Rigify character arrived with 222 bones, had no rig, and the
 * only one on offer was the 5-bone sample, which failed BONES_MISSING.
 */
import { describe, expect, it } from 'vitest';

import { commandsForClips, findRigFor, likelyRootBone, rigFromBones } from '../src/rig-match';
import { aRig } from './support/fixtures';

const SAMPLE = aRig({ id: 'rig_sample', boneNames: ['Hips', 'Spine', 'Chest', 'Neck', 'Head'] });
const RIGIFY_BONES = ['root', 'hips', 'chest', 'neck', 'head', 'DEF-spine', 'MCH-torso.parent'];
const RIGIFY = aRig({ id: 'rig_rigify', boneNames: RIGIFY_BONES, rootBone: 'root' });
const MIXAMO = aRig({
  id: 'rig_mixamo',
  boneNames: ['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:Head', 'mixamorig:LeftHand'],
  rootBone: 'mixamorig:Hips',
});

describe('findRigFor — a model', () => {
  it('matches the rig with exactly its bones, in any order', () => {
    expect(findRigFor('models', [...RIGIFY_BONES].reverse(), [SAMPLE, RIGIFY, MIXAMO])?.id).toBe('rig_rigify');
  });

  // The sample's five names inside a bigger skeleton pass BONES_MISSING but
  // are not the same skeleton.
  it('does not settle for a rig that is only part of its skeleton', () => {
    expect(findRigFor('models', [...SAMPLE.boneNames, 'LeftHand', 'RightHand'], [SAMPLE])).toBeNull();
  });

  it('matches nothing when no rig has its bones', () => {
    expect(findRigFor('models', RIGIFY_BONES, [SAMPLE, MIXAMO])).toBeNull();
    expect(findRigFor('models', [], [SAMPLE])).toBeNull();
  });
});

describe('findRigFor — an animation', () => {
  // An animation file names only the bones it moves.
  it('matches a rig that has every bone it moves', () => {
    expect(findRigFor('animations', ['mixamorig:Spine', 'mixamorig:Head'], [SAMPLE, MIXAMO])?.id).toBe(
      'rig_mixamo',
    );
  });

  it('prefers the most specific of several rigs that fit', () => {
    const bigger = aRig({ id: 'rig_big', boneNames: [...MIXAMO.boneNames, 'mixamorig:Tail'] });
    expect(findRigFor('animations', ['mixamorig:Head'], [bigger, MIXAMO])?.id).toBe('rig_mixamo');
  });

  it('matches nothing when one moved bone is in no rig', () => {
    expect(findRigFor('animations', ['mixamorig:Head', 'Tail'], [MIXAMO])).toBeNull();
  });
});

describe('likelyRootBone', () => {
  it.each([
    [['MCH-foot_ik.parent.L', 'root', 'hips'], 'root'],
    [['mixamorig:Spine', 'mixamorig:Hips'], 'mixamorig:Hips'],
    [['Spine', 'Hips'], 'Hips'],
    [['A', 'B'], 'A'],
  ])('%j -> %s', (bones, root) => {
    expect(likelyRootBone(bones)).toBe(root);
  });
});

describe('rigFromBones', () => {
  it('takes the file\'s own root when it has one', () => {
    const rig = rigFromBones('ARBlonde_rigged', RIGIFY_BONES, 'root');
    expect(rig).toMatchObject({ boneNames: RIGIFY_BONES, rootBone: 'root' });
    expect(rig.name).toContain('ARBlonde_rigged');
  });

  it('guesses the root when the file did not say, or said something not in the list', () => {
    expect(rigFromBones('m', ['mixamorig:Spine', 'mixamorig:Hips'], null).rootBone).toBe('mixamorig:Hips');
    expect(rigFromBones('m', ['Spine', 'Hips'], 'Nope').rootBone).toBe('Hips');
  });
});

describe('commandsForClips', () => {
  it('derives a command from each clip name', () => {
    expect([...commandsForClips(['Idle', 'Walk_InPlace'], new Set())]).toEqual([
      ['Idle', 'idle'],
      ['Walk_InPlace', 'walk_inplace'],
    ]);
  });

  // 03 §3.5 invariant 3: one command per rig among published animations.
  it('steps around commands already on the rig, and around each other', () => {
    expect([...commandsForClips(['Idle', 'mixamo.com', 'mixamo.com '], new Set(['idle']))]).toEqual([
      ['Idle', 'idle_2'],
      ['mixamo.com', 'mixamo_com'],
      ['mixamo.com ', 'mixamo_com_2'],
    ]);
  });
});
