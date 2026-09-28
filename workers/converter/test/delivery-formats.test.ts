/**
 * Every upload format, as a model and as an animation, and every delivery
 * format, read back the way a client would read it (11 §11.2, §11.4).
 *
 * The same character as the format matrix (`support/build_character.py`: rig
 * Hips/Spine/Head, 74 triangles with a 64 px texture, clips Idle_Breathe and
 * Sit_Down), but through the Blender scripts directly rather than the live
 * service, so it runs in `npm test` without emulators — the matrix covers the
 * service around them.
 *
 * Skipped, loudly, when Blender is not installed.
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { blenderVersion, runBlender } from '../src/blender';
import { extractArchive, zipDirectory } from '../src/workspace';

const BLENDER = process.env['BLENDER_BIN'] || 'blender';
const SCRIPTS = resolve(__dirname, '../blender');
const SUPPORT = resolve(__dirname, 'support');
const CLIPS = ['Idle_Breathe', 'Sit_Down'];
const BONES = ['Head', 'Hips', 'Spine'];
/** Body and hat; the hidden high-poly and the widgets never arrive (T3). */
const TRIANGLES = 74;

const available = (await blenderVersion(BLENDER)) !== null;

let dir: string;

beforeAll(async () => {
  if (!available) return;
  dir = await mkdtemp(join(tmpdir(), 'holo-delivery-'));
  await new Promise<void>((settle, fail) => {
    const child = spawn(
      BLENDER,
      ['-b', '--factory-startup', '--python', join(SUPPORT, 'build_character.py'), '--', dir],
      { stdio: 'ignore' },
    );
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? settle() : fail(new Error(`builder exited ${code}`))));
  });
}, 180_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

function run(script: string, params: Record<string, unknown>, scriptsDir = SCRIPTS) {
  return runBlender({ blenderBin: BLENDER, scriptsDir, script, params, timeoutS: 150 });
}

interface Inspection {
  triangles: number;
  height_m: number | null;
  bones: string[];
  actions: { name: string; seconds: number }[];
  images: { name: string; width: number; height: number }[];
}

async function inspect(path: string): Promise<Inspection> {
  const result = await run('inspect_export.py', { input_path: path }, SUPPORT);
  expect(result.result?.['error'] ?? null, `inspecting ${path}`).toBeNull();
  return result.result as unknown as Inspection;
}

/** Blender's FBX importer puts the armature's name in front: `Rig|Sit_Down`. */
const clipNames = (inspection: Inspection) =>
  inspection.actions.map((action) => action.name.split('|').pop()).sort();

/** Normalizes one upload the way the worker does, unpacking a .zip first. */
async function normalize(file: string, extension: string, mode: 'model' | 'animation', out: string) {
  let input = join(dir, file);
  let inputExtension = extension;
  let searchRoot: string | undefined;
  if (extension === 'zip') {
    const unpackDir = join(dir, `unpack-${mode}-${file.replace(/\W/g, '_')}`);
    await mkdir(unpackDir, { recursive: true });
    const archive = await extractArchive(new Uint8Array(await readFile(input)), unpackDir);
    input = archive.modelPath;
    inputExtension = archive.modelExtension;
    searchRoot = unpackDir;
  }
  return run('normalize.py', {
    input_path: input,
    input_extension: inputExtension,
    output_path: out,
    mode,
    ...(searchRoot ? { search_root: searchRoot } : {}),
  });
}

const UPLOADS = [
  { file: 'blend/character.blend', extension: 'blend' },
  { file: 'glb/character.glb', extension: 'glb' },
  { file: 'fbx/character.fbx', extension: 'fbx' },
  { file: 'usdz/character.usdz', extension: 'usdz' },
  { file: 'zip_fbx/character.zip', extension: 'zip' },
  { file: 'zip_gltf/character.zip', extension: 'zip' },
  { file: 'zip_blend/character.zip', extension: 'zip' },
];

describe.skipIf(!available)('every upload format, as a model and as an animation (11 §11.2)', () => {
  describe.each(UPLOADS)('$file', ({ file, extension }) => {
    // A USD file binds one animation to a skeleton, so a .usdz arrives with
    // one clip (11 §11.8); every other format carries both.
    const expectedClips = extension === 'usdz' ? 1 : CLIPS.length;

    it('becomes a model: the mesh, the rig, the texture and the clips', async () => {
      const out = join(dir, `model-${file.replace(/\W/g, '_')}.glb`);
      const result = await normalize(file, extension, 'model', out);

      expect(result.ok, String(result.result?.['error'])).toBe(true);
      const model = await inspect(out);
      expect(model.triangles).toBe(TRIANGLES);
      expect(model.bones).toEqual(BONES);
      expect(model.actions).toHaveLength(expectedClips);
      expect(result.result?.['missing_images']).toEqual([]);
    }, 120_000);

    it('becomes an animation: the rig and the clips, no mesh (04 §4.7)', async () => {
      const out = join(dir, `anim-${file.replace(/\W/g, '_')}.glb`);
      const result = await normalize(file, extension, 'animation', out);

      expect(result.ok, String(result.result?.['error'])).toBe(true);
      const animation = await inspect(out);
      expect(animation.triangles).toBe(0);
      expect(animation.bones).toEqual(BONES);
      expect(animation.actions).toHaveLength(expectedClips);
    }, 120_000);
  });
});

describe.skipIf(!available)('every delivery format, read back (11 §11.4)', () => {
  let model = '';
  let animation = '';

  beforeAll(async () => {
    if (!available) return;
    model = join(dir, 'canonical-model.glb');
    animation = join(dir, 'canonical-animation.glb');
    expect((await normalize('glb/character.glb', 'glb', 'model', model)).ok).toBe(true);
    expect((await normalize('glb/character.glb', 'glb', 'animation', animation)).ok).toBe(true);
  }, 120_000);

  async function exportTo(input: string, format: 'fbx' | 'obj', out: string) {
    const result = await run('export_format.py', { input_path: input, output_path: out, format });
    expect(result.ok, String(result.result?.['error'])).toBe(true);
    return result;
  }

  describe('fbx', () => {
    it('carries the model: mesh, bones, both clips by their own names, the texture inside', async () => {
      const out = join(dir, 'model.fbx');
      const result = await exportTo(model, 'fbx', out);
      expect(result.result?.['takes']).toEqual(CLIPS);

      const back = await inspect(out);
      expect(back.triangles).toBe(TRIANGLES);
      expect(back.bones).toEqual(BONES);
      expect(clipNames(back)).toEqual(CLIPS);
      // Embedded, not referenced: the file alone carries the texture.
      expect(back.images).toEqual([expect.objectContaining({ width: 64, height: 64 })]);
    }, 120_000);

    // The glTF importer's bone-display mesh is hidden, and the FBX exporter
    // does not skip hidden objects: without the fix every .fbx had 80 extra
    // triangles, the animations' included.
    it('carries an animation with no mesh at all', async () => {
      const out = join(dir, 'animation.fbx');
      await exportTo(animation, 'fbx', out);

      const back = await inspect(out);
      expect(back.triangles).toBe(0);
      expect(back.bones).toEqual(BONES);
      expect(clipNames(back)).toEqual(CLIPS);
    }, 120_000);

    // Blender's own naming is `Rig|Idle_Breathe`, which Unity shows as the
    // clip name. The take in the file must be the clip name alone.
    it('names each take exactly as the clip, with no armature prefix', async () => {
      const bytes = (await readFile(join(dir, 'model.fbx'))).toString('latin1');
      for (const clip of CLIPS) expect(bytes).toContain(`${clip}.tak`);
      expect(bytes).not.toContain('Rig|');
      expect(bytes).not.toContain(`${CLIPS[0]}.001`);
    });
  });

  describe('obj', () => {
    it('packs model.obj, model.mtl and the texture, and the .mtl finds it', async () => {
      const exportDir = join(dir, 'obj-export');
      const zipPath = join(dir, 'model.obj.zip');
      await exportTo(model, 'obj', exportDir);
      await zipDirectory(exportDir, zipPath);

      const entries = unzipSync(new Uint8Array(await readFile(zipPath)));
      expect(Object.keys(entries).sort()).toEqual(['model.mtl', 'model.obj', 'skin_diffuse.png']);
      // A bare name: the texture sits beside the .obj once unpacked.
      expect(new TextDecoder().decode(entries['model.mtl'])).toMatch(/^map_Kd skin_diffuse\.png$/m);

      const back = await inspect(join(exportDir, 'model.obj'));
      expect(back.triangles).toBe(TRIANGLES);
      // OBJ has no skeleton and no animation (11 §11.4).
      expect(back.bones).toEqual([]);
      expect(back.actions).toEqual([]);
      expect(back.images).toEqual([expect.objectContaining({ width: 64, height: 64 })]);
    }, 120_000);

    // A republish of unchanged content must not change the file's hash
    // (03 §3.3): the export and the packing are both deterministic.
    it('packs to the same bytes every time', async () => {
      const hashes: string[] = [];
      for (const attempt of [1, 2]) {
        const exportDir = join(dir, `obj-again-${attempt}`);
        const zipPath = join(dir, `again-${attempt}.obj.zip`);
        await exportTo(model, 'obj', exportDir);
        await zipDirectory(exportDir, zipPath);
        hashes.push(createHash('sha256').update(await readFile(zipPath)).digest('hex'));
      }
      expect(hashes[0]).toBe(hashes[1]);
    }, 120_000);
  });

  describe('usdz', () => {
    it('carries the model: mesh, bones, the texture, one clip', async () => {
      const out = join(dir, 'model.usdz');
      const result = await run('export_usdz.py', { input_path: model, output_path: out });
      expect(result.ok, String(result.result?.['error'])).toBe(true);

      const back = await inspect(out);
      expect(back.triangles).toBe(TRIANGLES);
      expect(back.bones).toEqual(BONES);
      expect(back.actions).toHaveLength(1);
      expect(back.images).toEqual([expect.objectContaining({ width: 64, height: 64 })]);
    }, 120_000);

    it('carries an animation: the skeleton and its clip, no mesh', async () => {
      const out = join(dir, 'animation.usdz');
      const result = await run('export_usdz.py', { input_path: animation, output_path: out });
      expect(result.ok, String(result.result?.['error'])).toBe(true);

      const back = await inspect(out);
      expect(back.triangles).toBe(0);
      expect(back.bones).toEqual(BONES);
      expect(back.actions).toHaveLength(1);
    }, 120_000);
  });
});

describe.skipIf(available)('delivery formats', () => {
  it('needs Blender on PATH; it is a hard prerequisite (08 §8.1)', () => {
    expect(available).toBe(false);
  });
});
