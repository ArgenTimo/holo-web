/**
 * The viewer's cross-skeleton preview (retarget.ts): a Mixamo T-pose clip on
 * a UE5 A-pose body.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { retargetClip } from '../src/viewer/retarget';

/** hips -> upper arm -> forearm -> hand, the arm pointing along `armDirection`. */
function skeleton(names: [string, string, string, string], armDirection: THREE.Vector3): THREE.Object3D {
  const root = new THREE.Object3D();
  const [hipsName, upperName, lowerName, handName] = names;
  const hips = Object.assign(new THREE.Bone(), { name: hipsName });
  hips.position.set(0, 1, 0);
  const upper = Object.assign(new THREE.Bone(), { name: upperName });
  upper.position.set(0, 0.5, 0);
  const lower = Object.assign(new THREE.Bone(), { name: lowerName });
  lower.position.copy(armDirection.clone().multiplyScalar(0.3));
  const hand = Object.assign(new THREE.Bone(), { name: handName });
  hand.position.copy(armDirection.clone().multiplyScalar(0.3));
  root.add(hips);
  hips.add(upper);
  upper.add(lower);
  lower.add(hand);
  root.updateMatrixWorld(true);
  return root;
}

const T_POSE = new THREE.Vector3(1, 0, 0);
const A_POSE = new THREE.Vector3(1, -1, 0).normalize();

function mixamo(): THREE.Object3D {
  return skeleton(['mixamorigHips', 'mixamorigLeftArm', 'mixamorigLeftForeArm', 'mixamorigLeftHand'], T_POSE);
}
function mannequin(): THREE.Object3D {
  return skeleton(['pelvis', 'upperarm_l', 'lowerarm_l', 'hand_l'], A_POSE);
}

/** The upper arm turning 90° up about Z over one second. */
function raiseArm(): THREE.AnimationClip {
  const up = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
  return new THREE.AnimationClip('Raise', 1, [
    new THREE.QuaternionKeyframeTrack('mixamorigLeftArm.quaternion', [0, 1], [0, 0, 0, 1, up.x, up.y, up.z, up.w]),
  ]);
}

function forearmDirectionAt(target: THREE.Object3D, clip: THREE.AnimationClip, time: number): THREE.Vector3 {
  const mixer = new THREE.AnimationMixer(target);
  mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1).play().clampWhenFinished = true;
  mixer.setTime(time);
  target.updateMatrixWorld(true);
  const upper = target.getObjectByName('upperarm_l')!.getWorldPosition(new THREE.Vector3());
  const lower = target.getObjectByName('lowerarm_l')!.getWorldPosition(new THREE.Vector3());
  return lower.sub(upper).normalize();
}

describe('retargetClip', () => {
  it('maps the arm by role and says how many bones it moved', () => {
    const result = retargetClip(raiseArm(), mixamo(), mannequin());
    expect(result.mapped).toBe(4);
    expect(result.total).toBe(4);
    expect(result.clip.tracks.map((t) => t.name)).toContain('upperarm_l.quaternion');
  });

  // The A-posed arm is turned onto the source's T before the motion.
  it('holds the arm out in a T at the clip\'s start, as the source does', () => {
    const target = mannequin();
    const result = retargetClip(raiseArm(), mixamo(), target);
    expect(forearmDirectionAt(target, result.clip, 0).distanceTo(T_POSE)).toBeLessThan(1e-3);
  });

  it('raises the arm the way the source raises it', () => {
    const target = mannequin();
    const result = retargetClip(raiseArm(), mixamo(), target);
    expect(forearmDirectionAt(target, result.clip, 1).distanceTo(new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-3);
  });

  it('leaves the target in its rest pose afterwards', () => {
    const target = mannequin();
    const before = target.getObjectByName('upperarm_l')!.quaternion.clone();
    retargetClip(raiseArm(), mixamo(), target);
    expect(target.getObjectByName('upperarm_l')!.quaternion.equals(before)).toBe(true);
  });
});
