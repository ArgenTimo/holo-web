#!/usr/bin/env node
/**
 * Periodic snapshots of the emulator state (T5).
 *
 * The emulators export their data only on a clean exit (`--export-on-exit`).
 * `kill -9`, a closed laptop lid that ends in an OOM kill, a background task's
 * timeout — and everything since the last clean exit is gone. The owner lost an
 * uploaded model exactly that way, twice. This takes a snapshot every few
 * minutes while the emulators run.
 *
 * A snapshot never leaves the data directory half-written: it is exported to
 * `<dir>.next`, and only a complete export (it has its metadata file) replaces
 * `<dir>`, by two renames. If the process dies between those renames, `<dir>`
 * is missing and `<dir>.prev` is intact — `--recover` puts it back, and
 * `scripts/lib.sh` runs that before every start.
 *
 *   node scripts/emulator-snapshot.mjs --every 120   loop; 0 disables
 *   node scripts/emulator-snapshot.mjs --once        one snapshot
 *   node scripts/emulator-snapshot.mjs --recover     repair an interrupted swap
 *
 * An export of ~10 GB takes minutes. It used to be cut off at 2 minutes: the
 * CLI was killed, the emulator went on writing a `firebase-export-*` folder
 * in the project root that nobody finished, the next snapshot started on top
 * of it, and none completed — 37 GB of half-exports filled the disk and took
 * the stand down (2026-10-02). Now an export has 30 minutes, the next one
 * waits at least three times as long as the last took, and the emulator's
 * abandoned folders are removed before each one.
 */

import { execFile } from 'node:child_process';
import { existsSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = resolve(ROOT, '.emulator-data');
const METADATA = 'firebase-export-metadata.json';
const PROJECT = 'demo-holo-web';

export function isCompleteExport(dir) {
  return existsSync(resolve(dir, METADATA));
}

/**
 * Makes `dataDir` a complete export again after an interrupted swap.
 * @returns what it did, for the log.
 */
export function recover(dataDir = DATA_DIR) {
  const prev = `${dataDir}.prev`;
  const next = `${dataDir}.next`;
  // A half-written export is worth nothing; never import from it.
  if (existsSync(next)) rmSync(next, { recursive: true, force: true });

  if (isCompleteExport(dataDir)) {
    if (existsSync(prev)) rmSync(prev, { recursive: true, force: true });
    return 'ok';
  }
  if (isCompleteExport(prev)) {
    if (existsSync(dataDir)) rmSync(dataDir, { recursive: true, force: true });
    renameSync(prev, dataDir);
    return 'restored-previous';
  }
  return 'nothing-to-recover';
}

/**
 * Replaces `dataDir` with the complete export in `next`.
 * @throws when `next` is not a complete export — the old data stays.
 */
export function swapIn(next, dataDir = DATA_DIR) {
  if (!isCompleteExport(next)) {
    throw new Error(`refusing to swap in an incomplete export: ${next}`);
  }
  const prev = `${dataDir}.prev`;
  if (existsSync(prev)) rmSync(prev, { recursive: true, force: true });
  if (existsSync(dataDir)) renameSync(dataDir, prev);
  renameSync(next, dataDir);
  rmSync(prev, { recursive: true, force: true });
}

const EXPORT_TIMEOUT_MS = 30 * 60_000;

/**
 * The emulator exports into `firebase-export-<random>` in its working
 * directory and moves the result to the target when done. One left behind is
 * an export that never finished. Called only between snapshots, when none of
 * ours is running; one touched in the last minute is left alone all the same.
 * @returns how many were removed.
 */
export function removeAbandonedExports(root = ROOT, now = Date.now()) {
  let removed = 0;
  for (const name of readdirSync(root)) {
    if (!/^firebase-export-[0-9]+[A-Za-z0-9]*$/.test(name)) continue;
    const dir = resolve(root, name);
    if (isCompleteExport(dir) || now - statSync(dir).mtimeMs < 60_000) continue;
    rmSync(dir, { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}

/** Runs `firebase emulators:export` into `target`. */
export function exportTo(target) {
  return new Promise((settle, fail) => {
    execFile(
      'firebase',
      ['emulators:export', target, '--project', PROJECT, '--force'],
      { cwd: ROOT, timeout: EXPORT_TIMEOUT_MS },
      (error, stdout, stderr) => (error ? fail(new Error(`${error.message}\n${stderr}`)) : settle(stdout)),
    );
  });
}

export async function snapshot(dataDir = DATA_DIR, runExport = exportTo) {
  // The emulators run in the project root, where the data directory is too.
  const abandoned = removeAbandonedExports(dirname(dataDir));
  if (abandoned > 0) console.warn(`[snapshot] убраны брошенные недописанные экспорты: ${abandoned}`);
  const next = `${dataDir}.next`;
  if (existsSync(next)) rmSync(next, { recursive: true, force: true });
  await runExport(next);
  swapIn(next, dataDir);
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--recover')) {
    const outcome = recover();
    if (outcome === 'restored-previous') {
      console.log('[snapshot] прошлый снимок прерван — данные восстановлены из предыдущего.');
    }
    return;
  }

  if (args.includes('--once')) {
    await snapshot();
    console.log(`[snapshot] сохранено в ${DATA_DIR}`);
    return;
  }

  const index = args.indexOf('--every');
  const seconds = index === -1 ? 120 : Number(args[index + 1]);
  if (!Number.isFinite(seconds) || seconds < 0) {
    console.error(`[snapshot] --every needs a number of seconds, got "${args[index + 1]}"`);
    process.exit(1);
  }
  if (seconds === 0) return;

  let stopping = false;
  process.on('SIGTERM', () => (stopping = true));
  process.on('SIGINT', () => (stopping = true));

  // The emulators take a while to come up; the first snapshot waits a period.
  // A big export is not started again before three of its own durations
  // have passed: the stand is not kept busy copying itself.
  let pause = seconds;
  for (;;) {
    for (let waited = 0; waited < pause && !stopping; waited += 1) {
      await new Promise((settle) => setTimeout(settle, 1000));
    }
    if (stopping) return;
    const started = Date.now();
    try {
      await snapshot();
      const took = Math.round((Date.now() - started) / 1000);
      pause = Math.max(seconds, took * 3);
      console.log(`[snapshot] ${new Date().toLocaleTimeString('ru-RU')} — данные эмуляторов сохранены за ${took} с`);
    } catch (error) {
      // Emulators not up yet, or going down: the previous snapshot stays.
      console.warn(`[snapshot] не удалось: ${String(error.message).split('\n')[0]}`);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error('[snapshot]', error);
    process.exit(1);
  });
}
