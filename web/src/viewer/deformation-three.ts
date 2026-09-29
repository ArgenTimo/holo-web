/**
 * The deformation analysis (shared/deformation.ts) fed from a three.js scene.
 *
 * The converter computes the same track from the files for the app
 * (decision 0027); the viewer computes it here for whatever is on screen —
 * including an animation moved across from another skeleton, which the
 * converter never sees.
 */

import * as THREE from 'three';

import { analyzeDeformation, type EffectClipTrack, type SkinnedPrimitiveInput } from '@holo/shared';

const FPS = 15;

function skinnedMeshes(root: THREE.Object3D): THREE.SkinnedMesh[] {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) out.push(object as THREE.SkinnedMesh);
  });
  return out;
}

function flatten(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, size: number): Float32Array {
  const out = new Float32Array(attribute.count * size);
  for (let i = 0; i < attribute.count; i += 1) {
    for (let k = 0; k < size; k += 1) out[i * size + k] = attribute.getComponent(i, k);
  }
  return out;
}

function primitiveOf(mesh: THREE.SkinnedMesh): SkinnedPrimitiveInput | null {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute('position');
  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  if (!position || !skinIndex || !skinWeight) return null;
  return {
    positions: flatten(position, 3),
    indices: geometry.index ? Uint32Array.from(geometry.index.array as ArrayLike<number>) : null,
    joints: flatten(skinIndex, 4),
    weights: flatten(skinWeight, 4),
    jointNames: mesh.skeleton.bones.map((bone) => bone.name),
    inverseBindMatrices: mesh.skeleton.boneInverses.map((matrix) => matrix.elements),
    bindMatrix: mesh.bindMatrix.elements,
  };
}

/** Where `clip` breaks the model under `root`; the scene is left as found. */
export function analyzeClip(root: THREE.Object3D, clip: THREE.AnimationClip): EffectClipTrack {
  const meshes = skinnedMeshes(root);
  const primitives = meshes.map(primitiveOf).filter((p): p is SkinnedPrimitiveInput => p !== null);

  const bones = new Map<string, THREE.Bone>();
  for (const mesh of meshes) for (const bone of mesh.skeleton.bones) bones.set(bone.name, bone);

  // Sampling moves the bones; put every one back afterwards.
  const saved = [...bones.values()].map((bone) => ({
    bone,
    position: bone.position.clone(),
    quaternion: bone.quaternion.clone(),
    scale: bone.scale.clone(),
  }));

  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clip);
  // Once, held at the end: looping, setTime(duration) wraps to the first frame.
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();

  try {
    return analyzeDeformation(primitives, {
      clip: clip.name,
      duration: clip.duration,
      fps: FPS,
      jointWorld(time) {
        mixer.setTime(time);
        root.updateMatrixWorld(true);
        const out = new Map<string, number[]>();
        for (const [name, bone] of bones) out.set(name, bone.matrixWorld.elements.slice());
        return out;
      },
    });
  } finally {
    action.stop();
    mixer.uncacheRoot(root);
    for (const { bone, position, quaternion, scale } of saved) {
      bone.position.copy(position);
      bone.quaternion.copy(quaternion);
      bone.scale.copy(scale);
    }
    root.updateMatrixWorld(true);
  }
}
