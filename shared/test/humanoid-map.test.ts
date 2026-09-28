/**
 * The viewer's cross-skeleton preview (humanoid-map.ts), on the bone names of
 * the owner's packs as three.js holds them — `:` and `.` stripped.
 */
import { describe, expect, it } from 'vitest';

import { humanoidKey, mapSkeleton, normalizeBoneName } from '../src/humanoid-map';

describe('humanoidKey', () => {
  it.each([
    ['mixamorigHips', 'hips'],
    ['mixamorig:LeftForeArm', 'l_lowerarm'],
    ['pelvis', 'hips'],
    ['lowerarm_l', 'l_lowerarm'],
    ['calf_r', 'r_lowerleg'],
    ['DEF-spine', 'hips'],
    ['DEF-upper_armL', 'l_upperarm'],
    ['DEF-thighR', 'r_upperleg'],
    ['mixamorigRightHandIndex2', 'r_index2'],
    ['index_02_r', 'r_index2'],
    ['DEF-f_index02R', 'r_index2'],
  ])('%s is %s', (name, key) => {
    expect(humanoidKey(name)).toBe(key);
  });

  it('knows nothing of a bone no humanoid has', () => {
    expect(humanoidKey('mixamorigCloak1')).toBeNull();
    expect(humanoidKey('MCH-foot_ik.parent.L')).toBeNull();
  });
});

describe('mapSkeleton', () => {
  const MIXAMO = ['mixamorigHips', 'mixamorigSpine', 'mixamorigLeftArm', 'mixamorigLeftUpLeg', 'mixamorigCloak1'];
  const UE5 = ['root', 'pelvis', 'spine_01', 'upperarm_l', 'thigh_l', 'ball_leaf_l'];

  // A Mixamo walk on a UE5 mannequin: the owner's two standard skeletons.
  it('maps a UE5 mannequin onto Mixamo motion by role', () => {
    expect(Object.fromEntries(mapSkeleton(UE5, MIXAMO))).toEqual({
      pelvis: 'mixamorigHips',
      spine_01: 'mixamorigSpine',
      upperarm_l: 'mixamorigLeftArm',
      thigh_l: 'mixamorigLeftUpLeg',
    });
  });

  // Ch26 against Maria before prefix normalisation: the same skeleton.
  it('matches the same bone under a numbered Mixamo prefix by name', () => {
    expect(mapSkeleton(['mixamorig1Hips'], ['mixamorigHips']).get('mixamorig1Hips')).toBe('mixamorigHips');
  });

  it('prefers the identical name over the role', () => {
    expect(mapSkeleton(['Hips', 'pelvis'], ['pelvis', 'Hips']).get('Hips')).toBe('Hips');
  });

  it('normalises only what three.js and Mixamo change', () => {
    expect(normalizeBoneName('mixamorig:Left_Hand')).toBe('lefthand');
    expect(normalizeBoneName('DEF-upper_arm.L')).toBe('defupperarml');
  });
});
