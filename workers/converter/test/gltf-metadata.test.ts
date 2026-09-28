/**
 * 09 §9.2 — metadata extraction on in-code fixtures.
 */
import { Document, NodeIO } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';

import type { GlbInspection } from '@holo/shared';

import { inspectGlb, toAnimationMetadata, toModelMetadata } from '../src/gltf-metadata';
import {
  DEFAULT_BONES,
  aValidAnimationGlb,
  aValidModelGlb,
  buildGlb,
  withExternalTextureUri,
} from './support/glb-fixtures';

async function inspect(bytes: Uint8Array): Promise<GlbInspection> {
  const result = await inspectGlb(bytes);
  if (!result.ok) throw new Error(`expected a parseable GLB, got: ${result.error}`);
  return result.inspection;
}

describe('inspectGlb — a model', () => {
  it('reads the skin bone names, in the rig order', async () => {
    const inspection = await inspect(await aValidModelGlb());

    expect(inspection.hasSkin).toBe(true);
    expect(inspection.boneNames).toEqual(DEFAULT_BONES);
  });

  // A rig made from the file is rooted where the file's skeleton is (04 §4.6).
  it('finds the root joint by the hierarchy, not by the order the skin lists them', async () => {
    const doc = new Document();
    doc.createBuffer();
    const armature = doc.createNode('Armature');
    const root = doc.createNode('root');
    const spine = doc.createNode('DEF-spine');
    const head = doc.createNode('head');
    armature.addChild(root);
    root.addChild(spine);
    spine.addChild(head);
    const skin = doc.createSkin().addJoint(head).addJoint(spine).addJoint(root);
    doc.createScene().addChild(armature);
    const mesh = doc.createMesh().addPrimitive(doc.createPrimitive());
    doc.createNode('Body').setMesh(mesh).setSkin(skin);

    const inspection = await inspect(await new NodeIO().writeBinary(doc));

    expect(inspection.rootBone).toBe('root');
    expect(toModelMetadata(inspection).rootBone).toBe('root');
  });

  /** Top-level joints `names`, the first with a chain of `depth` joints under it. */
  async function severalTopLevel(names: string[], deepIndex: number): Promise<GlbInspection> {
    const doc = new Document();
    doc.createBuffer();
    const armature = doc.createNode('Rig');
    const skin = doc.createSkin();
    names.forEach((name, index) => {
      const top = doc.createNode(name);
      armature.addChild(top);
      skin.addJoint(top);
      if (index === deepIndex) {
        let parent = top;
        for (let i = 0; i < 3; i += 1) {
          const child = doc.createNode(`${name}_child${i}`);
          parent.addChild(child);
          skin.addJoint(child);
          parent = child;
        }
      }
    });
    doc.createScene().addChild(armature);
    doc.createNode('Body').setMesh(doc.createMesh().addPrimitive(doc.createPrimitive())).setSkin(skin);
    return inspect(await new NodeIO().writeBinary(doc));
  }

  // Rigify leaves its MCH-…parent helpers unparented, and MCH-torso.parent
  // holds more joints than `root` (ARBlonde_rigged, 2026-09-28). The root the
  // app means is the one named so.
  it('takes the top-level joint named like a root, even when it is not the biggest', async () => {
    expect((await severalTopLevel(['MCH-torso.parent', 'root'], 0)).rootBone).toBe('root');
  });

  it('takes the top-level joint most joints hang from, when none is named like a root', async () => {
    expect((await severalTopLevel(['ctrl_helper', 'Base'], 1)).rootBone).toBe('Base');
  });

  // A Mixamo character: vertices in centimetres, the 0.01 on the armature.
  // A skinned mesh is drawn by its joints; its own node transform is ignored.
  it('measures a skinned character as its joints draw it', async () => {
    const doc = new Document();
    const buffer = doc.createBuffer();
    const armature = doc.createNode('Armature').setScale([0.01, 0.01, 0.01]);
    const hips = doc.createNode('mixamorig:Hips');
    armature.addChild(hips);
    const positions = doc
      .createAccessor()
      .setType('VEC3')
      .setArray(new Float32Array([0, 0, 0, 10, 175, 0, -10, 90, 5]))
      .setBuffer(buffer);
    const identity = doc
      .createAccessor()
      .setType('MAT4')
      .setArray(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]))
      .setBuffer(buffer);
    const skin = doc.createSkin().addJoint(hips).setInverseBindMatrices(identity);
    const mesh = doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute('POSITION', positions));
    // Unscaled mesh node: read naively, the character is 175 m tall.
    const body = doc.createNode('Body').setMesh(mesh).setSkin(skin);
    doc.createScene().addChild(armature).addChild(body);

    expect((await inspect(await new NodeIO().writeBinary(doc))).heightM).toBeCloseTo(1.75, 3);
  });

  it('reads a renamed bone as renamed — the mismatch BONES_MISSING exists for', async () => {
    const inspection = await inspect(
      await aValidModelGlb({ bones: ['Hips', 'Spine', 'Chest', 'Neck', 'Cranium'] }),
    );

    expect(inspection.boneNames).toContain('Cranium');
    expect(inspection.boneNames).not.toContain('Head');
  });

  it('reports no skin for an unskinned mesh', async () => {
    const inspection = await inspect(await aValidModelGlb({ skinned: false }));

    expect(inspection.hasSkin).toBe(false);
  });

  it('counts triangles', async () => {
    expect((await inspect(await aValidModelGlb({ triangles: 2 }))).triangleCount).toBe(2);
    expect((await inspect(await aValidModelGlb({ triangles: 500 }))).triangleCount).toBe(500);
  });

  // A unit error — centimetres exported as metres — is the thing
  // HEIGHT_IMPLAUSIBLE catches, so the height has to be read accurately.
  it.each([1.7, 0.05, 170])('reads a bounding-box height of %s m', async (heightM) => {
    const inspection = await inspect(await aValidModelGlb({ heightM }));

    expect(inspection.heightM).toBeCloseTo(heightM, 3);
  });

  // Vertex positions are 32-bit floats, so 1.2 reads back as
  // 1.2000000476837158 — and that number goes into `height_m` on the wire.
  it('rounds the height rather than exposing float noise', async () => {
    const inspection = await inspect(await aValidModelGlb({ heightM: 1.2 }));

    expect(inspection.heightM).toBe(1.2);
    expect(String(inspection.heightM)).toBe('1.2');
  });

  it('reads the largest texture dimension', async () => {
    expect((await inspect(await aValidModelGlb({ textureSize: 512 }))).textureMaxSize).toBe(512);
    expect((await inspect(await aValidModelGlb({ textureSize: 8192 }))).textureMaxSize).toBe(8192);
  });

  it('reports no texture size when there are no textures', async () => {
    const inspection = await inspect(await aValidModelGlb({ textureSize: null }));

    expect(inspection.textureMaxSize).toBeNull();
    expect(inspection.textureCount).toBe(0);
  });

  // 11 §11.6 — the silent failure that makes a model arrive white.
  //
  // A glTF parser refuses the whole file when an image points at a URI it
  // cannot fetch, so without the pre-scan this would be reported as
  // GLB_PARSE_FAILED — useless to an operator whose problem is one texture.
  it('names the texture file a GLB points at but does not carry', async () => {
    const result = await inspectGlb(
      withExternalTextureUri(await aValidModelGlb(), 'textures/skin_diffuse.png'),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('textures-missing');
    if (result.reason !== 'textures-missing') return;
    expect(result.missingTextures).toEqual(['textures/skin_diffuse.png']);
    expect(result.error).toContain('skin_diffuse.png');
  });

  // The other shape of the same problem: an image entry with nowhere for its
  // pixels to be.
  it('reports an image with neither a URI nor a buffer view', async () => {
    const result = await inspectGlb(
      await aValidModelGlb({ externalTextureUri: 'ignored-by-the-writer.png' }),
    );

    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'textures-missing') {
      throw new Error(`expected textures-missing, got ${result.ok ? 'ok' : result.reason}`);
    }
    expect(result.missingTextures).toEqual(['Skin']);
  });

  it('accepts a data URI as embedded', async () => {
    const result = await inspectGlb(
      withExternalTextureUri(await aValidModelGlb(), 'data:image/png;base64,iVBORw0KGgo='),
    );

    // The pixels are in the file, so this is not a missing texture. It may
    // still fail to parse for other reasons; what matters is the reason.
    if (!result.ok) expect(result.reason).not.toBe('textures-missing');
  });

  it('does not mistake an embedded texture for a missing one', async () => {
    const result = await inspectGlb(await aValidModelGlb());

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.inspection.missingTextures).toEqual([]);
  });

  it('lists the clips embedded in a model', async () => {
    const inspection = await inspect(
      await aValidModelGlb({ clips: { idle_breathe: 3, wave: 1.25 } }),
    );

    expect(inspection.clips.map((c) => c.name)).toEqual(['idle_breathe', 'wave']);
  });
});

describe('inspectGlb — an animation', () => {
  it('reads clip names and durations from the input accessor (04 §4.3)', async () => {
    const inspection = await inspect(
      await aValidAnimationGlb({ clips: { sit: 2.4, stand: 0.75 } }),
    );

    expect(inspection.clips).toEqual([
      { name: 'sit', durationS: 2.4 },
      { name: 'stand', durationS: 0.75 },
    ]);
  });

  // Keyframe times are 32-bit floats, so 2.4 reads back as 2.4000000953674316.
  // Unrounded, that number goes onto the wire in every catalog (05 §5.2).
  it('rounds a duration to milliseconds rather than exposing float noise', async () => {
    const inspection = await inspect(await aValidAnimationGlb({ clips: { sit: 2.4 } }));
    const duration = inspection.clips[0]!.durationS;

    expect(duration).toBe(2.4);
    expect(String(duration)).toBe('2.4');
    expect(JSON.stringify(inspection.clips)).not.toContain('2.40000');
  });

  it('keeps millisecond resolution', async () => {
    const inspection = await inspect(await aValidAnimationGlb({ clips: { blink: 0.083 } }));

    expect(inspection.clips[0]!.durationS).toBe(0.083);
  });

  it('takes the bone names from the tracks when there is no skin', async () => {
    const inspection = await inspect(
      await aValidAnimationGlb({ bones: ['Hips', 'Spine', 'Head'] }),
    );

    expect(inspection.hasSkin).toBe(false);
    expect(inspection.boneNames).toEqual(['Hips', 'Spine', 'Head']);
  });

  it('has no triangles, because an animation GLB has no meshes', async () => {
    expect((await inspect(await aValidAnimationGlb())).triangleCount).toBe(0);
  });

  it('reports no clips for a GLB that has none', async () => {
    expect((await inspect(await buildGlb({ meshes: false, clips: {} }))).clips).toEqual([]);
  });
});

describe('inspectGlb — a file that is not a GLB', () => {
  // Accepting uploads means this is an ordinary outcome, not an exception.
  it.each([
    ['empty', new Uint8Array(0)],
    ['text', new TextEncoder().encode('This is not a GLB, it is an apology.')],
    ['truncated', new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00])],
  ])('reports %s as unparseable rather than throwing', async (_label, bytes) => {
    const result = await inspectGlb(bytes);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('parse-failed');
    expect(result.error.length).toBeGreaterThan(0);
  });

  it('reports a GLB whose body has been corrupted', async () => {
    const bytes = await aValidModelGlb();
    bytes.fill(0xff, 40, 200);

    const result = await inspectGlb(bytes);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('parse-failed');
  });
});

describe('metadata mapping', () => {
  it('maps a model inspection to ModelMetadata (03 §3.2)', async () => {
    const inspection = await inspect(
      await aValidModelGlb({ clips: { idle: 1.5 }, triangles: 8, textureSize: 1024 }),
    );

    expect(toModelMetadata(inspection)).toEqual({
      triangleCount: 8,
      boneNames: DEFAULT_BONES,
      clipNames: ['idle'],
      heightM: expect.closeTo(1.7, 3),
      textureMaxSize: 1024,
      rootBone: DEFAULT_BONES[0],
    });
  });

  it('maps an animation inspection to AnimationMetadata', async () => {
    const inspection = await inspect(await aValidAnimationGlb({ clips: { sit: 2.4 } }));

    expect(toAnimationMetadata(inspection)).toEqual({
      clips: [{ name: 'sit', durationS: 2.4 }],
      boneNames: DEFAULT_BONES,
    });
  });

  it('copies arrays rather than sharing them with the inspection', async () => {
    const inspection = await inspect(await aValidModelGlb());
    const metadata = toModelMetadata(inspection);

    metadata.boneNames.push('Tail');

    expect(inspection.boneNames).not.toContain('Tail');
  });
});
