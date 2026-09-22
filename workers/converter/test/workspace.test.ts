import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { zipSync, strToU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ZipContentError, extractArchive, isSafeArchivePath } from '../src/workspace';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'holo-zip-test-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function zip(files: Record<string, string>): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

describe('extractArchive', () => {
  // The point of accepting a .zip: the textures land beside the model, so its
  // relative paths resolve (11 §11.6).
  it('writes every file, so relative texture paths resolve', async () => {
    const archive = zip({
      'character.fbx': 'FBX-ish',
      'textures/skin.png': 'PNG-ish',
      'textures/hair.png': 'PNG-ish',
    });

    const result = await extractArchive(archive, dir);

    expect(result.modelExtension).toBe('fbx');
    expect(result.modelPath).toBe(join(dir, 'character.fbx'));
    expect(result.entries.sort()).toEqual([
      'character.fbx',
      'textures/hair.png',
      'textures/skin.png',
    ]);
    expect(await readFile(join(dir, 'textures/skin.png'), 'utf8')).toBe('PNG-ish');
  });

  it('finds the model in a subfolder', async () => {
    const result = await extractArchive(
      zip({ 'export/character.blend': 'x', 'export/tex/skin.png': 'y' }),
      dir,
    );

    expect(result.modelPath).toBe(join(dir, 'export/character.blend'));
  });

  it.each(['blend', 'fbx', 'gltf', 'glb', 'obj', 'usdz'])('accepts a .%s inside', async (ext) => {
    const result = await extractArchive(zip({ [`m.${ext}`]: 'x' }), dir);

    expect(result.modelExtension).toBe(ext);
  });

  // 11 §11.2 — exactly one model. Zero or several is ZIP_NO_MODEL.
  it('refuses an archive with no model', async () => {
    await expect(extractArchive(zip({ 'readme.txt': 'hi', 'tex/a.png': 'x' }), dir)).rejects.toThrow(
      ZipContentError,
    );
  });

  it('refuses an archive with more than one model, and names them', async () => {
    const promise = extractArchive(zip({ 'a.fbx': 'x', 'b.blend': 'y' }), dir);

    await expect(promise).rejects.toThrow(ZipContentError);
    await expect(promise).rejects.toThrow(/a\.fbx/);
  });

  it('refuses something that is not a zip at all', async () => {
    await expect(
      extractArchive(new TextEncoder().encode('this is not a zip'), dir),
    ).rejects.toThrow(ZipContentError);
  });

  // macOS zips carry a __MACOSX shadow tree; counting its entries as models
  // would turn a perfectly good archive into "more than one model".
  it('ignores __MACOSX and dot-underscore droppings', async () => {
    const result = await extractArchive(
      zip({
        'character.fbx': 'x',
        '__MACOSX/._character.fbx': 'junk',
        '._character.fbx': 'junk',
      }),
      dir,
    );

    expect(result.modelPath).toBe(join(dir, 'character.fbx'));
    expect(result.entries).toEqual(['character.fbx']);
  });
});

describe('zip-slip', () => {
  // The operator is trusted locally, but this is the code an uploaded file
  // reaches first (07 §7.2 item 10).
  it.each([
    '../escape.fbx',
    '../../etc/passwd',
    '/absolute/escape.fbx',
    'nested/../../escape.fbx',
    'C:\\windows\\escape.fbx',
  ])('refuses the entry %j', (name) => {
    expect(isSafeArchivePath(name)).toBe(false);
  });

  it.each(['character.fbx', 'export/character.fbx', 'a/b/c/model.blend'])(
    'allows the entry %j',
    (name) => {
      expect(isSafeArchivePath(name)).toBe(true);
    },
  );

  it('does not write outside the extraction directory', async () => {
    const outside = join(dir, '..', 'holo-zip-escape-probe');
    await rm(outside, { force: true });

    await expect(extractArchive(zip({ '../holo-zip-escape-probe': 'pwned' }), dir)).rejects.toThrow(
      ZipContentError,
    );

    await expect(stat(outside)).rejects.toThrow();
  });
});
