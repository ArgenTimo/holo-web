/**
 * Converter configuration (08 §8.2, 11 §11.5).
 */

import { resolve } from 'node:path';

import { parseOutputFormats, type RuntimeFormat } from '@holo/shared';

export interface ConverterConfig {
  blenderBin: string;
  /** Seconds before a job is killed and becomes eligible for its one retry. */
  timeoutS: number;
  outputFormats: RuntimeFormat[];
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
    outputFormats: parseOutputFormats(env['OUTPUT_FORMATS']),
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
