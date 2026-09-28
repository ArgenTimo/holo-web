/**
 * Reads a canonical GLB (04 §4.3).
 *
 * Everything the record knows about an asset comes from here: triangle count,
 * bone names, clips and their durations, real-world height, texture sizes. It
 * is deliberately a pure function of the bytes, so the whole of 04 §4.4 can be
 * tested against GLBs built in code rather than binaries checked into the
 * repository.
 *
 * The bytes are always the *canonical* GLB (11 §11.3), never the source and
 * never an output: one file describes every entity, whatever was uploaded.
 */

import {
  ImageUtils,
  NodeIO,
  Primitive,
  getBounds,
  type Document,
  type Node,
} from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS } from '@gltf-transform/extensions';

import { namedRootBone } from '@holo/shared';
import type {
  AnimationMetadata,
  GlbClip,
  GlbInspection,
  GlbInspectionResult,
  ModelMetadata,
} from '@holo/shared';

export type { GlbClip, GlbInspection, GlbInspectionResult };

function countTriangles(doc: Document): number {
  let triangles = 0;

  for (const mesh of doc.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      // Only triangle primitives contribute; a point cloud or a line set has
      // no triangles and reporting its vertices as such would be a lie.
      if (primitive.getMode() !== Primitive.Mode.TRIANGLES) continue;

      const indices = primitive.getIndices();
      const vertices = indices
        ? indices.getCount()
        : (primitive.getAttribute('POSITION')?.getCount() ?? 0);
      triangles += Math.floor(vertices / 3);
    }
  }

  return triangles;
}

function collectBoneNames(doc: Document): {
  boneNames: string[];
  hasSkin: boolean;
  rootBone: string | null;
} {
  const skins = doc.getRoot().listSkins();

  if (skins.length > 0) {
    // Order matters as little here as it does in the rig, but duplicates would
    // make BONES_MISSING report the same bone twice.
    const names = new Set<string>();
    const joints = new Set<Node>();
    for (const skin of skins) {
      for (const joint of skin.listJoints()) {
        names.add(joint.getName());
        joints.add(joint);
      }
    }
    // A top-level joint has no joint above it. A Rigify rig has ten: `root`,
    // and the MCH-…parent helpers it leaves unparented on purpose (found on
    // ARBlonde_rigged, 2026-09-28) — one of which, MCH-torso.parent, holds
    // more joints than `root` does. The root is the top-level joint named
    // like one (the root-motion bone the app means by `root_bone`), else the
    // one most joints hang from.
    const descendants = (joint: Node): number =>
      joint
        .listChildren()
        .filter((child) => joints.has(child))
        .reduce((sum, child) => sum + 1 + descendants(child), 0);
    const roots = [...joints]
      .filter((joint) => {
        const parent = joint.getParentNode();
        return parent === null || !joints.has(parent);
      })
      .map((joint) => ({ joint, size: descendants(joint) }))
      .sort((a, b) => b.size - a.size);
    const named = namedRootBone(roots.map((root) => root.joint.getName()));
    return {
      boneNames: [...names],
      hasSkin: true,
      rootBone: named ?? roots[0]?.joint.getName() ?? null,
    };
  }

  // An animation-only GLB has no skin. Its bones are whatever its tracks move,
  // which is exactly what has to exist in the rig (04 §4.4 BONES_MISSING).
  const names = new Set<string>();
  for (const animation of doc.getRoot().listAnimations()) {
    for (const channel of animation.listChannels()) {
      const target = channel.getTargetNode();
      if (target) names.add(target.getName());
    }
  }
  return { boneNames: [...names], hasSkin: false, rootBone: null };
}

/**
 * glTF stores keyframe times and vertex positions as 32-bit floats, so a 2.4 s
 * clip reads back as 2.4000000953674316 and a 1.2 m model as
 * 1.2000000476837158. Unrounded, that noise goes onto the wire in every
 * catalog (05 §5.2) and makes a re-export of identical data look like a change.
 *
 * Three decimals is a millisecond and a millimetre: more than anything here
 * needs, and short enough to read.
 */
function roundToMillis(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function collectClips(doc: Document): GlbClip[] {
  return doc.getRoot().listAnimations().map((animation) => {
    let durationS = 0;
    for (const sampler of animation.listSamplers()) {
      const input = sampler.getInput();
      if (!input) continue;
      // 04 §4.3: the max of the clip's input accessor. A clip's length is the
      // last keyframe time across all of its samplers.
      const max = input.getMax([])[0];
      if (typeof max === 'number' && Number.isFinite(max)) {
        durationS = Math.max(durationS, max);
      }
    }
    return { name: animation.getName(), durationS: roundToMillis(durationS) };
  });
}

function collectTextures(doc: Document): {
  textureMaxSize: number | null;
  textureCount: number;
  missingTextures: string[];
} {
  let textureMaxSize: number | null = null;
  const missingTextures: string[] = [];
  const textures = doc.getRoot().listTextures();

  for (const texture of textures) {
    const image = texture.getImage();

    if (!image || image.byteLength === 0) {
      // Named by URI where there is one: the operator needs to know which file
      // to go and find.
      missingTextures.push(texture.getURI() || texture.getName() || '(unnamed texture)');
      continue;
    }

    const size = ImageUtils.getSize(image, texture.getMimeType());
    if (size) {
      textureMaxSize = Math.max(textureMaxSize ?? 0, size[0], size[1]);
    }
  }

  return { textureMaxSize, textureCount: textures.length, missingTextures };
}

type Mat4 = number[];

/** Column-major 4×4 product `a · b`, as glTF stores matrices. */
function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += (a[k * 4 + row] as number) * (b[col * 4 + k] as number);
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

function transformY(m: Mat4, p: number[]): number {
  return (m[1] as number) * (p[0] as number) + (m[5] as number) * (p[1] as number) + (m[9] as number) * (p[2] as number) + (m[13] as number);
}

/**
 * Where a mesh's vertices are drawn, as a matrix.
 *
 * A skinned mesh is drawn by its joints, and its own node transform is
 * ignored (glTF 2.0 §3.7.3.1): at rest, every joint's world matrix times its
 * inverse bind matrix is the same bind-shape transform, so the first joint's
 * gives it. A Mixamo character's mesh node carries 0.01 while its joints
 * carry the rest; reading the node alone made a 1.75 m character 0.013 m tall
 * (2026-09-28).
 */
function drawnAt(node: Node): Mat4 {
  const skin = node.getSkin();
  const joint = skin?.listJoints()[0];
  const inverseBind = skin?.getInverseBindMatrices();
  if (skin && joint) {
    const ibm = inverseBind ? (inverseBind.getElement(0, []) as number[]) : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    return multiply(joint.getWorldMatrix() as unknown as Mat4, ibm);
  }
  return node.getWorldMatrix() as unknown as Mat4;
}

function sceneHeightM(doc: Document): number {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  if (!scene) return 0;

  if (doc.getRoot().listSkins().length === 0) {
    const bounds = getBounds(scene);
    const height = bounds.max[1] - bounds.min[1];
    return Number.isFinite(height) ? roundToMillis(height) : 0;
  }

  let low = Infinity;
  let high = -Infinity;
  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const matrix = drawnAt(node);
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      if (!position) continue;
      const min = position.getMin([]);
      const max = position.getMax([]);
      for (const x of [min[0], max[0]]) {
        for (const y of [min[1], max[1]]) {
          for (const z of [min[2], max[2]]) {
            const drawn = transformY(matrix, [x as number, y as number, z as number]);
            low = Math.min(low, drawn);
            high = Math.max(high, drawn);
          }
        }
      }
    }
  });
  const height = high - low;
  return Number.isFinite(height) ? roundToMillis(height) : 0;
}

const GLB_MAGIC = 0x46546c67; // "glTF", little-endian
const GLB_CHUNK_JSON = 0x4e4f534a; // "JSON"
const GLB_HEADER_BYTES = 12;
const GLB_CHUNK_HEADER_BYTES = 8;

/**
 * Reads the JSON chunk out of the GLB container, without resolving anything.
 *
 * Needed because a glTF parser refuses the whole file when an image points at
 * a URI it cannot fetch, and "GLB_PARSE_FAILED" is a useless thing to tell an
 * operator whose real problem is one unpacked texture (11 §11.6).
 *
 * @returns `null` when this is not a GLB container at all.
 */
function readGlbJsonChunk(bytes: Uint8Array): Record<string, unknown> | null {
  if (bytes.byteLength < GLB_HEADER_BYTES) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) return null;

  let offset = GLB_HEADER_BYTES;
  while (offset + GLB_CHUNK_HEADER_BYTES <= bytes.byteLength) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const start = offset + GLB_CHUNK_HEADER_BYTES;

    if (start + chunkLength > bytes.byteLength) return null;

    if (chunkType === GLB_CHUNK_JSON) {
      try {
        const text = new TextDecoder().decode(bytes.subarray(start, start + chunkLength));
        const parsed: unknown = JSON.parse(text);
        return typeof parsed === 'object' && parsed !== null
          ? (parsed as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    }

    offset = start + chunkLength;
  }

  return null;
}

/**
 * Images whose pixels are not in this file.
 *
 * Two shapes mean that, and both come out of an unpacked Blender export:
 *   - a `uri` pointing at a file beside the GLB, rather than a `data:` URI;
 *   - neither a `uri` nor a `bufferView`, so there is nowhere for pixels to be.
 */
function unembeddedImages(bytes: Uint8Array): string[] {
  const json = readGlbJsonChunk(bytes);
  const images = json?.['images'];
  if (!Array.isArray(images)) return [];

  const out: string[] = [];
  for (const [index, image] of images.entries()) {
    if (typeof image !== 'object' || image === null) continue;
    const { uri, bufferView, name } = image as {
      uri?: unknown;
      bufferView?: unknown;
      name?: unknown;
    };

    if (typeof uri === 'string' && uri !== '') {
      if (!uri.startsWith('data:')) out.push(uri);
      continue;
    }

    if (typeof bufferView !== 'number') {
      out.push(typeof name === 'string' && name !== '' ? name : `image ${index}`);
    }
  }
  return out;
}

/**
 * @returns `ok: false` rather than throwing, because a file that does not parse
 *          is an ordinary outcome of accepting uploads (04 §4.4
 *          `GLB_PARSE_FAILED`), not an exceptional one.
 */
export async function inspectGlb(bytes: Uint8Array): Promise<GlbInspectionResult> {
  // Checked before parsing, because the parser fails on these and its message
  // would name the wrong problem.
  const externalTextures = unembeddedImages(bytes);
  if (externalTextures.length > 0) {
    return {
      ok: false,
      reason: 'textures-missing',
      missingTextures: externalTextures,
      error: `The GLB references ${externalTextures.length} texture file(s) that are not embedded: ${externalTextures.join(', ')}`,
    };
  }

  let doc: Document;
  try {
    // Blender writes KHR_texture_transform, KHR_materials_* and friends, some
    // of them as required; a reader without them refuses the file (the Drow
    // Archer, 2026-09-28: "Missing required extension").
    doc = await new NodeIO().registerExtensions(KHRONOS_EXTENSIONS).readBinary(bytes);
  } catch (error) {
    return {
      ok: false,
      reason: 'parse-failed',
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const { boneNames, hasSkin, rootBone } = collectBoneNames(doc);
  const { textureMaxSize, textureCount, missingTextures } = collectTextures(doc);

  return {
    ok: true,
    inspection: {
      triangleCount: countTriangles(doc),
      boneNames,
      clips: collectClips(doc),
      heightM: sceneHeightM(doc),
      textureMaxSize,
      hasSkin,
      textureCount,
      missingTextures,
      rootBone,
    },
  };
}

export function toModelMetadata(inspection: GlbInspection): ModelMetadata {
  return {
    triangleCount: inspection.triangleCount,
    boneNames: [...inspection.boneNames],
    clipNames: inspection.clips.map((clip) => clip.name),
    heightM: inspection.heightM,
    textureMaxSize: inspection.textureMaxSize,
    rootBone: inspection.rootBone ?? null,
  };
}

export function toAnimationMetadata(inspection: GlbInspection): AnimationMetadata {
  return {
    clips: inspection.clips.map((clip) => ({ name: clip.name, durationS: clip.durationS })),
    boneNames: [...inspection.boneNames],
  };
}
