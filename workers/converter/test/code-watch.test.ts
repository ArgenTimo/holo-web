/**
 * A worker whose code was rebuilt under it stops taking jobs (found
 * 2026-09-28: every upload failed with a formats error while the functions
 * ran new code and the worker old).
 */
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CodeWatch, STALE_CODE_MESSAGE, workerCodeDirs } from '../src/code-watch';

let dir: string;
let lib: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'holo-code-watch-'));
  lib = join(dir, 'lib');
  await mkdir(join(lib, 'nested'), { recursive: true });
  await writeFile(join(lib, 'index.js'), 'module.exports = 1;\n');
  await writeFile(join(lib, 'nested', 'rules.js'), 'module.exports = "glb";\n');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Moves a file's mtime forward, as a rebuild does even when nothing changed. */
async function touch(path: string, content: string): Promise<void> {
  await writeFile(path, content);
  const later = new Date(Date.now() + 5_000);
  await utimes(path, later, later);
}

describe('CodeWatch', () => {
  it('is not stale while nothing changed', async () => {
    const watch = await CodeWatch.start([lib], 10);
    expect(await watch.staleReason()).toBeNull();
  });

  // tsc rewrites every output file on a rebuild; the same code is not stale.
  it('is not stale after a rebuild that produced the same bytes', async () => {
    const watch = await CodeWatch.start([lib], 10);
    await touch(join(lib, 'index.js'), 'module.exports = 1;\n');
    expect(await watch.staleReason()).toBeNull();
  });

  it('is stale once the code on disk differs from what it started with', async () => {
    const watch = await CodeWatch.start([lib], 10);
    await touch(join(lib, 'nested', 'rules.js'), 'module.exports = "glb,usdz";\n');

    expect(await watch.staleReason()).toBe(STALE_CODE_MESSAGE);
  });

  it('stays stale, even if the file is changed back — only a restart settles it', async () => {
    const watch = await CodeWatch.start([lib], 10);
    await touch(join(lib, 'index.js'), 'module.exports = 2;\n');
    expect(await watch.staleReason()).toBe(STALE_CODE_MESSAGE);

    await touch(join(lib, 'index.js'), 'module.exports = 1;\n');
    expect(await watch.staleReason()).toBe(STALE_CODE_MESSAGE);
  });

  // A rebuild in progress: a file is half-written for a moment, then whole
  // again with the old bytes. That is not a code change.
  it('does not trust a difference that is gone by the second look', async () => {
    const watch = await CodeWatch.start([lib], 200);
    await touch(join(lib, 'index.js'), 'module.ex');
    setTimeout(() => void writeFile(join(lib, 'index.js'), 'module.exports = 1;\n'), 50);

    expect(await watch.staleReason()).toBeNull();
  });

  it('sees a new file as a change', async () => {
    const watch = await CodeWatch.start([lib], 10);
    await touch(join(lib, 'added.js'), 'x');
    expect(await watch.staleReason()).toBe(STALE_CODE_MESSAGE);
  });

  it('watches the worker, its Blender scripts and the shared rules', () => {
    const dirs = workerCodeDirs().map((d) => d.replaceAll('\\\\', '/'));
    expect(dirs.some((d) => d.endsWith('/blender'))).toBe(true);
    expect(dirs.some((d) => d.includes('shared/dist'))).toBe(true);
  });
});
