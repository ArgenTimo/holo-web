/**
 * The upload page lists an archive's files from its central directory alone
 * (zip-listing.ts), so a 130 MB pack is not read to show sixty names.
 */
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { ZipListingError, listZipEntries } from '../src/lib/zip-listing';

function zipOf(files: Record<string, string>): Blob {
  return new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))]);
}

describe('listZipEntries', () => {
  it('lists every file, in folders, leaving the folders out', async () => {
    const names = await listZipEntries(
      zipOf({
        'Universal Base Characters[Standard]/Base Characters/Unity/Superhero_Male_FullBody.fbx': 'x',
        'Universal Base Characters[Standard]/Base Characters/Godot - UE/Superhero_Male_FullBody.gltf': 'y',
        'README.txt': 'z',
      }),
    );
    expect(names.sort()).toEqual([
      'README.txt',
      'Universal Base Characters[Standard]/Base Characters/Godot - UE/Superhero_Male_FullBody.gltf',
      'Universal Base Characters[Standard]/Base Characters/Unity/Superhero_Male_FullBody.fbx',
    ]);
  });

  it('reads UTF-8 names', async () => {
    expect(await listZipEntries(zipOf({ 'модели/Ирис.fbx': 'x' }))).toEqual(['модели/Ирис.fbx']);
  });

  it('finds the directory behind a long archive comment', async () => {
    const bytes = zipSync({ 'a.glb': strToU8('x') }, { comment: 'c'.repeat(60_000) } as never);
    expect(await listZipEntries(new Blob([bytes]))).toEqual(['a.glb']);
  });

  it('refuses a file that is not a zip', async () => {
    await expect(listZipEntries(new Blob(['not a zip at all']))).rejects.toThrow(ZipListingError);
  });
});
