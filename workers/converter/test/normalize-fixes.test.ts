/**
 * What normalize.py fixes in the owner's second batch (decision 0025): a
 * hidden armature with parts hung on its bones (the Neeloo robot), opacity
 * wired from a texture's colour (Lisa), a normal map never shipped (the Drow
 * Archer), a model below the floor and one without a skeleton (the Hi3D scan).
 *
 * Every scene is built in code by Blender (04 §4.3). Skipped, loudly,
 * without Blender.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { NodeIO } from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS } from '@gltf-transform/extensions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { STANDARD_SKELETONS } from '@holo/shared';

import { blenderVersion, runBlender } from '../src/blender';
import { inspectGlb } from '../src/gltf-metadata';

const BLENDER = process.env['BLENDER_BIN'] || 'blender';
const SCRIPTS = resolve(__dirname, '../blender');
const available = (await blenderVersion(BLENDER)) !== null;

let dir: string;

beforeAll(async () => {
  if (available) dir = await mkdtemp(join(tmpdir(), 'holo-fixes-'));
});
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** Runs `body` in Blender to write `<dir>/<name>.blend`. */
async function scene(name: string, body: string): Promise<string> {
  const script = join(dir, `${name}.py`);
  const out = join(dir, `${name}.blend`);
  await writeFile(
    script,
    `import bpy, os, sys, json\nbpy.ops.wm.read_factory_settings(use_empty=True)\n${body}\nbpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(out)})\n`,
  );
  const run = await runBlender({
    blenderBin: BLENDER,
    scriptsDir: dir,
    script: `${name}.py`,
    params: {},
    timeoutS: 120,
  });
  // The build script writes no result file; the .blend is what matters.
  expect(run.timedOut).toBe(false);
  return out;
}

async function normalize(input: string, params: Record<string, unknown> = {}) {
  const output = input.replace(/\.blend$/, '.glb');
  const run = await runBlender({
    blenderBin: BLENDER,
    scriptsDir: SCRIPTS,
    script: 'normalize.py',
    params: { input_path: input, input_extension: 'blend', output_path: output, mode: 'model', ...params },
    timeoutS: 300,
  });
  expect(run.result?.['error'] ?? null).toBeNull();
  return { result: run.result ?? {}, glb: new Uint8Array(await readFile(output)) };
}

const CUBE = `
def cube(name, loc, size=0.2):
    bpy.ops.mesh.primitive_cube_add(size=size, location=loc)
    o = bpy.context.active_object; o.name = name; return o
`;

describe.skipIf(!available)('normalize.py — the second batch (decision 0025)', () => {
  // The Neeloo robot: armature hidden in the viewport, parts parented to bones.
  it('keeps a hidden armature and skins the parts hung on its bones', async () => {
    const path = await scene(
      'robot',
      `${CUBE}
arm_data = bpy.data.armatures.new("Rig"); arm = bpy.data.objects.new("Rig", arm_data)
bpy.context.scene.collection.objects.link(arm); bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
for name, h, t in (("Hips",(0,0,0.9),(0,0,1.2)),("Head",(0,0,1.5),(0,0,1.8))):
    b = arm_data.edit_bones.new(name); b.head, b.tail = h, t
arm_data.edit_bones["Head"].parent = arm_data.edit_bones["Hips"]
bpy.ops.object.mode_set(mode='OBJECT')
for part, bone, z in (("Torso","Hips",1.0),("Skull","Head",1.65)):
    o = cube(part, (0,0,z), 0.4); o.parent = arm; o.parent_type = 'BONE'; o.parent_bone = bone
    o.matrix_world.translation = (0,0,z)
arm.hide_set(True)
`,
    );
    const { result, glb } = await normalize(path, { keep_file_scale: true });
    const inspection = await inspectGlb(glb);

    expect(result['bone_parented']).toHaveLength(2);
    expect(inspection.ok && inspection.inspection.hasSkin).toBe(true);
    expect(inspection.ok && inspection.inspection.boneNames.sort()).toEqual(['Head', 'Hips']);
  }, 180_000);

  // A hidden armature that is nobody's parent — it deforms the body through
  // a modifier: only the armature rule keeps it.
  it('keeps a hidden armature that deforms a mesh it is not the parent of', async () => {
    const path = await scene(
      'hidden-skinner',
      `${CUBE}
arm_data = bpy.data.armatures.new("Rig"); arm = bpy.data.objects.new("Rig", arm_data)
bpy.context.scene.collection.objects.link(arm); bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
b = arm_data.edit_bones.new("Hips"); b.head, b.tail = (0,0,0.9), (0,0,1.2)
bpy.ops.object.mode_set(mode='OBJECT')
body = cube("Body", (0,0,0.9), 1.7)
group = body.vertex_groups.new(name="Hips"); group.add([v.index for v in body.data.vertices], 1.0, 'REPLACE')
body.modifiers.new("Armature", 'ARMATURE').object = arm
arm.hide_set(True)
`,
    );
    const { glb } = await normalize(path, { keep_file_scale: true });
    const inspection = await inspectGlb(glb);

    expect(inspection.ok && inspection.inspection.hasSkin).toBe(true);
  }, 180_000);

  // Lisa: Alpha fed from the diffuse texture's Color output.
  it("makes a material opaque when its opacity was wired from a texture's colour", async () => {
    const path = await scene(
      'alpha',
      `${CUBE}
o = cube("Body", (0,0,0.9), 1.7)
img = bpy.data.images.new("skin", 8, 8, alpha=False); img.pack()
mat = bpy.data.materials.new("Skin"); mat.use_nodes = True
tex = mat.node_tree.nodes.new("ShaderNodeTexImage"); tex.image = img
bsdf = mat.node_tree.nodes["Principled BSDF"]
mat.node_tree.links.new(bsdf.inputs["Base Color"], tex.outputs["Color"])
mat.node_tree.links.new(bsdf.inputs["Alpha"], tex.outputs["Color"])
mat.blend_method = 'BLEND'
o.data.materials.append(mat)
`,
    );
    const { result, glb } = await normalize(path, { keep_file_scale: true });
    const doc = await new NodeIO().registerExtensions(KHRONOS_EXTENSIONS).readBinary(glb);

    expect(result['alpha_fixed']).toEqual([expect.objectContaining({ material: 'Skin' })]);
    expect(doc.getRoot().listMaterials()[0]?.getAlphaMode()).toBe('OPAQUE');
  }, 180_000);

  // The Drow Archer's boots: a normal map the upload did not carry.
  it('drops a missing normal map with a warning, not the model with an error', async () => {
    const path = await scene(
      'normalmap',
      `${CUBE}
o = cube("Boot", (0,0,0.9), 1.7)
mat = bpy.data.materials.new("Boots"); mat.use_nodes = True
tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
img = bpy.data.images.new("BootsNORM", 4, 4); img.filepath = "/nonexistent/BootsNORM.png"; img.source = 'FILE'
tex.image = img
nm = mat.node_tree.nodes.new("ShaderNodeNormalMap")
mat.node_tree.links.new(nm.inputs["Color"], tex.outputs["Color"])
mat.node_tree.links.new(mat.node_tree.nodes["Principled BSDF"].inputs["Normal"], nm.outputs["Normal"])
o.data.materials.append(mat)
`,
    );
    const { result } = await normalize(path, { keep_file_scale: true });

    expect(result['dropped_textures']).toEqual([expect.objectContaining({ image: 'BootsNORM.png' })]);
    expect(result['missing_images']).toEqual([]);
  }, 180_000);

  // The Hi3D scan: centred on its middle, half of it under the floor.
  it('stands a model on the floor', async () => {
    const path = await scene('sunken', `${CUBE}\ncube("Scan", (0,0,0), 1.7)\n`);
    const { result, glb } = await normalize(path, { keep_file_scale: true });
    const doc = await new NodeIO().registerExtensions(KHRONOS_EXTENSIONS).readBinary(glb);
    const node = doc.getRoot().listNodes().find((n) => n.getMesh())!;
    const min = node.getMesh()!.listPrimitives()[0]!.getAttribute('POSITION')!.getMin([]);

    expect(Number(result['grounded_m'])).toBeCloseTo(0.85, 2);
    expect((min[1] as number) + node.getTranslation()[1]).toBeCloseTo(0, 2);
  }, 180_000);

  // «Добавить базовый риг» on a static T-shaped figure.
  it('gives a static figure the Mixamo skeleton, weighted, with no bone left over', async () => {
    const path = await scene(
      'statue',
      `${CUBE}
parts = [cube("Torso",(0,0,1.15),0.5), cube("Head",(0,0,1.62),0.28),
         cube("ArmL",(0.55,0,1.4),0.2), cube("ArmR",(-0.55,0,1.4),0.2),
         cube("LegL",(0.12,0,0.45),0.22), cube("LegR",(-0.12,0,0.45),0.22)]
parts[2].scale = (4,1,1); parts[3].scale = (4,1,1); parts[4].scale = (1,1,4); parts[5].scale = (1,1,4)
bpy.ops.object.select_all(action='SELECT'); bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.transform_apply(scale=True); bpy.ops.object.join()
`,
    );
    const { result, glb } = await normalize(path, { auto_rig: true });
    const inspection = await inspectGlb(glb);
    const mixamo = STANDARD_SKELETONS.find((s) => s.rigId === 'rig_std_mixamo')!;

    expect(result['autorig']).toMatchObject({ ok: true, bones: 62 });
    expect(inspection.ok && inspection.inspection.hasSkin).toBe(true);
    // Exactly the standard: it lands on the "Mixamo" rig, and no vertex was
    // left for glTF to bind to an added `neutral_bone`.
    expect(inspection.ok && [...inspection.inspection.boneNames].sort()).toEqual([...mixamo.rig.boneNames].sort());
  }, 300_000);
});

describe.skipIf(available)('normalize.py — the second batch', () => {
  it('needs Blender on PATH; it is a hard prerequisite (08 §8.1)', () => {
    expect(available).toBe(false);
  });
});
