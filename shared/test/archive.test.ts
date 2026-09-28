/**
 * Archive grouping (archive.ts) against the listings of two real asset packs
 * the owner uploaded on 2026-09-28. File names only — no asset is committed
 * (04 §4.3); the listings are what `unzip -Z1` printed.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { groupModelFiles, isNestedArchive, pickArchiveFile } from '../src/archive';

const listing = (name: string): string[] =>
  JSON.parse(readFileSync(resolve(__dirname, 'fixtures', name), 'utf8'));

const CHARACTERS = listing('universal-base-characters.listing.json');
const LIBRARY = listing('universal-animation-library.listing.json');

describe('groupModelFiles', () => {
  it('makes one group per asset, however many engines it is exported for', () => {
    const groups = groupModelFiles(CHARACTERS);
    expect(groups).toHaveLength(10);
    // Female: one .fbx for Unity, one .gltf for Godot/UE.
    const female = groups.find((g) => g.key === 'superhero_female_fullbody');
    expect(female?.files.map((f) => f.format).sort()).toEqual(['fbx', 'gltf']);
  });

  it('converts the glTF of a group that has one, not the FBX', () => {
    const female = groupModelFiles(CHARACTERS).find((g) => g.key === 'superhero_female_fullbody');
    expect(female?.preferred.path).toMatch(/Godot - UE\/Superhero_Female_FullBody\.gltf$/);
    expect(female?.name).toBe('Superhero_Female_FullBody');
  });

  it('lists the characters first and marks hair and brows as attachments', () => {
    const groups = groupModelFiles(CHARACTERS);
    expect(groups.slice(0, 2).map((g) => [g.name, g.looksLikeAttachment])).toEqual([
      ['Superhero_Female_FullBody', false],
      ['Superhero_Male_FullBody', false],
    ]);
    expect(groups.slice(2).every((g) => g.looksLikeAttachment)).toBe(true);
  });

  it('keeps an in-place library and its root-motion twin apart', () => {
    const groups = groupModelFiles(LIBRARY);
    expect(groups.map((g) => [g.name, g.preferred.format])).toEqual([
      ['UAL1_Standard', 'glb'],
      ['UAL1_Standard_RM', 'glb'],
    ]);
  });

  it('ignores textures, docs and archiver droppings', () => {
    expect(
      groupModelFiles(['a/T_Body.png', 'README.txt', '__MACOSX/._hero.fbx', 'hero.FBX']).map((g) => g.name),
    ).toEqual(['hero']);
  });
});

describe('pickArchiveFile', () => {
  const groups = groupModelFiles(CHARACTERS);

  it('takes a chosen group by key, or a chosen file by path', () => {
    expect(pickArchiveFile(groups, 'superhero_male_fullbody')?.format).toBe('gltf');
    const fbx = groups[0]!.files.find((f) => f.format === 'fbx')!;
    expect(pickArchiveFile(groups, fbx.path)).toEqual(fbx);
  });

  // Several assets and none chosen is not the converter's call to make.
  it('refuses to guess among several groups', () => {
    expect(pickArchiveFile(groups, null)).toBeNull();
    expect(pickArchiveFile(groups, 'nobody')).toBeNull();
  });

  it('takes the only group when there is one', () => {
    expect(pickArchiveFile(groupModelFiles(['m/hero.fbx', 'm/hero.glb']), null)?.path).toBe('m/hero.glb');
  });
});

describe('isNestedArchive', () => {
  it('sees a .rar inside a .zip — the sci-fi girl pack ships one', () => {
    expect(isNestedArchive('source/girl_complete_03.rar.rar')).toBe(true);
    expect(isNestedArchive('textures/body.jpg')).toBe(false);
  });
});
