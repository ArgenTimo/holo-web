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

    const extracted = await extractArchive(archive, zipDir);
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

describe.skipIf(available)('Blender integration (skipped)', () => {
  it('needs Blender on PATH; it is a hard prerequisite (08 §8.1)', () => {
    expect(available).toBe(false);
  });
});
