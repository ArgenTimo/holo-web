/**
 * Converter configuration (08 §8.2, 11 §11.5).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { resolveOutputFormats, sameOutputFormats, type RuntimeFormat } from '@holo/shared';

export interface ConverterConfig {
  blenderBin: string;
  /** Seconds before a job is killed and becomes eligible for its one retry. */
  timeoutS: number;
  outputFormats: RuntimeFormat[];
  /** Listed in `OUTPUT_FORMATS` but switched off (decision 0022). */
  disabledFormats: RuntimeFormat[];
  /** Directory holding normalize.py and friends. */
  blenderScriptsDir: string;
  /** How often the queue is polled when it was empty. */
  pollIntervalMs: number;
  /** How long a claim is held before another worker may take the job over. */
  leaseSeconds: number;
  /** 11 §11.5: at most one retry. */
  maxAttempts: number;
}

export function loadConverterConfig(env: NodeJS.ProcessEnv = process.env): ConverterConfig {
  const timeoutS = Number(env['CONVERSION_TIMEOUT_S'] ?? 300);
  if (!Number.isFinite(timeoutS) || timeoutS <= 0) {
    throw new Error(`CONVERSION_TIMEOUT_S must be a positive number, got "${env['CONVERSION_TIMEOUT_S']}"`);
  }

  return {
    blenderBin: env['BLENDER_BIN'] || 'blender',
    timeoutS,
    ...(({ formats, disabled }) => ({ outputFormats: formats, disabledFormats: disabled }))(
      resolveOutputFormats(env),
    ),
    // `__dirname` is `lib/` after the build; the scripts sit beside it in the
    // package, not inside the compiled output.
    blenderScriptsDir: resolve(__dirname, '../blender'),
    // The queue is local and nearly always empty; a second is responsive
    // without being a busy loop.
    pollIntervalMs: Number(env['CONVERTER_POLL_MS'] ?? 1000),
    // Comfortably longer than a job may run, so a live worker never loses its
    // own claim (11 §11.5).
    leaseSeconds: timeoutS * 2,
    maxAttempts: 2,
  };
}

/** `functions/.env`, which `scripts/lib.sh` writes from the root `.env` at start. */
export const FUNCTIONS_ENV_PATH = resolve(__dirname, '../../../functions/.env');

export function readEnvFile(path: string): Record<string, string> | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  const values: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) values[match[1] as string] = match[2] as string;
  }
  return values;
}

/**
 * Two processes read `OUTPUT_FORMATS` at start: the functions, which decide
 * what a job asks for and what publishing requires, and this worker. Edit
 * `.env` and restart only one of them, and they disagree without a word.
 *
 * @returns why the worker must not start, or `null` when they agree — or when
 *          there is no `functions/.env` to compare with (not a local stand).
 */
export function formatsDisagreeWithFunctions(
  config: Pick<ConverterConfig, 'outputFormats'>,
  functionsEnvPath: string = FUNCTIONS_ENV_PATH,
): string | null {
  const functionsEnv = readEnvFile(functionsEnvPath);
  if (functionsEnv === null) return null;
  const theirs = resolveOutputFormats(functionsEnv).formats;
  if (sameOutputFormats(theirs, config.outputFormats)) return null;
  return (
    `OUTPUT_FORMATS расходится: функции работают с «${theirs.join(',')}», ` +
    `конвертер — с «${config.outputFormats.join(',')}». ` +
    'Так публикация требует одно, а конвертер производит другое. ' +
    'Перезапустите `npm run dev` целиком — он заново раздаёт .env обоим (08 §8.2).'
  );
}

/**
 * The same disagreement, seen from one job: it was queued under a set of
 * formats this worker was not started with.
 */
export function jobFormatsDisagree(
  targetFormats: readonly RuntimeFormat[],
  config: Pick<ConverterConfig, 'outputFormats'>,
): string | null {
  if (sameOutputFormats(targetFormats, config.outputFormats)) return null;
  return (
    `Задача поставлена с форматами «${targetFormats.join(',')}», а конвертер запущен ` +
    `с «${config.outputFormats.join(',')}» — OUTPUT_FORMATS менялся без перезапуска. ` +
    'Перезапустите `npm run dev` и загрузите файл заново.'
  );
}
