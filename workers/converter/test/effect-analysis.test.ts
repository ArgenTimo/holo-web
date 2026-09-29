/**
 * Effect tracks from GLB files (decision 0027): the channels are bound to the
 * model by node name, as the app binds them, and sampled by hand.
 *
 * The files are built in code with glTF-Transform: a leg — a tube with a
 * thigh and a shin bone — and, as a separate file like an uploaded
 * animation, a clip that bends the knee.
 */

import { Document, NodeIO } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';

import { computeContactPoints, computeEffectTrack } from '../src/effect-analysis';

async function legGlb(): Promise<Uint8Array> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const rings = 41;
  const sides = 16;
  const positions: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  for (let r = 0; r < rings; r += 1) {
    const y = r / (rings - 1);
    const thigh = Math.min(1, Math.max(0, (y - 0.5) / 0.2 + 0.5));
    for (let s = 0; s < sides; s += 1) {
      const angle = (s / sides) * Math.PI * 2;
      positions.push(Math.cos(angle) * 0.06, y, Math.sin(angle) * 0.06);
      joints.push(0, 1, 0, 0);
      weights.push(thigh, 1 - thigh, 0, 0);
    }
  }
  const indices: number[] = [];
  for (let r = 0; r < rings - 1; r += 1) {
    for (let s = 0; s < sides; s += 1) {
      const a = r * sides + s;
      const b = r * sides + ((s + 1) % sides);
      indices.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  const accessor = (type: 'VEC3' | 'VEC4' | 'SCALAR', array: Float32Array | Uint16Array | Uint32Array) =>
    doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const primitive = doc
    .createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
    .setAttribute('JOINTS_0', accessor('VEC4', new Uint16Array(joints)))
    .setAttribute('WEIGHTS_0', accessor('VEC4', new Float32Array(weights)))
    .setIndices(accessor('SCALAR', new Uint32Array(indices)));
  const mesh = doc.createMesh('Leg').addPrimitive(primitive);

  // The thigh at the hip (y = 1, pointing down to the knee), the shin at the knee.
  const thigh = doc.createNode('mixamorig:Thigh').setTranslation([0, 1, 0]);
  const shin = doc.createNode('mixamorig:Shin').setTranslation([0, -0.5, 0]);
  thigh.addChild(shin);
  const ibm = new Float32Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 1,
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.5, 0, 1,
  ]);
  const skin = doc
    .createSkin()
    .addJoint(thigh)
    .addJoint(shin)
    .setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buffer));
  const body = doc.createNode('Leg').setMesh(mesh).setSkin(skin);
  doc.createScene().addChild(thigh).addChild(body);
  return new NodeIO().writeBinary(doc);
}

/** A separate file: its own copy of the skeleton, the shin bending by `degrees`. */
async function bendGlb(degrees: number): Promise<Uint8Array> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  // Exported with its armature object on top, as Blender does: the nodes
  // are not in the model's order, only their names match.
  const armature = doc.createNode('Armature');
  const thigh = doc.createNode('mixamorig:Thigh').setTranslation([0, 1, 0]);
  const shin = doc.createNode('mixamorig:Shin').setTranslation([0, -0.5, 0]);
  armature.addChild(thigh);
  thigh.addChild(shin);
  doc.createScene().addChild(armature);
  const half = ((degrees * Math.PI) / 180) / 2;
  const sampler = doc
    .createAnimationSampler()
    .setInput(doc.createAccessor().setType('SCALAR').setArray(new Float32Array([0, 1])).setBuffer(buffer))
    .setOutput(
      doc
        .createAccessor()
        .setType('VEC4')
        .setArray(new Float32Array([0, 0, 0, 1, Math.sin(half), 0, 0, Math.cos(half)]))
        .setBuffer(buffer),
    )
    .setInterpolation('LINEAR');
  const channel = doc.createAnimationChannel().setTargetNode(shin).setTargetPath('rotation').setSampler(sampler);
  doc.createAnimation('Kneel').addSampler(sampler).addChannel(channel);
  return new NodeIO().writeBinary(doc);
}

describe('computeEffectTrack (decision 0027)', () => {
  it('finds the knee a sharp bend breaks, in the shin bone’s space', async () => {
    const track = await computeEffectTrack({
      modelId: 'mdl_leg',
      animationId: 'anim_kneel',
      modelBytes: await legGlb(),
      animationBytes: await bendGlb(150),
    });

    expect(track).toMatchObject({ format: 'holo-effect-track', effect: 'holo_glitch', model_id: 'mdl_leg' });
    const clip = track.clips[0]!;
    expect(clip).toMatchObject({ clip: 'Kneel', duration_s: 1, fps: 15 });
    expect(clip.volumes.length).toBeGreaterThan(0);
    // Every sphere at the knee: the shin's origin, or 0.5 m down the thigh.
    for (const volume of clip.volumes) {
      const knee = volume.bone === 'mixamorig:Shin' ? [0, 0, 0] : [0, -0.5, 0];
      expect(Math.hypot(volume.center[0] - knee[0]!, volume.center[1] - knee[1]!, volume.center[2] - knee[2]!)).toBeLessThan(0.25);
      expect(volume.intensity[0]).toBe(0);
    }
    expect(Math.max(...clip.volumes.map((volume) => volume.peak))).toBeGreaterThan(0.5);
  });

  it('finds nothing when the knee barely bends', async () => {
    const track = await computeEffectTrack({
      modelId: 'mdl_leg',
      animationId: 'anim_nod',
      modelBytes: await legGlb(),
      animationBytes: await bendGlb(20),
    });
    expect(track.clips[0]!.volumes).toEqual([]);
  });
});

describe('computeContactPoints (decision 0028)', () => {
  it('spreads points over a skinned model, pinned to its bones', async () => {
    const set = await computeContactPoints('mdl_leg', await legGlb());
    expect(set.points.length / 7).toBe(1500);
    expect([...set.bones].sort()).toEqual(['mixamorig:Shin', 'mixamorig:Thigh']);
  });

  it('pins a static model\'s points to the model itself', async () => {
    const doc = new Document();
    const buffer = doc.createBuffer();
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const primitive = doc
      .createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer));
    doc.createScene().addChild(doc.createNode('Statue').setMesh(doc.createMesh('Statue').addPrimitive(primitive)));
    const set = await computeContactPoints('mdl_statue', await new NodeIO().writeBinary(doc));
    expect(set.bones).toEqual(['']);
    expect(set.points.length / 7).toBe(1500);
  });
});
