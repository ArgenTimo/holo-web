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

import type { WorkerRequest } from './deformation.worker';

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

/** One per viewer: a worker that holds the current model's measured meshes. */
export class DeformationAnalyzer {
  private readonly worker = new Worker(new URL('./deformation.worker.ts', import.meta.url), { type: 'module' });
  private modelKey: string | null = null;
  private nextId = 1;
  private readonly waiting = new Map<number, { resolve(track: EffectClipTrack): void; reject(error: Error): void }>();

  constructor() {
    this.worker.onmessage = (event: MessageEvent<{ id: number; track?: EffectClipTrack; error?: string }>) => {
      const pending = this.waiting.get(event.data.id);
      if (!pending) return;
      this.waiting.delete(event.data.id);
      if (event.data.track) pending.resolve(event.data.track);
      else pending.reject(new Error(event.data.error ?? 'анализ не удался'));
    };
  }

  private post(message: WorkerRequest): void {
    this.worker.postMessage(message);
  }

  /** The model under `root`, measured once; call again when the model changes. */
  setModel(root: THREE.Object3D, key: string): void {
    this.modelKey = key;
    const primitives = skinnedMeshes(root)
      .map(primitiveOf)
      .filter((p): p is SkinnedPrimitiveInput => p !== null);
    this.post({ type: 'model', modelKey: key, primitives });
  }

  analyze(root: THREE.Object3D, clip: THREE.AnimationClip): Promise<EffectClipTrack> {
    if (!this.modelKey) return Promise.reject(new Error('модель не загружена'));
    const { names, matrices } = sampleClip(root, clip);
    const id = this.nextId++;
    const result = new Promise<EffectClipTrack>((resolve, reject) => this.waiting.set(id, { resolve, reject }));
    this.worker.postMessage(
      {
        type: 'clip',
        id,
        modelKey: this.modelKey,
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
    this.worker.terminate();
    for (const pending of this.waiting.values()) pending.reject(new Error('просмотр закрыт'));
    this.waiting.clear();
  }
}
