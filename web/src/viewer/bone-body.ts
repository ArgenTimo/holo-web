/**
 * A body made of the skeleton itself, for an animation file with no mesh.
 *
 * An animation GLB is an armature and its clips (04 §4.7): opened on its own,
 * the viewer showed an empty grid and the clip "played" on nothing — "без
 * базового тела анимации не видны" (the owner, 2026-09-28). Each bone gets a
 * tapered cylinder to its child, parented to the bone, so it moves as the
 * bone moves.
 */

import * as THREE from 'three';

/** @returns whether a body was added (the scene had no mesh of its own). */
export function addBoneBody(root: THREE.Object3D): boolean {
  let hasMesh = false;
  root.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) hasMesh = true;
  });
  if (hasMesh) return false;

  root.updateMatrixWorld(true);
  const material = new THREE.MeshStandardMaterial({ color: 0x8ea3b8, roughness: 0.6, metalness: 0.1 });
  const worldScale = new THREE.Vector3();
  const links: { parent: THREE.Object3D; child: THREE.Object3D }[] = [];
  root.traverse((node) => {
    for (const child of node.children) {
      // A bone's child that is itself a bone: a node that animation tracks
      // move, or that has children further down.
      // Not from the armature object itself (a child of the scene root): a
      // limb from its origin to the hips is a pole from the floor.
      if (node !== root && node.parent !== root && child.type !== 'Mesh') links.push({ parent: node, child });
    }
  });
  if (links.length === 0) return false;

  // One radius for the whole figure, from its height in the world.
  const box = new THREE.Box3();
  root.traverse((node) => box.expandByPoint(node.getWorldPosition(new THREE.Vector3())));
  const height = Math.max(box.max.y - box.min.y, 0.1);
  const radius = height * 0.018;

  for (const { parent, child } of links) {
    const local = child.position.clone();
    const length = local.length();
    if (length < 1e-6) continue;
    parent.getWorldScale(worldScale);
    const scale = Math.max(worldScale.x, 1e-6);
    const geometry = new THREE.CylinderGeometry(radius / scale * 0.7, radius / scale, length, 8);
    geometry.translate(0, length / 2, 0);
    const limb = new THREE.Mesh(geometry, material);
    limb.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), local.clone().normalize());
    limb.name = `bone-body:${parent.name}`;
    parent.add(limb);
  }
  return true;
}
