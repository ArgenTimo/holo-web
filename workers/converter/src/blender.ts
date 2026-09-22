/**
 * Running Blender (11 §11.1).
 *
 * Parameters go in as a JSON file and results come back as a JSON file, rather
 * than through flags and stdout. Blender writes a great deal to stdout that is
 * not ours, and a result file also means the absence of a result is detectable
 * — which is what catches a script that died before it could report.
 */

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export interface BlenderRun {
  ok: boolean;
  /** Whatever the script wrote, or `null` when it wrote nothing. */
  result: Record<string, unknown> | null;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
}

export interface BlenderOptions {
  blenderBin: string;
  scriptsDir: string;
  script: string;
  params: Record<string, unknown>;
  timeoutS: number;
}

/** Keeps a job's log bounded: the last 16 KB of each stream (11 §11.5). */
export const LOG_TAIL_BYTES = 16 * 1024;

export function tailLog(text: string): string {
  return text.length <= LOG_TAIL_BYTES ? text : text.slice(-LOG_TAIL_BYTES);
}

export async function runBlender(options: BlenderOptions): Promise<BlenderRun> {
  const describeParams = () =>
    `${options.script} ${JSON.stringify(options.params)}`;

  // A directory of its own per run: a result file left over from a previous
  // job would otherwise be read as this job's, and a failed script would look
  // like a success.
  const dir = await mkdtemp(join(tmpdir(), 'holo-blender-'));
  const paramsPath = join(dir, 'params.json');
  const resultPath = join(dir, 'result.json');
  const started = Date.now();

  try {
    await writeFile(paramsPath, JSON.stringify({ ...options.params, result_path: resultPath }));

    const run = await new Promise<Omit<BlenderRun, 'result' | 'ok' | 'durationMs'>>((settle) => {
      const child = spawn(
        options.blenderBin,
        [
          '-b',
          // No add-ons, no user preferences, and crucially no --enable-autoexec:
          // a .blend cannot run its embedded scripts (07 §7.1).
          '--factory-startup',
          '--python',
          resolve(options.scriptsDir, options.script),
          '--',
          paramsPath,
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );

      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, options.timeoutS * 1000);

      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      child.on('error', (error) => {
        clearTimeout(timer);
        settle({
          stdout,
          stderr: `${stderr}\n${error.message}`,
          exitCode: null,
          timedOut,
        });
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        settle({ stdout, stderr, exitCode: code, timedOut });
      });
    });

    let result: Record<string, unknown> | null = null;
    try {
      result = JSON.parse(await readFile(resultPath, 'utf8')) as Record<string, unknown>;
    } catch {
      // No result file: the script never reached its own error handling.
      result = null;
    }

    return {
      ok: result?.['ok'] === true && !run.timedOut,
      result,
      // The invocation goes at the head of stdout so the job log says what was
      // run, not only what came back.
      stdout: tailLog(`$ ${describeParams()}\n${run.stdout}`),
      stderr: tailLog(run.stderr),
      exitCode: run.exitCode,
      timedOut: run.timedOut,
      durationMs: Date.now() - started,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * A readable reason for a run that produced no usable result.
 *
 * The parameters are included: a job log that does not say what was run is a
 * log you have to reproduce by hand before you can read it.
 */
export function describeBlenderFailure(run: BlenderRun): string {
  if (run.timedOut) return 'Blender не уложился в отведённое время и был остановлен.';
  if (run.result === null) {
    return `Blender завершился с кодом ${run.exitCode ?? '—'} и не оставил результата. ${
      run.stderr.trim().split('\n').slice(-3).join(' ') || ''
    }`.trim();
  }
  const error = run.result['error'];
  return typeof error === 'string' && error !== ''
    ? error
    : `Blender завершился с кодом ${run.exitCode ?? '—'}.`;
}

export async function blenderVersion(blenderBin: string): Promise<string | null> {
  return new Promise((settle) => {
    const child = spawn(blenderBin, ['--version'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.on('error', () => settle(null));
    child.on('close', () => {
      const match = /Blender\s+(\S+)/.exec(out);
      settle(match ? (match[1] as string) : null);
    });
  });
}
