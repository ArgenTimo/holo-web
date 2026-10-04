/**
 * T5 — the local stand: what listens on the network, and how its data survives
 * a process that is killed rather than stopped.
 *
 * Here rather than beside the scripts because this workspace already runs
 * vitest; nothing below is specific to the functions.
 */

import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// @ts-expect-error — a plain ES module script, without type declarations.
import { exportTo, isCompleteExport, recover, removeAbandonedExports, snapshot, swapIn } from '../../scripts/emulator-snapshot.mjs';

const ROOT = resolve(__dirname, '../..');

describe('firebase.json — who can reach what (07 §7.2)', () => {
  async function emulators(): Promise<Record<string, { host: string }>> {
    return JSON.parse(await readFile(join(ROOT, 'firebase.json'), 'utf8')).emulators;
  }

  // The panel is the database console, with no password.
  it('serves the emulator panel to this laptop only', async () => {
    expect((await emulators())['ui']?.host).toBe('127.0.0.1');
  });

  it('keeps Hosting and Functions on the network: the phone needs them', async () => {
    const config = await emulators();
    expect(config['hosting']?.host).toBe('0.0.0.0');
    expect(config['functions']?.host).toBe('0.0.0.0');
  });
});

describe('emulator snapshots', () => {
  let dir: string;
  let data: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'holo-snapshot-test-'));
    data = join(dir, '.emulator-data');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function anExport(path: string, marker: string): Promise<void> {
    await mkdir(join(path, 'firestore_export'), { recursive: true });
    await writeFile(join(path, 'firebase-export-metadata.json'), '{}');
    await writeFile(join(path, 'firestore_export', 'firestore_export.overall_export_metadata'), 'meta');
    await writeFile(join(path, 'firestore_export', 'marker'), marker);
  }

  const marker = (path: string) => readFile(join(path, 'firestore_export', 'marker'), 'utf8');

  it('replaces the data with a complete new export', async () => {
    await anExport(data, 'old');
    await snapshot(data, (target: string) => anExport(target, 'new'));

    expect(await marker(data)).toBe('new');
    // One generation kept, for when the newest turns out broken.
    expect(await marker(`${data}.prev`)).toBe('old');
    expect(existsSync(`${data}.next`)).toBe(false);
  });

  // The whole point: a failed snapshot must not cost the last good one.
  it('keeps the old data when the export fails', async () => {
    await anExport(data, 'old');
    await expect(
      snapshot(data, async () => {
        throw new Error('emulators going down');
      }),
    ).rejects.toThrow();

    expect(await marker(data)).toBe('old');
  });

  // 2026-10-02: a snapshot taken while a restarted emulator was still loading
  // its files had two of them, replaced the good one, and the files were lost.
  async function withFiles(path: string, marker: string, files: number): Promise<void> {
    await anExport(path, marker);
    await mkdir(join(path, 'storage_export', 'blobs'), { recursive: true });
    for (let i = 0; i < files; i += 1) await writeFile(join(path, 'storage_export', 'blobs', `b${i}`), 'x');
  }

  it('refuses a snapshot with far fewer files than the one it would replace', async () => {
    await withFiles(data, 'full', 40);
    await expect(snapshot(data, (target: string) => withFiles(target, 'empty', 2))).rejects.toThrow(/НЕ принят/);

    expect(await marker(data)).toBe('full');
    expect(existsSync(`${data}.next`)).toBe(false);
  });

  it('takes a smaller one when told the shrink is deliberate, and a normal change always', async () => {
    await withFiles(data, 'full', 40);
    await snapshot(data, (target: string) => withFiles(target, 'fewer', 35));
    expect(await marker(data)).toBe('fewer');

    await snapshot(data, (target: string) => withFiles(target, 'cleaned', 2), { acceptShrink: true });
    expect(await marker(data)).toBe('cleaned');
  });

  it('runs one snapshot at a time', async () => {
    await anExport(data, 'old');
    let release!: () => void;
    const first = snapshot(data, (target: string) => new Promise<void>((done) => (release = () => void anExport(target, 'first').then(done))));
    await new Promise((settle) => setTimeout(settle, 10));
    await expect(snapshot(data, (target: string) => anExport(target, 'second'))).rejects.toThrow(/уже идёт/);
    release();
    await first;
    expect(await marker(data)).toBe('first');
    expect(existsSync(`${data}.lock`)).toBe(false);
  });

  it('refuses to swap in an export without its metadata', async () => {
    await anExport(data, 'old');
    await mkdir(`${data}.next`);

    expect(() => swapIn(`${data}.next`, data)).toThrow(/incomplete/);
    expect(await marker(data)).toBe('old');
  });

  // 2026-10-03: a reboot during a write left every small file of the data at
  // 0 bytes. Such data is broken; the snapshot before it comes back, and the
  // broken one is set aside, not deleted — its stored files may be whole.
  it('treats an export with empty metadata as broken and brings back the previous one', async () => {
    await anExport(`${data}.prev`, 'previous');
    await mkdir(join(data, 'firestore_export'), { recursive: true });
    await writeFile(join(data, 'firebase-export-metadata.json'), '');
    await writeFile(join(data, 'firestore_export', 'firestore_export.overall_export_metadata'), '');

    expect(isCompleteExport(data)).toBe(false);
    expect(recover(data)).toBe('restored-previous');
    expect(await marker(data)).toBe('previous');
    const { readdir } = await import('node:fs/promises');
    expect((await readdir(join(dir, '.emulator-backups'))).some((n) => n.startsWith('broken-'))).toBe(true);
  });

  // Killed between the two renames: the data is only in .prev.
  // 2026-10-02: exports cut off by a timeout left firebase-export-* folders
  // behind, 37 GB of them, until the disk was full.
  it('removes the emulator\'s abandoned export folders, and only those', async () => {
    const { mkdir, utimes, writeFile } = await import('node:fs/promises');
    const old = new Date(Date.now() - 10 * 60_000);
    const abandoned = join(dir, 'firebase-export-1790928678579CID0ZW');
    const finished = join(dir, 'firebase-export-1790928678580AbCdEf');
    const running = join(dir, 'firebase-export-1790928678581XyZ123');
    const mine = join(dir, 'firebase-export-notes');
    for (const d of [abandoned, finished, running, mine]) await mkdir(join(d, 'storage_export'), { recursive: true });
    await writeFile(join(finished, 'firebase-export-metadata.json'), '{}');
    for (const d of [abandoned, finished, mine]) await utimes(d, old, old);

    expect(removeAbandonedExports(dir)).toBe(1);
    expect(existsSync(abandoned)).toBe(false);
    expect([finished, running, mine].every((d) => existsSync(d))).toBe(true);
  });

  it('restores the previous snapshot after an interrupted swap', async () => {
    await anExport(`${data}.prev`, 'previous');
    await mkdir(`${data}.next`);

    expect(recover(data)).toBe('restored-previous');
    expect(await marker(data)).toBe('previous');
    expect(existsSync(`${data}.next`)).toBe(false);
  });

  it('leaves complete data alone', async () => {
    await anExport(data, 'current');
    expect(recover(data)).toBe('ok');
    expect(isCompleteExport(data)).toBe(true);
  });
});

async function emulatorsRunning(): Promise<boolean> {
  try {
    const response = await fetch('http://127.0.0.1:4400/emulators', { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

describe.skipIf(!(await emulatorsRunning()))('a real snapshot of the running emulators', () => {
  it('produces a complete export while they keep running', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'holo-snapshot-live-'));
    try {
      await exportTo(join(dir, 'export'));
      expect(isCompleteExport(join(dir, 'export'))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  // The stand holds ~10 GB of files: an export takes minutes (2026-10-02).
  }, 15 * 60_000);
});

describe('load_env — `npm run share` overrides .env for one session (12 §12.2)', () => {
  let dir: string;

  beforeEach(async () => {
    // lib.sh finds the repository root from its own location, so a copy in a
    // temporary scripts/ reads the temporary .env beside it.
    dir = await mkdtemp(join(tmpdir(), 'holo-load-env-test-'));
    await mkdir(join(dir, 'scripts'));
    await copyFile(join(ROOT, 'scripts/lib.sh'), join(dir, 'scripts/lib.sh'));
    await writeFile(
      join(dir, '.env'),
      'PUBLIC_BASE_URL=http://192.168.1.20:5000\nWEB_PORT=5173\nOPERATOR_EMAIL=op@holo.local\n',
    );
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function loadEnv(env: Record<string, string>): { status: number | null; stdout: string } {
    const clean = { ...process.env };
    delete clean['PUBLIC_BASE_URL'];
    delete clean['WEB_PORT'];
    const result = spawnSync(
      'bash',
      ['-c', `. "${dir}/scripts/lib.sh" && load_env && echo "$PUBLIC_BASE_URL $WEB_PORT $OPERATOR_EMAIL"`],
      { env: { ...clean, ...env }, encoding: 'utf8' },
    );
    return { status: result.status, stdout: result.stdout.trim().split('\n').pop() ?? '' };
  }

  it('uses .env when nothing is given on the command line', () => {
    expect(loadEnv({})).toEqual({ status: 0, stdout: 'http://192.168.1.20:5000 5173 op@holo.local' });
  });

  it('keeps a PUBLIC_BASE_URL and WEB_PORT given on the command line, and the rest of .env', () => {
    expect(loadEnv({ PUBLIC_BASE_URL: 'https://a-b-c.trycloudflare.com', WEB_PORT: '5180' })).toEqual({
      status: 0,
      stdout: 'https://a-b-c.trycloudflare.com 5180 op@holo.local',
    });
  });

  it('still refuses localhost when it comes from the command line', () => {
    expect(loadEnv({ PUBLIC_BASE_URL: 'http://localhost:5000' }).status).toBe(1);
  });
});

describe('npm run share — one copy at a time', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'holo-share-test-'));
    await mkdir(join(dir, 'scripts'));
    await mkdir(join(dir, '.share'));
    await copyFile(join(ROOT, 'scripts/lib.sh'), join(dir, 'scripts/lib.sh'));
    await copyFile(join(ROOT, 'scripts/share.sh'), join(dir, 'scripts/share.sh'));
    await writeFile(join(dir, '.env'), 'PUBLIC_BASE_URL=http://192.168.1.20:5000\n');
    await writeFile(join(dir, '.share/url'), 'https://first-copy.trycloudflare.com\n');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('refuses while another copy runs, and leaves its address alone', async () => {
    // This test process stands in for the running copy: its pid is alive.
    await writeFile(join(dir, '.share/pid'), `${process.pid}\n`);

    // Should the guard ever fail, the script must not reach a real tunnel: a
    // cloudflared that exits at once makes it stop at the next step.
    await mkdir(join(dir, 'bin'));
    await writeFile(join(dir, 'bin/cloudflared'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });

    const result = spawnSync('bash', [join(dir, 'scripts/share.sh')], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env['PATH']}` },
    });

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('уже запущен');
    expect(result.stdout).toContain('https://first-copy.trycloudflare.com');
    expect(await readFile(join(dir, '.share/url'), 'utf8')).toBe('https://first-copy.trycloudflare.com\n');
    expect(await readFile(join(dir, '.share/pid'), 'utf8')).toBe(`${process.pid}\n`);
  });
});
