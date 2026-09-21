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
} from '@gltf-transform/core';

import type { AnimationMetadata, ModelMetadata } from '@holo/shared';

export interface GlbClip {
  name: string;
  durationS: number;
}

export interface GlbInspection {
  triangleCount: number;
  /** Skin joints if there is a skin; otherwise the nodes the clips target. */
  boneNames: string[];
  clips: GlbClip[];
  /** Bounding-box height of the whole scene, in metres. */
  heightM: number;
  /** Largest edge of any texture, or `null` when there are none. */
  textureMaxSize: number | null;
  hasSkin: boolean;
  textureCount: number;
  /**
   * Textures that point at a file instead of carrying bytes.
   *
   * In a canonical GLB this list must be empty: the converter packs every
   * image before exporting (11 §11.6). A non-empty list is `TEXTURES_MISSING`
   * and the reason a model arrives white.
   */
  missingTextures: string[];
}

export type GlbInspectionResult =
  | { ok: true; inspection: GlbInspection }
  /** The file points at texture files that are not in it (04 §4.4 `TEXTURES_MISSING`). */
  | { ok: false; reason: 'textures-missing'; missingTextures: string[]; error: string }
  /** The file is not a readable glTF binary (04 §4.4 `GLB_PARSE_FAILED`). */
  | { ok: false; reason: 'parse-failed'; error: string };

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

function collectBoneNames(doc: Document): { boneNames: string[]; hasSkin: boolean } {
  const skins = doc.getRoot().listSkins();

  if (skins.length > 0) {
    // Order matters as little here as it does in the rig, but duplicates would
    // make BONES_MISSING report the same bone twice.
    const names = new Set<string>();
    for (const skin of skins) {
      for (const joint of skin.listJoints()) names.add(joint.getName());
    }
    return { boneNames: [...names], hasSkin: true };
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
  return { boneNames: [...names], hasSkin: false };
}

/**
 * Keyframe times are stored as 32-bit floats, in glTF and in what Blender
 * writes, so a 2.4 s clip reads back as 2.4000000953674316. Rounding to
 * milliseconds keeps `duration_s` on the wire (05 §5.2) readable and stops a
 * re-export of identical animation data from changing the catalog. Nothing
 * needs a clip length to better than a millisecond.
 */
function roundDuration(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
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
    return { name: animation.getName(), durationS: roundDuration(durationS) };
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

function sceneHeightM(doc: Document): number {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  if (!scene) return 0;

  const bounds = getBounds(scene);
  const height = bounds.max[1] - bounds.min[1];
  return Number.isFinite(height) ? height : 0;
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
    doc = await new NodeIO().readBinary(bytes);
  } catch (error) {
    return {
      ok: false,
      reason: 'parse-failed',
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const { boneNames, hasSkin } = collectBoneNames(doc);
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
  };
}

export function toAnimationMetadata(inspection: GlbInspection): AnimationMetadata {
  return {
    clips: inspection.clips.map((clip) => ({ name: clip.name, durationS: clip.durationS })),
    boneNames: [...inspection.boneNames],
  };
}
