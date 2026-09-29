/**
 * The deformation analysis (shared/deformation.ts) fed from a three.js scene.
 *
 * The converter computes the same track from the files for the app
 * (decision 0027); the viewer computes it here for whatever is on screen —
 * including an animation moved across from another skeleton, which the
 * converter never sees.
 *
 * Only the sampling — posing the skeleton frame by frame — happens on the
 * page: it needs the scene, and it is quick. Skinning and comparing every
 * triangle is the slow part; that runs in a worker (deformation.worker.ts).
 */

import * as THREE from 'three';

import type { EffectClipTrack, SkinnedPrimitiveInput } from '@holo/shared';

import type { WorkerReply, WorkerRequest } from './deformation.worker';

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
    inverseBindMatrices: mesh.skeleton.boneInverses.map((matrix) => Array.from(matrix.elements)),
    bindMatrix: Array.from(mesh.bindMatrix.elements),
  };
}

/** The model's skinned meshes as the shared analyses take them. */
export function modelPrimitives(root: THREE.Object3D): SkinnedPrimitiveInput[] {
  return skinnedMeshes(root)
    .map(primitiveOf)
    .filter((p): p is SkinnedPrimitiveInput => p !== null);
}

/**
 * For the contact points (decision 0028): every mesh, a static one as a
 * primitive of the "bone" `''` — the model itself.
 */
export function contactPrimitives(root: THREE.Object3D): SkinnedPrimitiveInput[] {
  const out = modelPrimitives(root);
  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    const position = mesh.geometry.getAttribute('position');
    if (!position) return;
    const count = position.count;
    out.push({
      positions: flatten(position, 3),
      indices: mesh.geometry.index ? Uint32Array.from(mesh.geometry.index.array as ArrayLike<number>) : null,
      joints: new Uint16Array(count * 4),
      weights: Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)),
      jointNames: [''],
      inverseBindMatrices: [Array.from(new THREE.Matrix4().elements)],
      // Relative to the model's root, as in the file.
      bindMatrix: Array.from(rootInverse.clone().multiply(mesh.matrixWorld).elements),
    });
  });
  return out;
}

function bonesOf(root: THREE.Object3D): Map<string, THREE.Bone> {
  const bones = new Map<string, THREE.Bone>();
  for (const mesh of skinnedMeshes(root)) for (const bone of mesh.skeleton.bones) bones.set(bone.name, bone);
  return bones;
}

/** Every joint's world matrix at every frame of `clip`; the scene is left as found. */
function sampleClip(root: THREE.Object3D, clip: THREE.AnimationClip): { names: string[]; matrices: Float64Array } {
  const bones = bonesOf(root);
  const names = [...bones.keys()];
  const frameCount = Math.max(2, Math.floor(clip.duration * FPS + 1e-6) + 1);
  const matrices = new Float64Array(frameCount * names.length * 16);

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
    for (let frame = 0; frame < frameCount; frame += 1) {
      mixer.setTime(Math.min(frame / FPS, clip.duration));
      root.updateMatrixWorld(true);
      names.forEach((name, index) => {
        matrices.set((bones.get(name) as THREE.Bone).matrixWorld.elements, (frame * names.length + index) * 16);
      });
    }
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
  return { names, matrices };
}

/**
 * One per viewer: a worker that holds the current model's measured meshes.
 *
 * Only the newest request matters: it replaces the one in progress inside
 * the worker — otherwise a clip picked after three others waited for all
 * three (the owner saw the glitch "only on the 3rd–4th loop"). The same
 * model loaded again is not measured again.
 */
export class DeformationAnalyzer {
  private worker: Worker | null = null;
  private model: { key: string; primitives: SkinnedPrimitiveInput[] } | null = null;
  private nextId = 1;
  private pending: {
    id: number;
    resolve(track: EffectClipTrack): void;
    reject(error: Error): void;
    onProgress?(fraction: number): void;
  } | null = null;

  private start(): Worker {
    const worker = new Worker(new URL('./deformation.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      const pending = this.pending;
      if (!pending || pending.id !== reply.id) return;
      if ('progress' in reply) {
        pending.onProgress?.(reply.progress);
        return;
      }
      this.pending = null;
      if ('track' in reply) pending.resolve(reply.track);
      else pending.reject(new Error(reply.error));
    };
    if (this.model) worker.postMessage({ type: 'model', modelKey: this.model.key, primitives: this.model.primitives } satisfies WorkerRequest);
    this.worker = worker;
    return worker;
  }

  /** The model under `root`, keyed by its file: the same file is measured once. */
  setModel(root: THREE.Object3D, key: string): void {
    this.cancel();
    if (this.model?.key === key) return;
    const primitives = skinnedMeshes(root)
      .map(primitiveOf)
      .filter((p): p is SkinnedPrimitiveInput => p !== null);
    this.model = { key, primitives };
    this.worker?.postMessage({ type: 'model', modelKey: key, primitives } satisfies WorkerRequest);
  }

  /** Drops the request in flight, if any. */
  cancel(): void {
    if (!this.pending) return;
    this.pending.reject(new Error('отменено'));
    this.pending = null;
    this.worker?.postMessage({ type: 'cancel' } satisfies WorkerRequest);
  }

  analyze(root: THREE.Object3D, clip: THREE.AnimationClip, onProgress?: (fraction: number) => void): Promise<EffectClipTrack> {
    if (!this.model) return Promise.reject(new Error('модель не загружена'));
    // Superseded inside the worker by the request below; only the promise ends here.
    if (this.pending) {
      this.pending.reject(new Error('отменено'));
      this.pending = null;
    }
    const worker = this.worker ?? this.start();
    const { names, matrices } = sampleClip(root, clip);
    const id = this.nextId++;
    const result = new Promise<EffectClipTrack>((resolve, reject) => {
      this.pending = { id, resolve, reject, ...(onProgress ? { onProgress } : {}) };
    });
    worker.postMessage(
      {
        type: 'clip',
        id,
        modelKey: this.model.key,
        clip: clip.name,
        duration: clip.duration,
        fps: FPS,
        names,
        matrices,
      } satisfies WorkerRequest,
      [matrices.buffer],
    );
    return result;
  }

  dispose(): void {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }
}
