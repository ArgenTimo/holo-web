/**
 * Effect tracks from the files themselves (decision 0027).
 *
 * The viewer analyses what three.js is playing; the app gets this: the model's
 * canonical GLB, the animation's canonical GLB, the animation's channels
 * bound to the model's nodes *by name* — exactly as the app binds them — and
 * the same analysis (shared/deformation.ts). No three.js here, so the
 * sampling of glTF animation is done by hand: TRS per node, linear/step
 * interpolation (cubic spline read at its keyframe values), slerp for
 * rotations, world matrices down the hierarchy.
 */

import { NodeIO, type Document, type Node } from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS } from '@gltf-transform/extensions';

import {
  analyzeDeformationSteps,
  contactPoints,
  type ContactPointSet,
  compose,
  DEFORMATION_ALGORITHM,
  HOLO_GLITCH,
  identity,
  multiply,
  slerp,
  type EffectClipTrack,
  type EffectTrack,
  type Mat4,
  type SkinnedPrimitiveInput,
} from '@holo/shared';

const FPS = 15;
const TRIANGLES = 4;

async function read(bytes: Uint8Array): Promise<Document> {
  return new NodeIO().registerExtensions(KHRONOS_EXTENSIONS).readBinary(bytes);
}

/** three.js's node-name sanitising, so `mixamorig:Hips` meets `mixamorigHips`. */
function sanitized(name: string): string {
  return name.replace(/\s/g, '_').replace(/[[\]./:]/g, '');
}

function primitivesOf(doc: Document): SkinnedPrimitiveInput[] {
  const out: SkinnedPrimitiveInput[] = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    const skin = node.getSkin();
    if (!mesh || !skin) continue;
    const joints = skin.listJoints();
    const ibm = skin.getInverseBindMatrices();
    const inverseBindMatrices: Mat4[] = joints.map((_, index) =>
      ibm ? ibm.getElement(index, new Array<number>(16)) : identity(),
    );
    for (const primitive of mesh.listPrimitives()) {
      if (primitive.getMode() !== TRIANGLES) continue;
      const position = primitive.getAttribute('POSITION');
      const jointAttr = primitive.getAttribute('JOINTS_0');
      const weightAttr = primitive.getAttribute('WEIGHTS_0');
      if (!position || !jointAttr || !weightAttr) continue;
      const count = position.getCount();
      const positions = new Float32Array(count * 3);
      const jointIndices = new Uint16Array(count * 4);
      const weights = new Float32Array(count * 4);
      const p: number[] = [];
      const j: number[] = [];
      const w: number[] = [];
      for (let v = 0; v < count; v += 1) {
        positions.set(position.getElement(v, p), v * 3);
        jointIndices.set(jointAttr.getElement(v, j), v * 4);
        weights.set(weightAttr.getElement(v, w), v * 4);
      }
      const indices = primitive.getIndices();
      out.push({
        positions,
        indices: indices ? Array.from(indices.getArray() ?? []) : null,
        joints: jointIndices,
        weights,
        jointNames: joints.map((joint) => joint.getName()),
        inverseBindMatrices,
        bindMatrix: node.getWorldMatrix(),
      });
    }
  }
  return out;
}

interface Channel {
  node: Node;
  path: 'translation' | 'rotation' | 'scale';
  times: ArrayLike<number>;
  values: ArrayLike<number>;
  interpolation: string;
}

function sample(channel: Channel, time: number): number[] {
  const size = channel.path === 'rotation' ? 4 : 3;
  // CUBICSPLINE stores in-tangent, value, out-tangent per key.
  const stride = channel.interpolation === 'CUBICSPLINE' ? size * 3 : size;
  const offset = channel.interpolation === 'CUBICSPLINE' ? size : 0;
  const { times, values } = channel;
  const at = (key: number) =>
    Array.from({ length: size }, (_, k) => values[key * stride + offset + k] as number);
  const last = times.length - 1;
  if (time <= (times[0] as number)) return at(0);
  if (time >= (times[last] as number)) return at(last);
  let key = 0;
  while (key < last && (times[key + 1] as number) <= time) key += 1;
  if (channel.interpolation === 'STEP') return at(key);
  const t0 = times[key] as number;
  const t1 = times[key + 1] as number;
  const f = t1 > t0 ? (time - t0) / (t1 - t0) : 0;
  const a = at(key);
  const b = at(key + 1);
  if (channel.path === 'rotation') return slerp(a, b, f);
  return a.map((value, k) => value + ((b[k] as number) - value) * f);
}

interface Clip {
  name: string;
  duration: number;
  /** By model node. */
  channels: Map<Node, Channel[]>;
}

/** The animation file's clips, bound to the model's nodes by name. */
function clipsOf(model: Document, animation: Document): Clip[] {
  const byName = new Map<string, Node>();
  const bySanitized = new Map<string, Node>();
  for (const node of model.getRoot().listNodes()) {
    if (!byName.has(node.getName())) byName.set(node.getName(), node);
    if (!bySanitized.has(sanitized(node.getName()))) bySanitized.set(sanitized(node.getName()), node);
  }

  return animation
    .getRoot()
    .listAnimations()
    .map((clip, index) => {
      const channels = new Map<Node, Channel[]>();
      let duration = 0;
      for (const channel of clip.listChannels()) {
        const target = channel.getTargetNode();
        const path = channel.getTargetPath();
        const sampler = channel.getSampler();
        if (!target || !sampler || (path !== 'translation' && path !== 'rotation' && path !== 'scale')) continue;
        const node = byName.get(target.getName()) ?? bySanitized.get(sanitized(target.getName()));
        const input = sampler.getInput()?.getArray();
        const output = sampler.getOutput()?.getArray();
        if (!node || !input || !output || input.length === 0) continue;
        duration = Math.max(duration, input[input.length - 1] as number);
        const list = channels.get(node) ?? [];
        list.push({ node, path, times: input, values: output, interpolation: sampler.getInterpolation() });
        channels.set(node, list);
      }
      return { name: clip.getName() || `clip_${index}`, duration, channels };
    });
}

function parentsOf(model: Document): Map<Node, Node> {
  const parents = new Map<Node, Node>();
  for (const node of model.getRoot().listNodes()) {
    for (const child of node.listChildren()) parents.set(child, node);
  }
  return parents;
}

function worldMatrices(model: Document, parents: Map<Node, Node>, clip: Clip, time: number): Map<string, Mat4> {
  const worlds = new Map<Node, Float64Array>();
  const worldOf = (node: Node): Float64Array => {
    const cached = worlds.get(node);
    if (cached) return cached;
    let t: ArrayLike<number> = node.getTranslation();
    let r: ArrayLike<number> = node.getRotation();
    let s: ArrayLike<number> = node.getScale();
    for (const channel of clip.channels.get(node) ?? []) {
      const value = sample(channel, time);
      if (channel.path === 'translation') t = value;
      else if (channel.path === 'rotation') r = value;
      else s = value;
    }
    const local = compose(t, r, s);
    const parent = parents.get(node);
    const world = parent ? multiply(worldOf(parent), local) : local;
    worlds.set(node, world);
    return world;
  };
  const out = new Map<string, Mat4>();
  for (const node of model.getRoot().listNodes()) {
    if (!out.has(node.getName())) out.set(node.getName(), worldOf(node));
  }
  return out;
}

/** The holo glitch's track for one model and one animation file. */
/**
 * Meshes without a skin, as primitives of one "bone" named `''` — the model
 * itself: a static model's contact points move with the model (decision 0028).
 */
function staticPrimitivesOf(doc: Document): SkinnedPrimitiveInput[] {
  const out: SkinnedPrimitiveInput[] = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || node.getSkin()) continue;
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      if (primitive.getMode() !== TRIANGLES || !position) continue;
      const count = position.getCount();
      const positions = new Float32Array(count * 3);
      const p: number[] = [];
      for (let v = 0; v < count; v += 1) positions.set(position.getElement(v, p), v * 3);
      const indices = primitive.getIndices();
      out.push({
        positions,
        indices: indices ? Array.from(indices.getArray() ?? []) : null,
        joints: new Uint16Array(count * 4),
        weights: Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)),
        jointNames: [''],
        inverseBindMatrices: [identity()],
        bindMatrix: node.getWorldMatrix(),
      });
    }
  }
  return out;
}

/**
 * Runs an analysis a frame at a time, handing the event loop back every
 * ~50 ms. A clip can take minutes; run in one go it blocked the worker's
 * heartbeat timer, and the console reported the converter dead while it
 * was only busy (2026-10-02).
 */
async function runYielding<T>(steps: Generator<number, T, void>, shouldStop?: () => boolean): Promise<T> {
  let sliceStart = Date.now();
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (Date.now() - sliceStart >= 50) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (shouldStop?.()) throw new AnalysisInterrupted();
      sliceStart = Date.now();
    }
  }
}

/** The analysis gave way to a queued conversion; nothing is stored, it runs again later. */
export class AnalysisInterrupted extends Error {
  constructor() {
    super('analysis interrupted by a queued conversion');
    this.name = 'AnalysisInterrupted';
  }
}

/** The model's contact points for the live contact glitch (decision 0028). */
export async function computeContactPoints(modelId: string, modelBytes: Uint8Array): Promise<ContactPointSet> {
  const doc = await read(modelBytes);
  return contactPoints(modelId, [...primitivesOf(doc), ...staticPrimitivesOf(doc)]);
}

export async function computeEffectTrack(input: {
  modelId: string;
  animationId: string;
  modelBytes: Uint8Array;
  animationBytes: Uint8Array;
  /** Checked between slices: true stops with `AnalysisInterrupted`. */
  shouldStop?: () => boolean;
}): Promise<EffectTrack> {
  const model = await read(input.modelBytes);
  const animation = await read(input.animationBytes);
  const primitives = primitivesOf(model);
  const parents = parentsOf(model);

  const clips: EffectClipTrack[] = [];
  for (const clip of clipsOf(model, animation)) {
    clips.push(
      await runYielding(
        analyzeDeformationSteps(primitives, {
          clip: clip.name,
          duration: clip.duration,
          fps: FPS,
          jointWorld: (time) => worldMatrices(model, parents, clip, time),
        }),
        input.shouldStop,
      ),
    );
  }

  return {
    format: 'holo-effect-track',
    version: 1,
    effect: HOLO_GLITCH,
    algorithm: DEFORMATION_ALGORITHM,
    model_id: input.modelId,
    animation_id: input.animationId,
    clips,
  };
}
