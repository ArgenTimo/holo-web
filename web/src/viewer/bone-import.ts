/**
 * Reading bone names out of a GLB, in the browser (06 §6.1, acceptance step 3).
 *
 * Typing fifty-eight bone names by hand is how a rig ends up disagreeing with
 * the models that use it — and that disagreement is silent at runtime
 * (04 §4.6).
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * @returns the skin's joints in order, or the nodes the clips target when the
 *          file has no skin — the same two sources the server reads (04 §4.3),
 *          so an imported list matches what validation will compare against.
 */
export async function boneNamesFromGlb(file: File): Promise<string[]> {
  const buffer = await file.arrayBuffer();
  const loader = new GLTFLoader();

  const gltf = await loader.parseAsync(buffer, '');

  const fromSkins: string[] = [];
  gltf.scene.traverse((object) => {
    const mesh = object as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.skeleton) return;
    for (const bone of mesh.skeleton.bones) {
      if (!fromSkins.includes(bone.name)) fromSkins.push(bone.name);
    }
  });

  if (fromSkins.length > 0) return fromSkins;

  const fromClips: string[] = [];
  for (const clip of gltf.animations) {
    for (const track of clip.tracks) {
      const { nodeName } = THREE.PropertyBinding.parseTrackName(track.name);
      if (nodeName && !fromClips.includes(nodeName)) fromClips.push(nodeName);
    }
  }
  return fromClips;
}
