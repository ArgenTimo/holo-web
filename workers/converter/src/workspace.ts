/**
 * The temporary directory a job works in, and unpacking a `.zip` (11 §11.2).
 */

import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, resolve, sep } from 'node:path';

import { unzipSync, zipSync } from 'fflate';

import { OBJ_REJECTION, isSourceFormat, type SourceFormat } from '@holo/shared';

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

/** Model extensions, in the order a `.zip` is searched for one. */
const MODEL_EXTENSIONS: SourceFormat[] = ['blend', 'fbx', 'gltf', 'glb', 'obj', 'usdz'];

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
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
  /** Path of the one model file found inside. */
  modelPath: string;
  modelExtension: SourceFormat;
  /** Every file written, for the log. */
  entries: string[];
}

/**
 * Unpacks a `.zip` and finds the single model inside it.
 *
 * The point of accepting a `.zip` at all is that the model's relative texture
 * paths resolve once its neighbours are on disk beside it (11 §11.6), so the
 * whole archive is written out, not just the model.
 */
export async function extractArchive(
  zipBytes: Uint8Array,
  intoDir: string,
): Promise<ExtractedArchive> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zipBytes);
  } catch (error) {
    throw new ZipContentError(
      `Архив не читается: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const entries: string[] = [];
  const candidates: { path: string; extension: SourceFormat }[] = [];

  for (const [name, bytes] of Object.entries(files)) {
    // Directory entries carry no bytes.
    if (name.endsWith('/')) continue;
    if (!isSafeArchivePath(name)) {
      throw new ZipContentError(`Архив содержит небезопасный путь: ${name}`);
    }
    // Editor and archiver droppings, which would otherwise be counted as
    // candidate models or overwrite something.
    if (name.split('/').some((part) => part === '__MACOSX' || part.startsWith('._'))) continue;

    const target = resolve(intoDir, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
    entries.push(name);

    const extension = extensionOf(name);
    if (isSourceFormat(extension) && MODEL_EXTENSIONS.includes(extension)) {
      candidates.push({ path: target, extension });
    }
  }

  if (candidates.length === 0) {
    throw new ZipContentError(
      `В архиве нет модели. Ожидается ровно один файл: ${MODEL_EXTENSIONS.map((e) => `.${e}`).join(', ')}.`,
    );
  }
  if (candidates.length > 1) {
    throw new ZipContentError(
      `В архиве ${candidates.length} моделей — должна быть ровно одна: ${candidates
        .map((c) => c.path.slice(intoDir.length + 1))
        .join(', ')}.`,
    );
  }

  const only = candidates[0] as { path: string; extension: SourceFormat };
  // Refused on its own at upload; a .zip must not be the way around that. An
  // .obj has no skeleton, so nothing made from it could ever be published.
  if (only.extension === 'obj') {
    throw new ZipContentError(OBJ_REJECTION, 'SOURCE_FORMAT_UNSUPPORTED');
  }
  return { modelPath: only.path, modelExtension: only.extension, entries };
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
