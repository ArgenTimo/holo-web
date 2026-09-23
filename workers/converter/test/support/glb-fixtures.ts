/**
 * Test GLBs, built in code.
 *
 * 04 §4.3: no binary fixtures in the repository. A checked-in `.glb` cannot be
 * reviewed, cannot be diffed, and nobody can say what is inside it a year
 * later. These builders say exactly what is inside, and a failing case is the
 * passing one with one thing changed — which is what makes the validation tests
 * mean anything.
 */

import {
  Accessor,
  Document,
  NodeIO,
  type Node as GltfNode,
} from '@gltf-transform/core';

export const DEFAULT_BONES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head'];

export interface GlbFixtureOptions {
  /** Bone names, in order. The first is the root. */
  bones?: string[];
  /** Clip name → duration in seconds. */
  clips?: Record<string, number>;
  /** A skinned mesh is what makes this a model rather than a prop. */
  skinned?: boolean;
  /** Height of the mesh's bounding box, in metres. */
  heightM?: number;
  /** Triangles in the mesh. Rounded up to a multiple of the base shape. */
  triangles?: number;
  /** Square texture edge in pixels, or `null` for no texture at all. */
  textureSize?: number | null;
  /**
   * Point the texture at a file next to the GLB instead of embedding it —
   * the shape of a `.blend` whose textures were never packed (11 §11.6).
   */
  externalTextureUri?: string;
  /** Emit meshes at all. An animation-only GLB has none (04 §4.7). */
  meshes?: boolean;
}

/** A tiny PNG, generated rather than pasted, so nothing binary is committed. */
function fakePng(size: number): Uint8Array {
  // Not a decodable PNG — only the signature and an IHDR carrying the size are
  // needed, because the pipeline reads dimensions and never decodes pixels.
  const png = new Uint8Array(33 + 12);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0); // signature
  const view = new DataView(png.buffer);
  view.setUint32(8, 13); // IHDR length
  png.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  view.setUint32(16, size); // width
  view.setUint32(20, size); // height
  png[24] = 8; // bit depth
  png[25] = 6; // colour type RGBA
  return png;
}

function buildSkeleton(doc: Document, bones: string[]): GltfNode[] {
  const nodes: GltfNode[] = [];
  let parent: GltfNode | null = null;

  bones.forEach((name, index) => {
    const node = doc.createNode(name).setTranslation([0, index === 0 ? 0 : 0.3, 0]);
    if (parent) parent.addChild(node);
    nodes.push(node);
    parent = node;
  });

  return nodes;
}

/**
 * A box, sized so its bounding box is `heightM` tall and made of `triangles`
 * triangles by subdividing along Y.
 */
function buildMeshData(heightM: number, triangles: number) {
  const segments = Math.max(1, Math.ceil(triangles / 2));
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const y = (heightM * i) / segments;
    positions.push(-0.15, y, 0, 0.15, y, 0);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }

  return { positions: new Float32Array(positions), indices: new Uint16Array(indices) };
}

export async function buildGlb(options: GlbFixtureOptions = {}): Promise<Uint8Array> {
  const {
    bones = DEFAULT_BONES,
    clips = { idle: 1.5 },
    skinned = true,
    heightM = 1.7,
    triangles = 2,
    textureSize = 512,
    externalTextureUri,
    meshes = true,
  } = options;

  const doc = new Document();
  doc.createBuffer();
  const scene = doc.createScene('Scene');

  const joints = buildSkeleton(doc, bones);
  if (joints[0]) scene.addChild(joints[0]);

  if (meshes) {
    const { positions, indices } = buildMeshData(heightM, triangles);
    const vertexCount = positions.length / 3;

    const position = doc
      .createAccessor('POSITION')
      .setType(Accessor.Type.VEC3)
      .setArray(positions);
    const index = doc.createAccessor('INDICES').setType(Accessor.Type.SCALAR).setArray(indices);

    const primitive = doc
      .createPrimitive()
      .setAttribute('POSITION', position)
      .setIndices(index);

    if (skinned) {
      // Every vertex fully weighted to the root bone: enough to make this a
      // skinned mesh, which is what NO_SKIN checks for.
      const jointsArray = new Uint16Array(vertexCount * 4);
      const weightsArray = new Float32Array(vertexCount * 4);
      for (let i = 0; i < vertexCount; i++) weightsArray[i * 4] = 1;

      primitive
        .setAttribute(
          'JOINTS_0',
          doc
            .createAccessor('JOINTS_0')
            .setType(Accessor.Type.VEC4)
            .setArray(jointsArray),
        )
        .setAttribute(
          'WEIGHTS_0',
          doc
            .createAccessor('WEIGHTS_0')
            .setType(Accessor.Type.VEC4)
            .setArray(weightsArray),
        );
    }

    if (textureSize !== null) {
      const texture = doc.createTexture('Skin').setMimeType('image/png');
      if (externalTextureUri) {
        // No image data: the GLB points at a file beside it that is not there.
        texture.setURI(externalTextureUri);
      } else {
        texture.setImage(fakePng(textureSize));
      }
      primitive.setMaterial(doc.createMaterial('Skin').setBaseColorTexture(texture));
    }

    const mesh = doc.createMesh('Body').addPrimitive(primitive);
    const meshNode = doc.createNode('Body').setMesh(mesh);

    if (skinned) {
      meshNode.setSkin(doc.createSkin('Rig').addJoint(joints[0] as GltfNode));
      const skin = meshNode.getSkin();
      for (const joint of joints.slice(1)) skin?.addJoint(joint);
    }

    scene.addChild(meshNode);
  }

  for (const [name, durationS] of Object.entries(clips)) {
    const animation = doc.createAnimation(name);
    const input = doc
      .createAccessor(`${name}.input`)
      .setType(Accessor.Type.SCALAR)
      .setArray(new Float32Array([0, durationS]));
    const output = doc
      .createAccessor(`${name}.output`)
      .setType(Accessor.Type.VEC3)
      .setArray(new Float32Array([0, 0, 0, 0, 0.1, 0]));

    const sampler = doc.createAnimationSampler().setInput(input).setOutput(output);
    animation.addSampler(sampler);

    // Target a bone, so the clip's bone names are the skeleton's bone names —
    // which is the whole basis of BONES_MISSING (04 §4.6).
    for (const joint of joints) {
      animation.addChannel(
        doc
          .createAnimationChannel()
          .setTargetNode(joint)
          .setTargetPath('translation')
          .setSampler(sampler),
      );
    }
  }

  return new NodeIO().writeBinary(doc);
}

/** A model GLB that passes every rule in 04 §4.4. */
export function aValidModelGlb(overrides: GlbFixtureOptions = {}): Promise<Uint8Array> {
  return buildGlb({ clips: {}, ...overrides });
}

/** An animation GLB: armature and clips, no meshes (04 §4.7 `animation` mode). */
export function aValidAnimationGlb(overrides: GlbFixtureOptions = {}): Promise<Uint8Array> {
  return buildGlb({ meshes: false, clips: { sit: 2.4 }, ...overrides });
}

const GLB_HEADER_BYTES = 12;
const GLB_CHUNK_HEADER_BYTES = 8;
const GLB_CHUNK_JSON = 0x4e4f534a;
const GLB_CHUNK_BIN = 0x004e4942;

/**
 * Rewrites a GLB so its texture points at a file beside it.
 *
 * `@gltf-transform/core` will not write that shape — `writeBinary` always
 * embeds — but it is exactly what Blender emits when the textures were never
 * packed, which is the failure 11 §11.6 exists for. Building the container by
 * hand is the only way to get a faithful fixture without committing a binary.
 */
export function withExternalTextureUri(glb: Uint8Array, uri: string): Uint8Array {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const chunks: { type: number; data: Uint8Array }[] = [];

  let offset = GLB_HEADER_BYTES;
  while (offset + GLB_CHUNK_HEADER_BYTES <= glb.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + GLB_CHUNK_HEADER_BYTES;
    chunks.push({ type, data: glb.subarray(start, start + length) });
    offset = start + length;
  }

  const jsonChunk = chunks.find((chunk) => chunk.type === GLB_CHUNK_JSON);
  if (!jsonChunk) throw new Error('fixture is not a GLB: no JSON chunk');

  const json = JSON.parse(new TextDecoder().decode(jsonChunk.data));
  if (!Array.isArray(json.images) || json.images.length === 0) {
    throw new Error('fixture has no images to externalise');
  }
  json.images = json.images.map((image: { name?: string }) => ({ name: image.name, uri }));

  const encoded = new TextEncoder().encode(JSON.stringify(json));
  // glTF requires each chunk to be a multiple of four bytes; JSON pads with
  // spaces, BIN with zeros.
  const padding = (4 - (encoded.byteLength % 4)) % 4;
  const jsonData = new Uint8Array(encoded.byteLength + padding);
  jsonData.set(encoded);
  jsonData.fill(0x20, encoded.byteLength);

  const bin = chunks.find((chunk) => chunk.type === GLB_CHUNK_BIN);
  const parts = bin ? [{ type: GLB_CHUNK_JSON, data: jsonData }, bin] : [{ type: GLB_CHUNK_JSON, data: jsonData }];

  const total =
    GLB_HEADER_BYTES + parts.reduce((sum, p) => sum + GLB_CHUNK_HEADER_BYTES + p.data.byteLength, 0);
  const out = new Uint8Array(total);
  const outView = new DataView(out.buffer);

  outView.setUint32(0, 0x46546c67, true); // "glTF"
  outView.setUint32(4, 2, true);
  outView.setUint32(8, total, true);

  let cursor = GLB_HEADER_BYTES;
  for (const part of parts) {
    outView.setUint32(cursor, part.data.byteLength, true);
    outView.setUint32(cursor + 4, part.type, true);
    out.set(part.data, cursor + GLB_CHUNK_HEADER_BYTES);
    cursor += GLB_CHUNK_HEADER_BYTES + part.data.byteLength;
  }

  return out;
}
