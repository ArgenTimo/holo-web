/**
 * 06 §6.3 — the confirmation shows what will change, file by file, by hash.
 */
import { describe, expect, it } from 'vitest';

import type { FileRef, FileSet } from '../src/domain';
import { describePublishChange, shortHash } from '../src/publish-diff';
import { T_CREATED } from './support/fixtures';

function ref(hash: string, sizeBytes = 1000, path = 'p'): FileRef {
  return { path, sizeBytes, contentHash: `sha256:${hash.repeat(64).slice(0, 64)}`, uploadedAt: T_CREATED };
}

function files(overrides: Partial<FileSet> = {}): FileSet {
  const glb = ref('a');
  return { source: ref('f'), canonical: glb, outputs: { glb }, thumbnail: ref('b'), ...overrides };
}

function roles(diff: ReturnType<typeof describePublishChange>) {
  return Object.fromEntries(diff.entries.map((e) => [e.role, e.change]));
}

describe('the first publish', () => {
  it('reports every file as added and moves to version 1', () => {
    const diff = describePublishChange(0, files(), null);

    expect(diff.toVersion).toBe(1);
    expect(diff.contentChanged).toBe(true);
    expect(roles(diff)).toEqual({ canonical: 'added', glb: 'added', thumbnail: 'added' });
  });
});

describe('publishing again', () => {
  const published = files();

  it('reports nothing changed and keeps the version', () => {
    const diff = describePublishChange(3, files(), published);

    expect(diff.contentChanged).toBe(false);
    expect(diff.toVersion).toBe(3);
    expect(roles(diff)).toEqual({
      canonical: 'unchanged',
      glb: 'unchanged',
      thumbnail: 'unchanged',
    });
  });

  // The whole point: the operator can see which bytes move.
  it('names the file whose hash moved, and shows both hashes', () => {
    const replaced = ref('c');
    const diff = describePublishChange(
      3,
      files({ canonical: replaced, outputs: { glb: replaced } }),
      published,
    );

    expect(diff.contentChanged).toBe(true);
    expect(diff.toVersion).toBe(4);
    expect(roles(diff)).toEqual({
      canonical: 'replaced',
      glb: 'replaced',
      thumbnail: 'unchanged',
    });

    const canonical = diff.entries.find((e) => e.role === 'canonical');
    expect(shortHash(canonical?.fromHash ?? null)).toBe('aaaaaaaa');
    expect(shortHash(canonical?.toHash ?? null)).toBe('cccccccc');
  });

  it('reports a thumbnail recaptured on its own', () => {
    const diff = describePublishChange(3, files({ thumbnail: ref('d') }), published);

    expect(roles(diff)).toEqual({
      canonical: 'unchanged',
      glb: 'unchanged',
      thumbnail: 'replaced',
    });
    expect(diff.toVersion).toBe(4);
  });

  // 11 §11.4 — widening OUTPUT_FORMATS adds a file without touching the rest.
  it('reports a newly produced format as added', () => {
    const diff = describePublishChange(
      3,
      files({ outputs: { glb: ref('a'), usdz: ref('e') } }),
      published,
    );

    expect(roles(diff)['usdz']).toBe('added');
    expect(roles(diff)['glb']).toBe('unchanged');
  });

  it('reports a format that is no longer produced as removed', () => {
    const withUsdz = files({ outputs: { glb: ref('a'), usdz: ref('e') } });
    const diff = describePublishChange(3, files(), withUsdz);

    expect(roles(diff)['usdz']).toBe('removed');
  });
});

describe('the source', () => {
  // 11 §11.3 — it is never published, so it can never be part of the change.
  it('is never mentioned, however it changed', () => {
    const diff = describePublishChange(3, files({ source: ref('z') }), files());

    expect(diff.entries.map((e) => e.role)).not.toContain('source');
    expect(diff.contentChanged).toBe(false);
  });
});

describe('shortHash', () => {
  it('drops the prefix and keeps eight characters', () => {
    expect(shortHash('sha256:0123456789abcdef')).toBe('01234567');
  });

  it('passes null through', () => {
    expect(shortHash(null)).toBeNull();
  });
});
