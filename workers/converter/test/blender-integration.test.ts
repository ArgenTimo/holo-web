/**
 * The Blender scripts, run for real (11 §11.10).
 *
 * These are the only tests that can say whether an export flag does what the
 * table claims. Everything they consume is built in code — no binary fixtures
 * (04 §4.3) — including the `.blend`, which Blender itself writes from a
 * script.
 *
 * Skipped, loudly, when Blender is not installed.
 */

import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { blenderVersion, runBlender } from '../src/blender';
import { inspectGlb } from '../src/gltf-metadata';
import { extractArchive } from '../src/workspace';
import { validateContent } from '@holo/shared';

import { aValidModelGlb, buildGlb } from './support/glb-fixtures';

const BLENDER = process.env['BLENDER_BIN'] || 'blender';
const SCRIPTS = resolve(__dirname, '../blender');

const version = await blenderVersion(BLENDER);
const available = version !== null;

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'holo-blender-it-'));
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

function run(script: string, params: Record<string, unknown>) {
  return runBlender({
    blenderBin: BLENDER,
    scriptsDir: SCRIPTS,
    script,
    params,
    timeoutS: 150,
  });
}

/**
 * Writes a `.blend` with a rig, a skinned mesh, an external texture and two
 * actions — and, with `withHiddenExtras`, the things a real working file
 * carries alongside: a hidden high-poly source and a collection of rig widgets
 * excluded from the view layer.
 */
async function buildBlend(
  outPath: string,
  options: { pack: boolean; withHiddenExtras?: boolean },
): Promise<void> {
  const script = join(dir, 'mkblend.py');
  await writeFile(
    script,
    `
import bpy, os, sys
out = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
arm_data = bpy.data.armatures.new("Rig"); arm = bpy.data.objects.new("Rig", arm_data)
bpy.context.scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
prev = None
for name, h, t in (("Hips",(0,0,0),(0,0,0.8)),("Spine",(0,0,0.8),(0,0,1.3)),("Head",(0,0,1.3),(0,0,1.7))):
    b = arm_data.edit_bones.new(name); b.head, b.tail = h, t
    if prev: b.parent = prev; b.use_connect = True
    prev = b
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.mesh.primitive_cube_add(size=1.7, location=(0,0,0.85))
mesh = bpy.context.active_object; mesh.name = "Body"
mesh.modifiers.new("Armature", 'ARMATURE').object = arm
mesh.parent = arm
for n in ("Hips","Spine","Head"): mesh.vertex_groups.new(name=n)
for v in mesh.data.vertices: mesh.vertex_groups["Hips"].add([v.index], 1.0, 'REPLACE')
tex_path = os.path.join(os.path.dirname(out), "skin_diffuse.png")
img = bpy.data.images.new("skin_diffuse", 64, 64)
img.filepath_raw = tex_path; img.file_format = 'PNG'; img.save()
img.filepath = tex_path; img.source = 'FILE'; img.reload()
mat = bpy.data.materials.new("Skin"); mat.use_nodes = True
tex = mat.node_tree.nodes.new("ShaderNodeTexImage"); tex.image = img
mat.node_tree.links.new(mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"], tex.outputs["Color"])
mesh.data.materials.append(mat)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='POSE')
for action_name, bone, angle in (("Sit_Down","Spine",-1.0), ("Wave Hand","Head",0.8)):
    a = bpy.data.actions.new(action_name); a.use_fake_user = True
    arm.animation_data_create(); arm.animation_data.action = a
    pb = arm.pose.bones[bone]; pb.rotation_mode='XYZ'
    pb.rotation_euler=(0,0,0); pb.keyframe_insert("rotation_euler", frame=1)
    pb.rotation_euler=(angle,0,0); pb.keyframe_insert("rotation_euler", frame=49)
bpy.ops.object.mode_set(mode='OBJECT')
${
  options.withHiddenExtras
    ? `
# What a working .blend actually carries: the sculpt the game mesh was baked
# from, hidden; and the rig widgets on a collection excluded from the view layer.
bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.9, location=(0,0,0.85))
high = bpy.context.active_object; high.name = "Body_HighPoly"
# Parented to the rig, as a sculpt often is: inside the character's hierarchy,
# so only the hidden-object rule can leave it out — the detached-mesh rule
# (decision 0021) would otherwise mask that rule's absence.
high.parent = arm
high.hide_set(True)
wgt = bpy.data.collections.new("WGT-rig")
bpy.context.scene.collection.children.link(wgt)
for i in range(3):
    bpy.ops.mesh.primitive_circle_add(radius=0.2, location=(i, 0, 0))
    w = bpy.context.active_object; w.name = f"WGT-rig_bone_{i}"
    for c in list(w.users_collection): c.objects.unlink(w)
    wgt.objects.link(w)
bpy.context.view_layer.layer_collection.children["WGT-rig"].exclude = True
`
    : ''
}
${options.pack ? 'bpy.ops.file.pack_all()' : ''}
bpy.ops.wm.save_as_mainfile(filepath=out)
`,
  );

  await new Promise<void>((settle, fail) => {
    const child = spawn(
      BLENDER,
      ['-b', '--factory-startup', '--python', script, '--', outPath],
      { stdio: 'ignore' },
    );
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? settle() : fail(new Error(`blender exited ${code}`))));
  });
}

describe.skipIf(!available)('normalize.py (11 §11.3)', () => {
  it('turns a GLB into a canonical GLB, keeping bones and clips', async () => {
    const input = join(dir, 'input.glb');
    const output = join(dir, 'canonical.glb');
    await writeFile(input, await buildGlb({ clips: { idle: 1.5 } }));

    const result = await run('normalize.py', {
      input_path: input,
      input_extension: 'glb',
      output_path: output,
      mode: 'model',
    });

    expect(result.ok).toBe(true);
    const inspection = await inspectGlb(new Uint8Array(await readFile(output)));
    expect(inspection.ok).toBe(true);
    if (!inspection.ok) return;
    expect(inspection.inspection.boneNames).toContain('Hips');
    expect(inspection.inspection.clips.map((c) => c.name)).toEqual(['idle']);
  });

  // 11 §11.3: a GLB is normalised too, not passed through.
  it('reports the Blender version it ran under', async () => {
    const input = join(dir, 'v.glb');
    await writeFile(input, await aValidModelGlb());

    const result = await run('normalize.py', {
      input_path: input,
      input_extension: 'glb',
      output_path: join(dir, 'v-out.glb'),
      mode: 'model',
    });

    expect(result.result?.['blender_version']).toMatch(/^\d+\.\d+/);
  });

  it('drops the meshes in animation mode (04 §4.7)', async () => {
    const input = join(dir, 'anim-in.glb');
    const output = join(dir, 'anim-out.glb');
    await writeFile(input, await buildGlb({ clips: { sit: 2 } }));

    await run('normalize.py', {
      input_path: input,
      input_extension: 'glb',
      output_path: output,
      mode: 'animation',
    });

    const inspection = await inspectGlb(new Uint8Array(await readFile(output)));
    expect(inspection.ok).toBe(true);
    if (!inspection.ok) return;
    expect(inspection.inspection.triangleCount).toBe(0);
    expect(inspection.inspection.clips.map((c) => c.name)).toEqual(['sit']);
  });
});

describe.skipIf(!available)('normalize.py and textures (11 §11.6)', () => {
  it('packs a .blend’s external texture into the canonical GLB', async () => {
    const blendDir = join(dir, 'with-texture');
    await mkdir(blendDir, { recursive: true });
    const blend = join(blendDir, 'character.blend');
    await buildBlend(blend, { pack: false });

    const output = join(dir, 'packed.glb');
    const result = await run('normalize.py', {
      input_path: blend,
      input_extension: 'blend',
      output_path: output,
      mode: 'model',
    });

    expect(result.ok).toBe(true);
    expect(result.result?.['missing_images']).toEqual([]);

    const inspection = await inspectGlb(new Uint8Array(await readFile(output)));
    expect(inspection.ok).toBe(true);
    if (!inspection.ok) return;
    // The texture survived: this is the whole point of pack_all().
    expect(inspection.inspection.textureCount).toBe(1);
    expect(inspection.inspection.textureMaxSize).toBe(64);
    // 1.7 m cube: the scale the viewer's reference silhouette is drawn against.
    expect(inspection.inspection.heightM).toBeCloseTo(1.7, 1);
  });

  // The silent failure: the model arrives white and nothing complained.
  it('names a texture it could not resolve, and still produces a GLB', async () => {
    const blendDir = join(dir, 'without-texture');
    await mkdir(blendDir, { recursive: true });
    const blend = join(blendDir, 'character.blend');
    await buildBlend(blend, { pack: false });
    await rm(join(blendDir, 'skin_diffuse.png'));

    const output = join(dir, 'unpacked.glb');
    const result = await run('normalize.py', {
      input_path: blend,
      input_extension: 'blend',
      output_path: output,
      mode: 'model',
    });

    // Still ok: the operator gets a white model plus the name of the file to
    // supply, which beats "conversion failed".
    expect(result.ok).toBe(true);
    expect(result.result?.['missing_images']).toEqual(['//skin_diffuse.png']);
    const inspection = await inspectGlb(new Uint8Array(await readFile(output)));
    expect(inspection.ok).toBe(true);
  });
});

describe.skipIf(!available)('normalize.py and a real working .blend (11 §11.3)', () => {
  /**
   * The bug this exists to prevent: a .blend carries the high-poly the game
   * mesh was baked from and eighty rig widgets, all hidden, and the glTF
   * exporter takes the whole file unless told otherwise. Left in, they arrive
   * as a second model inside the first — one skinned and animated, one static
   * and enormous.
   */
  it('leaves the hidden high-poly and the rig widgets out', async () => {
    const blendDir = join(dir, 'with-extras');
    await mkdir(blendDir, { recursive: true });
    const blend = join(blendDir, 'character.blend');
    await buildBlend(blend, { pack: true, withHiddenExtras: true });

    const output = join(dir, 'no-extras.glb');
    const result = await run('normalize.py', {
      input_path: blend,
      input_extension: 'blend',
      output_path: output,
      mode: 'model',
    });

    expect(result.ok).toBe(true);
    // One mesh, not two.
    expect(result.result?.['mesh_count']).toBe(1);

    const dropped = result.result?.['dropped_objects'] as { name: string }[];
    const names = dropped.map((object) => object.name);
    expect(names).toContain('Body_HighPoly');
    expect(names.filter((name) => name.startsWith('WGT-'))).toHaveLength(3);

    const inspection = await inspectGlb(new Uint8Array(await readFile(output)));
    expect(inspection.ok).toBe(true);
    if (!inspection.ok) return;
    // The sphere is 960 triangles; the cube is 12. Only the cube survived.
    expect(inspection.inspection.triangleCount).toBe(12);
    expect(inspection.inspection.hasSkin).toBe(true);
  });

  // Dropping geometry silently would be its own trap.
  it('reports nothing dropped for a file with nothing hidden', async () => {
    const blendDir = join(dir, 'no-extras-src');
    await mkdir(blendDir, { recursive: true });
    const blend = join(blendDir, 'character.blend');
    await buildBlend(blend, { pack: true });

    const result = await run('normalize.py', {
      input_path: blend,
      input_extension: 'blend',
      output_path: join(dir, 'plain.glb'),
      mode: 'model',
    });

    expect(result.result?.['dropped_objects']).toEqual([]);
  });
});

describe.skipIf(!available)('extract_clip.py (11 §11.7)', () => {
  it('exports one action as its own GLB, without meshes', async () => {
    const input = join(dir, 'two-clips.glb');
    const output = join(dir, 'sit.glb');
    await writeFile(input, await buildGlb({ clips: { Sit_Down: 2.4, Wave_Hand: 1.2 } }));

    const result = await run('extract_clip.py', {
      input_path: input,
      output_path: output,
      clip_name: 'Sit_Down',
    });

    expect(result.ok).toBe(true);
    expect(result.result?.['available_clips']).toEqual(['Sit_Down', 'Wave_Hand']);

    const inspection = await inspectGlb(new Uint8Array(await readFile(output)));
    expect(inspection.ok).toBe(true);
    if (!inspection.ok) return;
    expect(inspection.inspection.clips.map((c) => c.name)).toEqual(['Sit_Down']);
    expect(inspection.inspection.triangleCount).toBe(0);
  });

  // A SystemExit escaping the script would leave the result file untouched and
  // the worker would read a previous job's success.
  it('reports a clip that is not in the file, rather than leaving no result', async () => {
    const input = join(dir, 'one-clip.glb');
    await writeFile(input, await buildGlb({ clips: { idle: 1 } }));

    const result = await run('extract_clip.py', {
      input_path: input,
      output_path: join(dir, 'nope.glb'),
      clip_name: 'Nonexistent',
    });

    expect(result.ok).toBe(false);
    expect(result.result).not.toBeNull();
    expect(String(result.result?.['error'])).toContain('Nonexistent');
    expect(result.result?.['available_clips']).toEqual(['idle']);
  });
});

describe.skipIf(!available)('export_usdz.py (11 §11.8)', () => {
  it('produces a package whose contents survive a round trip', async () => {
    const input = join(dir, 'usdz-in.glb');
    const output = join(dir, 'model.usdz');
    await writeFile(input, await buildGlb({ clips: { Sit_Down: 2.4 }, heightM: 1.7 }));

    const result = await run('export_usdz.py', {
      input_path: input,
      output_path: output,
      active_action: 'Sit_Down',
    });

    expect(result.ok).toBe(true);
    expect(result.result?.['exported_action']).toBe('Sit_Down');

    const entries = Object.keys(unzipSync(new Uint8Array(await readFile(output))));
    expect(entries.some((name) => name.endsWith('.usdc') || name.endsWith('.usda'))).toBe(true);

    // Reading the package back is the only honest check: .usdc is a binary
    // crate format and grepping it for strings gives false answers (11 §11.8).
    const reimported = await run('inspect_usdz.py', { input_path: output });

    expect(reimported.ok).toBe(true);
    // Bone names survive, which is what rig compatibility rests on (04 §4.6).
    expect(reimported.result?.['bones']).toContain('Hips');
    // The animation is actually in there — export_animation defaults to False.
    expect(reimported.result?.['actions']).toEqual(['Sit_Down']);
    // Scale survives: 1.7 m in, 1.7 m out.
    expect(Number(reimported.result?.['height_m'])).toBeCloseTo(1.7, 1);
  });

  // 11 §11.8, verified: USD binds one SkelAnimation to a skeleton where glTF
  // holds a list. A model's clip library cannot reach the phone this way.
  it('carries only the action it was told to bind, not the whole library', async () => {
    const input = join(dir, 'usdz-two.glb');
    const output = join(dir, 'two.usdz');
    await writeFile(input, await buildGlb({ clips: { Sit_Down: 2.4, Wave_Hand: 1.2 } }));

    await run('export_usdz.py', {
      input_path: input,
      output_path: output,
      active_action: 'Wave_Hand',
    });
    const reimported = await run('inspect_usdz.py', { input_path: output });

    expect(reimported.result?.['actions']).toEqual(['Wave_Hand']);
  });
});

describe.skipIf(!available)('a .zip carrying a model and its textures (11 §11.2)', () => {
  it('puts the texture back beside the model, so its relative path resolves', async () => {
    const zipDir = join(dir, 'zip-work');
    await mkdir(zipDir, { recursive: true });

    // A .blend and the texture it refers to by relative path — exactly what an
    // artist sends.
    const stagingDir = join(dir, 'staging');
    await mkdir(stagingDir, { recursive: true });
    await buildBlend(join(stagingDir, 'character.blend'), { pack: false });

    const archive = zipSync({
      'character.blend': new Uint8Array(await readFile(join(stagingDir, 'character.blend'))),
      'skin_diffuse.png': new Uint8Array(await readFile(join(stagingDir, 'skin_diffuse.png'))),
    });

    await writeFile(`${zipDir}.zip`, archive);
    const extracted = await extractArchive(`${zipDir}.zip`, 'zip', zipDir);
    expect(extracted.modelExtension).toBe('blend');

    const output = join(dir, 'from-zip.glb');
    const result = await run('normalize.py', {
      input_path: extracted.modelPath,
      input_extension: 'blend',
      output_path: output,
      mode: 'model',
    });

    expect(result.ok).toBe(true);
    expect(result.result?.['missing_images']).toEqual([]);

    const inspection = await inspectGlb(new Uint8Array(await readFile(output)));
    expect(inspection.ok).toBe(true);
    if (!inspection.ok) return;
    expect(inspection.inspection.textureMaxSize).toBe(64);
  });
});

/**
 * Writes an `.fbx` the way Blender's own exporter does by default — which is
 * what adds `Head_end` and, on import, `Rig|Rig|…` (measured 2026-09-22).
 *
 * The texture, when there is one, is written to `<outDir>/textures/` and its
 * *absolute* path is what the FBX records; the caller moves or deletes it to
 * reproduce an artist's machine that is not this one.
 */
async function buildFbx(
  outPath: string,
  options: { texture: boolean; weightedEndBone?: boolean; saveAsBlend?: boolean },
): Promise<void> {
  const script = join(dir, 'mkfbx.py');
  await writeFile(
    script,
    `
import bpy, os, sys
out = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
arm_data = bpy.data.armatures.new("Rig"); arm = bpy.data.objects.new("Rig", arm_data)
bpy.context.scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
prev = None
for name, h, t in (("Hips",(0,0,0),(0,0,0.8)),("Spine",(0,0,0.8),(0,0,1.3)),("Head",(0,0,1.3),(0,0,1.7))):
    b = arm_data.edit_bones.new(name); b.head, b.tail = h, t
    if prev: b.parent = prev; b.use_connect = True
    prev = b
${options.weightedEndBone ? 'tail = arm_data.edit_bones.new("Tail_end"); tail.head, tail.tail = (0,0.2,0.5), (0,0.6,0.5); tail.parent = arm_data.edit_bones["Hips"]' : ''}
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.mesh.primitive_cube_add(size=1.7, location=(0,0,0.85))
mesh = bpy.context.active_object; mesh.name = "Body"
mesh.modifiers.new("Armature", 'ARMATURE').object = arm
mesh.parent = arm
for n in ("Hips","Spine","Head"): mesh.vertex_groups.new(name=n)
for v in mesh.data.vertices: mesh.vertex_groups["Hips"].add([v.index], 1.0, 'REPLACE')
${options.weightedEndBone ? 'g = mesh.vertex_groups.new(name="Tail_end"); g.add([0], 0.5, "REPLACE")' : ''}
mat = bpy.data.materials.new("Skin"); mat.use_nodes = True
${
  options.texture
    ? `os.makedirs(os.path.join(os.path.dirname(out), "textures"), exist_ok=True)
tex_path = os.path.join(os.path.dirname(out), "textures", "skin_diffuse.png")
img = bpy.data.images.new("skin_diffuse", 64, 64)
img.filepath_raw = tex_path; img.file_format = 'PNG'; img.save()
img.filepath = tex_path; img.source = 'FILE'; img.reload()
tex = mat.node_tree.nodes.new("ShaderNodeTexImage"); tex.image = img
mat.node_tree.links.new(mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"], tex.outputs["Color"])`
    : ''
}
mesh.data.materials.append(mat)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='POSE')
for action_name, bone, angle in (("Idle_Breathe","Spine",-0.2), ("Sit_Down","Spine",-1.0)):
    a = bpy.data.actions.new(action_name); a.use_fake_user = True
    arm.animation_data_create(); arm.animation_data.action = a
    pb = arm.pose.bones[bone]; pb.rotation_mode='XYZ'
    pb.rotation_euler=(0,0,0); pb.keyframe_insert("rotation_euler", frame=1)
    pb.rotation_euler=(angle,0,0); pb.keyframe_insert("rotation_euler", frame=49)
bpy.ops.object.mode_set(mode='OBJECT')
${options.saveAsBlend ? 'bpy.ops.wm.save_as_mainfile(filepath=out)' : 'bpy.ops.export_scene.fbx(filepath=out)'}
`,
  );

  await new Promise<void>((settle, fail) => {
    const child = spawn(
      BLENDER,
      ['-b', '--factory-startup', '--python', script, '--', outPath],
      { stdio: 'ignore' },
    );
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? settle() : fail(new Error(`blender exited ${code}`))));
  });
}

async function normaliseFbx(fbx: string, output: string, searchRoot?: string) {
  const result = await run('normalize.py', {
    input_path: fbx,
    input_extension: 'fbx',
    output_path: output,
    mode: 'model',
    ...(searchRoot ? { search_root: searchRoot } : {}),
  });
  const inspection = await inspectGlb(new Uint8Array(await readFile(output)));
  if (!inspection.ok) throw new Error(`canonical GLB did not parse: ${JSON.stringify(inspection)}`);
  return { result, glb: inspection.inspection };
}

describe.skipIf(!available)('normalize.py and an FBX round trip (11 §11.2)', () => {
  let plain: { result: Awaited<ReturnType<typeof run>>; glb: Awaited<ReturnType<typeof normaliseFbx>>['glb'] };

  beforeAll(async () => {
    const fbxDir = join(dir, 'fbx-plain');
    await mkdir(fbxDir, { recursive: true });
    await buildFbx(join(fbxDir, 'character.fbx'), { texture: true });
    plain = await normaliseFbx(join(fbxDir, 'character.fbx'), join(dir, 'fbx-plain.glb'));
  }, 120_000);

  // The exporter adds one per chain; the rig never declared it.
  it('drops the leaf bone FBX adds to every chain', () => {
    expect(plain.result.ok).toBe(true);
    expect(plain.glb.boneNames).toEqual(['Hips', 'Spine', 'Head']);
    expect(plain.result.result?.['dropped_bones']).toEqual([{ armature: 'Rig', bone: 'Head_end' }]);
  });

  it('reports the dropped bone beside the dropped objects', () => {
    const dropped = plain.result.result?.['dropped_objects'] as { name: string; type: string }[];
    expect(dropped).toContainEqual(expect.objectContaining({ name: 'Rig/Head_end', type: 'BONE' }));
  });

  // What reaches the catalog as clips[].name, and what the phone looks up.
  it('names clips without the armature prefixes FBX adds', () => {
    expect(plain.glb.clips.map((clip) => clip.name).sort()).toEqual(['Idle_Breathe', 'Sit_Down']);
  });

  it('still animates: the clips keep their duration', () => {
    for (const clip of plain.glb.clips) expect(clip.durationS).toBeGreaterThan(1.9);
  });

  /**
   * Built as a .blend, not an FBX: an FBX export would give `Tail_end` a
   * `Tail_end_end` child, and the no-children rule alone would keep it — which
   * is exactly how an earlier version of this test passed without the weight
   * check (red-proof `weighted-end-bone-dropped`).
   */
  it('keeps a leaf bone named *_end that actually deforms the mesh', async () => {
    const blendDir = join(dir, 'weighted-end');
    await mkdir(blendDir, { recursive: true });
    const blend = join(blendDir, 'character.blend');
    await buildFbx(blend, { texture: false, weightedEndBone: true, saveAsBlend: true });

    const result = await run('normalize.py', {
      input_path: blend,
      input_extension: 'blend',
      output_path: join(dir, 'weighted-end.glb'),
      mode: 'model',
    });
    const inspection = await inspectGlb(new Uint8Array(await readFile(join(dir, 'weighted-end.glb'))));

    expect(result.result?.['dropped_bones']).toEqual([]);
    expect(inspection.ok && inspection.inspection.boneNames).toContain('Tail_end');
  }, 120_000);
});

describe.skipIf(!available)('normalize.py and an FBX’s textures (11 §11.6)', () => {
  /**
   * The measured failure: the FBX records the texture's path on the artist's
   * machine, and the importer looks only below the FBX's own folder — so
   * `model/hero.fbx` + `textures/skin.png` in one .zip arrived white.
   */
  it('finds a texture that travelled in the .zip beside the model folder', async () => {
    const staging = join(dir, 'fbx-staging');
    await mkdir(staging, { recursive: true });
    await buildFbx(join(staging, 'character.fbx'), { texture: true });

    const archive = zipSync({
      'model/character.fbx': new Uint8Array(await readFile(join(staging, 'character.fbx'))),
      'textures/skin_diffuse.png': new Uint8Array(
        await readFile(join(staging, 'textures', 'skin_diffuse.png')),
      ),
    });
    // The path the FBX recorded no longer resolves: this is not the artist's machine.
    await rm(join(staging, 'textures'), { recursive: true });

    const unpacked = join(dir, 'fbx-unpacked');
    await writeFile(`${unpacked}.zip`, archive);
    const extracted = await extractArchive(`${unpacked}.zip`, 'zip', unpacked);
    const { result, glb } = await normaliseFbx(extracted.modelPath, join(dir, 'fbx-zip.glb'), unpacked);

    expect(result.result?.['missing_images']).toEqual([]);
    expect(glb.textureCount).toBe(1);
    expect(glb.textureMaxSize).toBe(64);
    expect(result.result?.['relinked_images']).toEqual([
      { image: 'skin_diffuse', path: 'textures/skin_diffuse.png' },
    ]);
  }, 120_000);

  it('names the texture when the .zip does not carry it', async () => {
    const staging = join(dir, 'fbx-staging-lost');
    await mkdir(staging, { recursive: true });
    await buildFbx(join(staging, 'character.fbx'), { texture: true });
    const archive = zipSync({
      'model/character.fbx': new Uint8Array(await readFile(join(staging, 'character.fbx'))),
    });
    await rm(join(staging, 'textures'), { recursive: true });

    const unpacked = join(dir, 'fbx-unpacked-lost');
    await writeFile(`${unpacked}.zip`, archive);
    const extracted = await extractArchive(`${unpacked}.zip`, 'zip', unpacked);
    const { result } = await normaliseFbx(extracted.modelPath, join(dir, 'fbx-lost.glb'), unpacked);

    const missing = result.result?.['missing_images'] as string[];
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain('skin_diffuse.png');
  }, 120_000);

  // Not silently: an untextured model is legitimate but usually a mistake.
  it('warns TEXTURES_NONE when the FBX uses no texture at all', async () => {
    const fbxDir = join(dir, 'fbx-untextured');
    await mkdir(fbxDir, { recursive: true });
    await buildFbx(join(fbxDir, 'character.fbx'), { texture: false });

    const { result, glb } = await normaliseFbx(join(fbxDir, 'character.fbx'), join(dir, 'fbx-untextured.glb'));
    const validation = validateContent(
      {
        kind: 'models',
        rig: null,
        inspection: { ok: true, inspection: glb },
        missingTextures: result.result?.['missing_images'] as string[],
      },
      { toDate: () => new Date(0), toMillis: () => 0 },
    );

    expect(validation.status).toBe('warn');
    expect(validation.issues.map((issue) => issue.code)).toEqual(['TEXTURES_NONE']);
  }, 120_000);
});

/**
 * One character, saved as a .blend and exported by Blender's own exporters with
 * their default flags — the way an artist hands over "the same file" in
 * another format. It carries what a working file carries: a hidden high-poly,
 * rig widgets on an excluded collection, and a hat parented to the head bone.
 */
async function buildCharacterInEveryFormat(outDir: string): Promise<void> {
  const script = join(dir, 'mkeveryformat.py');
  await writeFile(
    script,
    `
import bpy, os, sys
d = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
arm_data = bpy.data.armatures.new("Rig"); arm = bpy.data.objects.new("Rig", arm_data)
bpy.context.scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
prev = None
for name, h, t in (("Hips",(0,0,0),(0,0,0.8)),("Spine",(0,0,0.8),(0,0,1.3)),("Head",(0,0,1.3),(0,0,1.7))):
    b = arm_data.edit_bones.new(name); b.head, b.tail = h, t
    if prev: b.parent = prev; b.use_connect = True
    prev = b
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.mesh.primitive_cube_add(size=1.7, location=(0,0,0.85))
mesh = bpy.context.active_object; mesh.name = "Body"
mesh.modifiers.new("Armature", 'ARMATURE').object = arm
mesh.parent = arm
for n in ("Hips","Spine","Head"): mesh.vertex_groups.new(name=n)
for v in mesh.data.vertices: mesh.vertex_groups["Hips"].add([v.index], 1.0, 'REPLACE')
bpy.ops.mesh.primitive_cone_add(radius1=0.1, depth=0.3, location=(0,0.3,1.5))
hat = bpy.context.active_object; hat.name = "Hat"
hat.parent = arm; hat.parent_type = 'BONE'; hat.parent_bone = 'Head'
bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.9, location=(0,0,0.85))
high = bpy.context.active_object; high.name = "Body_HighPoly"; high.hide_set(True)
wgt = bpy.data.collections.new("WGT-rig"); bpy.context.scene.collection.children.link(wgt)
for i in range(3):
    bpy.ops.mesh.primitive_circle_add(radius=0.2, location=(i, 0, 0))
    w = bpy.context.active_object; w.name = f"WGT-rig_bone_{i}"
    for c in list(w.users_collection): c.objects.unlink(w)
    wgt.objects.link(w)
bpy.context.view_layer.layer_collection.children["WGT-rig"].exclude = True
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(d, "character.blend"))
bpy.ops.export_scene.gltf(filepath=os.path.join(d, "character.glb"))
bpy.ops.export_scene.fbx(filepath=os.path.join(d, "character.fbx"))
bpy.ops.wm.usd_export(filepath=os.path.join(d, "character.usdz"))
`,
  );

  await new Promise<void>((settle, fail) => {
    const child = spawn(BLENDER, ['-b', '--factory-startup', '--python', script, '--', outDir], {
      stdio: 'ignore',
    });
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? settle() : fail(new Error(`blender exited ${code}`))));
  });
}

describe.skipIf(!available)('hidden geometry, whatever the input format (11 §11.3)', () => {
  const FORMATS = ['blend', 'glb', 'fbx', 'usdz'] as const;
  const results = new Map<string, { triangles: number; dropped: { name: string; reason: string }[] }>();

  beforeAll(async () => {
    const outDir = join(dir, 'every-format');
    await mkdir(outDir, { recursive: true });
    await buildCharacterInEveryFormat(outDir);

    for (const format of FORMATS) {
      const output = join(dir, `every-format-${format}.glb`);
      const run_ = await run('normalize.py', {
        input_path: join(outDir, `character.${format}`),
        input_extension: format,
        output_path: output,
        mode: 'model',
      });
      if (!run_.ok) throw new Error(`${format}: ${JSON.stringify(run_.result)}`);
      const inspection = await inspectGlb(new Uint8Array(await readFile(output)));
      if (!inspection.ok) throw new Error(`${format}: canonical GLB did not parse`);
      results.set(format, {
        triangles: inspection.inspection.triangleCount,
        dropped: run_.result?.['dropped_objects'] as { name: string; reason: string }[],
      });
    }
  }, 300_000);

  /**
   * The measured bug: 44 triangles from the .blend, 2252 from its exports.
   * Cube 12 + hat 62 = 74; the 960-triangle high-poly is in none of them.
   */
  it.each(FORMATS)('counts the same 74 triangles from .%s', (format) => {
    expect(results.get(format)?.triangles).toBe(74);
  });

  it.each(['glb', 'fbx', 'usdz'])('drops the high-poly an export of .%s made visible, and says why', (format) => {
    const dropped = results.get(format)?.dropped ?? [];
    const highPoly = dropped.find((entry) => entry.reason === 'не привязан к скелету персонажа');
    expect(highPoly).toBeDefined();
  });
});

describe.skipIf(available)('Blender integration (skipped)', () => {
  it('needs Blender on PATH; it is a hard prerequisite (08 §8.1)', () => {
    expect(available).toBe(false);
  });
});
