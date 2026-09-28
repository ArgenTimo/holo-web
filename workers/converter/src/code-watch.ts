/**
 * Whether the code this worker runs is still the code on disk.
 *
 * Node loads a module once. Rebuild `lib/`, `shared/dist` or edit a Blender
 * script under a running worker — `npm test` rebuilds all three — and the
 * worker keeps running what it loaded, while the Functions emulator reloads
 * the new functions at once. The two then disagree about what a job means:
 * on 2026-09-28 every upload failed with a formats error that said nothing
 * about the cause. A stale worker takes no jobs; they wait for a restart.
 *
 * The Blender scripts are read from disk on every job, so for them "stale"
 * is stricter than necessary — but a worker half on old code and half on new
 * is the same problem, and a restart settles it.
 */

import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

/** What this worker's behaviour is made of, as directories to fingerprint. */
export function workerCodeDirs(): string[] {
  return [
    // `__dirname` is `lib/` after the build: the worker itself.
    __dirname,
    resolve(__dirname, '../blender'),
    // `shared/dist/cjs`: the rules both the worker and the functions apply.
    dirname(require.resolve('@holo/shared')),
  ];
}

const CODE_FILE = /\.(js|cjs|mjs|py|json)$/;

async function codeFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out; // a directory that vanished mid-rebuild reads as empty
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__pycache__' || entry.name === 'node_modules') continue;
      out.push(...(await codeFiles(path)));
    } else if (CODE_FILE.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

/** sha256 over every code file's path and bytes, in a stable order. */
export async function codeFingerprint(dirs: readonly string[]): Promise<string> {
  const hash = createHash('sha256');
  for (const dir of dirs) {
    for (const path of (await codeFiles(dir)).sort()) {
      hash.update(path);
      hash.update('\0');
      try {
        hash.update(await readFile(path));
      } catch {
        hash.update('<unreadable>');
      }
      hash.update('\0');
    }
  }
  return hash.digest('hex');
}

async function newestMtime(dirs: readonly string[]): Promise<number> {
  let newest = 0;
  for (const dir of dirs) {
    for (const path of await codeFiles(dir)) {
      try {
        newest = Math.max(newest, (await stat(path)).mtimeMs);
      } catch {
        // gone between listing and stat: the next check sees the rebuild
      }
    }
  }
  return newest;
}

export const STALE_CODE_MESSAGE =
  'Код конвертера изменился на диске после его запуска — задачи не беру, чтобы не ' +
  'обработать их старым кодом. Перезапустите npm run share (или npm run dev); ' +
  'загрузки подождут в очереди.';

/**
 * Remembers the fingerprint at start and answers "stale or not".
 *
 * A check first compares modification times, which is a `stat` per file; the
 * content is hashed only when something was written. `tsc` rewrites files
 * whose content did not change, so a rebuild of the same code is not stale.
 */
export class CodeWatch {
  private constructor(
    private readonly dirs: readonly string[],
    private readonly fingerprint: string,
    private checkedMtime: number,
    private readonly settleMs: number,
    private stale = false,
  ) {}

  /**
   * @param settleMs how long to wait before believing a changed fingerprint:
   *                 a rebuild in progress has files half-written for a moment.
   */
  static async start(dirs: readonly string[] = workerCodeDirs(), settleMs = 2000): Promise<CodeWatch> {
    const mtime = await newestMtime(dirs);
    return new CodeWatch(dirs, await codeFingerprint(dirs), mtime, settleMs);
  }

  /** @returns why the worker must not take jobs, or `null`. Once stale, always stale. */
  async staleReason(): Promise<string | null> {
    if (this.stale) return STALE_CODE_MESSAGE;
    const mtime = await newestMtime(this.dirs);
    if (mtime === this.checkedMtime) return null;
    this.checkedMtime = mtime;
    if ((await codeFingerprint(this.dirs)) === this.fingerprint) return null;
    await new Promise((settle) => setTimeout(settle, this.settleMs));
    if ((await codeFingerprint(this.dirs)) === this.fingerprint) return null;
    this.stale = true;
    return STALE_CODE_MESSAGE;
  }
}
