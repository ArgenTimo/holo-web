/**
 * 11 §11.2 — a file that can only lead to a dead end is refused in the browser,
 * before the draft record exists, with a reason the operator can act on.
 */
import { describe, expect, it } from 'vitest';

import { ACCEPTED_EXTENSIONS, describeFileProblem } from '../src/lib/upload-checks';

const file = (name: string, size = 1024) => ({ name, size });

describe('describeFileProblem', () => {
  it.each(['hero.blend', 'hero.fbx', 'hero.glb', 'hero.usdz', 'hero.zip', 'HERO.FBX'])(
    'accepts %s',
    (name) => {
      expect(describeFileProblem(file(name))).toBeNull();
    },
  );

  // Decision 0024: a static model; and asset packs come as .rar and .7z too.
  it.each(['prop.obj', 'pack.rar', 'pack.7z', 'pack.zip'])('accepts %s', (name) => {
    expect(describeFileProblem(file(name))).toBeNull();
  });

  it('refuses a bare .gltf and names the .zip it should have been', () => {
    const problem = describeFileProblem(file('hero.gltf'));
    expect(problem).toContain('.zip');
    expect(problem).toContain('.bin');
  });

  it('does not offer a bare .gltf in the file picker', () => {
    expect(ACCEPTED_EXTENSIONS).not.toContain('gltf');
    expect(ACCEPTED_EXTENSIONS).toEqual(expect.arrayContaining(['obj', 'rar', '7z']));
  });

  it('still refuses an empty file', () => {
    expect(describeFileProblem(file('hero.glb', 0))).toBe('Файл пустой.');
  });
});
