/**
 * The temporary directory a job works in, and unpacking a `.zip` (11 §11.2).
 */

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

import { unzipSync, zipSync } from 'fflate';

import {
  MODEL_FILE_FORMATS,
  groupModelFiles,
  isNestedArchive,
  pickArchiveFile,
  type ArchiveGroup,
  type SourceFormat,
} from '@holo/shared';

export interface JobWorkspace {
  dir: string;
  dispose(): Promise<void>;
}

export async function createWorkspace(): Promise<JobWorkspace> {
  const dir = await mkdtemp(join(tmpdir(), 'holo-job-'));
  return {
    dir,
    dispose: () => rm(dir, { recursive: true, force: true }),
  };
}

/**
 * Runs `work` in a fresh temp directory and removes it afterwards.
 *
 * The `await` before `work(...)` is the whole point. Written as
 * `return work(dir)` inside a `try/finally`, the finally runs as soon as the
 * expression is *evaluated*, not when its promise settles — so the directory
 * is deleted while the work that reads it is still running. That was a real
 * bug here: with one output format nothing read the directory afterwards and
 * the race stayed invisible; adding USDZ made it fail every time, as
 * "Please select a file" from Blender.
 *
 * Callers use this instead of pairing createWorkspace with their own
 * try/finally, so the mistake has one place to be made and it is made
 * correctly.
 */
export async function withWorkspace<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const workspace = await createWorkspace();
  try {
    return await work(workspace.dir);
  } finally {
    await workspace.dispose();
  }
}

export class ZipContentError extends Error {
  constructor(
    message: string,
    /** The validation code the failure is reported under (04 §4.4). */
    readonly code: 'ZIP_NO_MODEL' | 'SOURCE_FORMAT_UNSUPPORTED' = 'ZIP_NO_MODEL',
  ) {
    super(message);
    this.name = 'ZipContentError';
  }
}

/**
 * Refuses a path that would escape the extraction directory.
 *
 * An archive entry named `../../etc/cron.d/x` is the classic zip-slip; the
 * operator is trusted locally, but this code is the part that would be
 * reachable from the internet first (07 §7.2 item 10).
 */
export function isSafeArchivePath(entryName: string): boolean {
  if (entryName === '' || entryName.startsWith('/') || entryName.startsWith('\\')) return false;
  if (/^[a-zA-Z]:/.test(entryName)) return false;
  const normalised = normalize(entryName);
  return !normalised.startsWith('..') && !normalised.split(sep).includes('..');
}

export interface ExtractedArchive {
  /** Path of the model file picked. */
  modelPath: string;
  modelExtension: SourceFormat;
  /** Every file written, relative to the extraction directory, for the log. */
  entries: string[];
  /** Every asset found, so a log can say what else the archive held. */
  groups: ArchiveGroup[];
}

const execFileAsync = promisify(execFile);

/**
 * Unpacks a `.rar`, `.7z` or `.zip` with `unar`, or `7z` where `unar` is
 * missing. `7z` from p7zip cannot open RAR5 ("Unsupported Method" on the
 * sci-fi girl pack, 2026-09-28); `unar` can.
 */
async function unpackWithTool(archive: string, intoDir: string): Promise<void> {
  await mkdir(intoDir, { recursive: true });
  try {
    await execFileAsync('unar', ['-quiet', '-force-overwrite', '-no-directory', '-output-directory', intoDir, archive], {
      timeout: 300_000,
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new ZipContentError(`Архив не распаковывается: ${archive.split(sep).pop()} (${String((error as Error).message).split('\n')[0]})`);
    }
    try {
      await execFileAsync('7z', ['x', '-y', `-o${intoDir}`, archive], { timeout: 300_000, maxBuffer: 16 * 1024 * 1024 });
    } catch (fallback) {
      if ((fallback as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new ZipContentError('Не найден распаковщик: установите unar (sudo apt install unar), 08 §8.1.');
      }
      throw new ZipContentError(`Архив не распаковывается: ${archive.split(sep).pop()}`);
    }
  }
}

async function unpackZip(archive: string, intoDir: string): Promise<void> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(await readFile(archive)));
  } catch (error) {
    throw new ZipContentError(
      `Архив не читается: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  for (const [name, bytes] of Object.entries(files)) {
    // Directory entries carry no bytes.
    if (name.endsWith('/')) continue;
    if (!isSafeArchivePath(name)) {
      throw new ZipContentError(`Архив содержит небезопасный путь: ${name}`);
    }
    const target = resolve(intoDir, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
}

/** Every regular file under `dir`, relative, `/`-separated; refuses links. */
async function listFiles(dir: string, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      // A link inside an archive can point anywhere on this machine; the
      // tools resolve it on extraction, so it is refused here (07 §7.2).
      throw new ZipContentError(`Архив содержит ссылку на файл вне архива: ${rel}`);
    }
    if (entry.isDirectory()) out.push(...(await listFiles(dir, rel)));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

/** How deep archives inside archives are opened: a pack in a pack in a pack. */
const NESTING_LIMIT = 3;

/**
 * Unpacks an uploaded archive — `.zip`, `.rar` or `.7z` — and every archive
 * inside it, groups the model files by asset (`groupModelFiles`), and picks
 * the one to convert: `entry`, which the web client sets when the operator
 * chose from several (a group key or a file path), or the only asset there is.
 *
 * The whole archive is written out, not just the model, so the model's
 * relative texture paths resolve beside it (11 §11.6).
 */
export async function extractArchive(
  archivePath: string,
  format: SourceFormat,
  intoDir: string,
  entry: string | null = null,
): Promise<ExtractedArchive> {
  if (format === 'zip') await unpackZip(archivePath, intoDir);
  else await unpackWithTool(archivePath, intoDir);

  const expanded = new Set<string>();
  for (let depth = 0; depth < NESTING_LIMIT; depth += 1) {
    const nested = (await listFiles(intoDir)).filter((rel) => isNestedArchive(rel) && !expanded.has(rel));
    if (nested.length === 0) break;
    for (const rel of nested) {
      expanded.add(rel);
      // Beside the archive, in a folder of its own: `girl.rar.rar` ->
      // `girl.rar.rar.unpacked/…`, so its textures sit next to its model.
      await unpackWithTool(join(intoDir, rel), join(intoDir, `${rel}.unpacked`));
    }
  }

  const entries = (await listFiles(intoDir)).filter(
    (rel) => !rel.split('/').some((part) => part === '__MACOSX' || part.startsWith('._')),
  );
  const groups = groupModelFiles(entries);

  if (groups.length === 0) {
    throw new ZipContentError(
      `В архиве нет модели: ни одного файла ${MODEL_FILE_FORMATS.map((e) => `.${e}`).join(', ')}.`,
    );
  }

  const picked = pickArchiveFile(groups, entry);
  if (!picked) {
    const names = groups.map((group) => group.name).join(', ');
    throw new ZipContentError(
      entry
        ? `В архиве нет «${entry}». Есть: ${names}.`
        : `В архиве ${groups.length} моделей: ${names}. Загрузите архив через страницу «Загрузить» — ` +
            'она предложит выбрать, какие из них добавить.',
    );
  }

  return {
    modelPath: join(intoDir, picked.path),
    modelExtension: picked.format,
    entries,
    groups,
  };
}

/**
 * Packs the files directly in `dir` into a `.zip` at `zipPath` — the OBJ
 * delivery (11 §11.4): `model.obj`, `model.mtl` and the textures they name,
 * side by side, so the `.mtl`'s bare file names resolve once unpacked.
 */
export async function zipDirectory(dir: string, zipPath: string): Promise<void> {
  const names = (await readdir(dir, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  if (names.length === 0) throw new Error(`nothing to pack in ${dir}`);

  const files: Record<string, Uint8Array> = {};
  for (const name of names) files[name] = await readFile(join(dir, name));
  // A fixed timestamp, so the same export packs to the same bytes and the
  // same content_hash: an unchanged republish must stay unchanged (03 §3.3).
  await writeFile(zipPath, zipSync(files, { mtime: new Date('2000-01-01T00:00:00Z') }));
}
