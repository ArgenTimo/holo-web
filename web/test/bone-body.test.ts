/**
 * An animation file on its own is shown on its skeleton (bone-body.ts).
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { addBoneBody } from '../src/viewer/bone-body';

function chain(): THREE.Object3D {
  const root = new THREE.Object3D();
  const armature = Object.assign(new THREE.Object3D(), { name: 'Armature' });
  const hips = Object.assign(new THREE.Object3D(), { name: 'Hips' });
  hips.position.set(0, 1, 0);
  const spine = Object.assign(new THREE.Object3D(), { name: 'Spine' });
  spine.position.set(0, 0.3, 0);
  const head = Object.assign(new THREE.Object3D(), { name: 'Head' });
  head.position.set(0, 0.4, 0);
  root.add(armature);
  armature.add(hips);
  hips.add(spine);
  spine.add(head);
  return root;
}

const limbs = (root: THREE.Object3D) => {
  const found: THREE.Mesh[] = [];
  root.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) found.push(node as THREE.Mesh);
  });
  return found;
};

describe('addBoneBody', () => {
  it('gives each bone a limb to its child, moving with the bone', () => {
    const root = chain();
    expect(addBoneBody(root)).toBe(true);
    const made = limbs(root);
    expect(made.map((m) => m.parent?.name).sort()).toEqual(['Hips', 'Spine']);
    // Hips -> Spine is 0.3 long, pointing up.
    const hipsLimb = made.find((m) => m.parent?.name === 'Hips')!;
    const top = new THREE.Vector3(0, 0.3, 0).applyQuaternion(hipsLimb.quaternion);
    expect(top.distanceTo(new THREE.Vector3(0, 0.3, 0))).toBeLessThan(1e-6);
  });

  it('leaves a model with a mesh of its own alone', () => {
    const root = chain();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    expect(addBoneBody(root)).toBe(false);
    expect(limbs(root)).toHaveLength(1);
  });
});
