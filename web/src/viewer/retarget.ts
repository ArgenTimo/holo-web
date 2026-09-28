/**
 * An animation made on one skeleton, played on another — in the viewer only.
 *
 * The phone plays an animation on a model only when their `rig_id` match
 * (05 §5.5 rule 6), and that is not changed here. The console lets the
 * operator look at any animation on any model: a Mixamo walk on the UE5
 * mannequin, a Rigify clip on a Mixamo character. Bones are matched by
 * humanoid role (`mapSkeleton`); each target bone then turns in the world as
 * its source bone turns from its own rest pose, and the hips move by the
 * source hips' motion scaled to the target's hip height.
 *
 * Rest poses differ — Mixamo stands in a T, the UE5 mannequin in an A — so a
 * limb's rest direction on the target is first turned onto the source's:
 * without it, every arm of a T-posed clip on an A-posed body hangs 45° low.
 */

import * as THREE from 'three';

import { humanoidKey, mapSkeleton } from '@holo/shared';

export interface RetargetResult {
  clip: THREE.AnimationClip;
  /** Target bones given motion, of all target bones. */
  mapped: number;
  total: number;
}

const FPS = 30;

function nodesByName(root: THREE.Object3D): Map<string, THREE.Object3D> {
  const out = new Map<string, THREE.Object3D>();
  root.traverse((node) => {
    if (node.name && !out.has(node.name)) out.set(node.name, node);
  });
  return out;
}

function worldQuaternion(node: THREE.Object3D): THREE.Quaternion {
  return node.getWorldQuaternion(new THREE.Quaternion());
}

function worldPosition(node: THREE.Object3D): THREE.Vector3 {
  return node.getWorldPosition(new THREE.Vector3());
}

/** Direction from a bone to its first child that is also mapped, in world space. */
function restDirection(bone: THREE.Object3D, isMapped: (node: THREE.Object3D) => boolean): THREE.Vector3 | null {
  const child = bone.children.find(isMapped) ?? bone.children[0];
  if (!child) return null;
  const direction = worldPosition(child).sub(worldPosition(bone));
  return direction.lengthSq() > 1e-10 ? direction.normalize() : null;
}

/**
 * @param clip       a clip whose tracks name nodes of `sourceRoot`
 * @param sourceRoot the animation file's scene, in its rest pose
 * @param targetRoot the model's scene, in its rest pose
 */
export function retargetClip(
  clip: THREE.AnimationClip,
  sourceRoot: THREE.Object3D,
  targetRoot: THREE.Object3D,
): RetargetResult {
  const targetBones: THREE.Bone[] = [];
  targetRoot.traverse((node) => {
    if ((node as THREE.Bone).isBone) targetBones.push(node as THREE.Bone);
  });

  const sources = nodesByName(sourceRoot);
  const mapping = mapSkeleton(
    targetBones.map((bone) => bone.name),
    [...sources.keys()],
  );

  sourceRoot.updateMatrixWorld(true);
  targetRoot.updateMatrixWorld(true);

  const mappedTargets = new Set(mapping.keys());
  const mappedSources = new Set(mapping.values());

  interface Pair {
    target: THREE.Bone;
    source: THREE.Object3D;
    sourceRest: THREE.Quaternion;
    targetRest: THREE.Quaternion;
    /** Turns the target's rest direction onto the source's. */
    align: THREE.Quaternion;
    restLocal: THREE.Quaternion;
    restPosition: THREE.Vector3;
  }

  const pairs: Pair[] = [];
  for (const target of targetBones) {
    const sourceName = mapping.get(target.name);
    const source = sourceName ? sources.get(sourceName) : undefined;
    if (!source) continue;

    const align = new THREE.Quaternion();
    const key = humanoidKey(target.name);
    // The hips carry the whole body's orientation; aligning them to a child
    // would tip the character over.
    if (key !== 'hips') {
      const targetDirection = restDirection(target, (node) => mappedTargets.has(node.name));
      const sourceDirection = restDirection(source, (node) => mappedSources.has(node.name));
      if (targetDirection && sourceDirection) align.setFromUnitVectors(targetDirection, sourceDirection);
    }

    pairs.push({
      target,
      source,
      sourceRest: worldQuaternion(source),
      targetRest: worldQuaternion(target),
      align,
      restLocal: target.quaternion.clone(),
      restPosition: target.position.clone(),
    });
  }

  const hips = pairs.find((pair) => humanoidKey(pair.target.name) === 'hips');
  const hipsSourceRest = hips ? worldPosition(hips.source) : null;
  const hipsTargetRest = hips ? worldPosition(hips.target) : null;
  // How much taller the target's hips stand: a step of the source is a step
  // of the target, not of a figure twice its size.
  const hipScale =
    hipsSourceRest && hipsTargetRest && Math.abs(hipsSourceRest.y) > 1e-6
      ? Math.abs(hipsTargetRest.y / hipsSourceRest.y)
      : 1;

  const mixer = new THREE.AnimationMixer(sourceRoot);
  // Once, and held at the end: looping, setTime(duration) wraps to 0 and the
  // last frame would be the first.
  mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1).play().clampWhenFinished = true;

  const frames = Math.max(2, Math.ceil(clip.duration * FPS) + 1);
  const times = new Float32Array(frames);
  const rotations = new Map(pairs.map((pair) => [pair, new Float32Array(frames * 4)]));
  const hipPositions = new Float32Array(frames * 3);

  const delta = new THREE.Quaternion();
  const world = new THREE.Quaternion();
  const parentWorld = new THREE.Quaternion();

  for (let frame = 0; frame < frames; frame += 1) {
    const time = Math.min(clip.duration, frame / FPS);
    times[frame] = time;
    mixer.setTime(time);
    sourceRoot.updateMatrixWorld(true);

    // Parents before children (traverse order), each from its parent's new pose.
    for (const pair of pairs) {
      delta.copy(worldQuaternion(pair.source)).multiply(pair.sourceRest.clone().invert());
      world.copy(delta).multiply(pair.align).multiply(pair.targetRest);
      if (pair.target.parent) pair.target.parent.getWorldQuaternion(parentWorld);
      else parentWorld.identity();
      pair.target.quaternion.copy(parentWorld.invert().multiply(world));
      pair.target.updateMatrixWorld(true);
      pair.target.quaternion.toArray(rotations.get(pair) as Float32Array, frame * 4);
    }

    if (hips && hipsSourceRest && hipsTargetRest) {
      const moved = worldPosition(hips.source).sub(hipsSourceRest).multiplyScalar(hipScale);
      const position = hipsTargetRest.clone().add(moved);
      if (hips.target.parent) hips.target.parent.worldToLocal(position);
      position.toArray(hipPositions, frame * 3);
    }
  }

  mixer.stopAllAction();
  mixer.uncacheRoot(sourceRoot);
  for (const pair of pairs) {
    pair.target.quaternion.copy(pair.restLocal);
    pair.target.position.copy(pair.restPosition);
  }
  targetRoot.updateMatrixWorld(true);

  const tracks: THREE.KeyframeTrack[] = pairs.map(
    (pair) =>
      new THREE.QuaternionKeyframeTrack(
        `${pair.target.name}.quaternion`,
        times,
        rotations.get(pair) as Float32Array,
      ),
  );
  if (hips) tracks.push(new THREE.VectorKeyframeTrack(`${hips.target.name}.position`, times, hipPositions));

  return {
    clip: new THREE.AnimationClip(clip.name, clip.duration, tracks),
    mapped: pairs.length,
    total: targetBones.length,
  };
}
