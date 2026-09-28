/**
 * What the converter says about itself, and what the console makes of it.
 *
 * The worker writes `meta/converter` every few seconds (admin privileges; the
 * console only reads `meta`, 07 §7.1). Two failures had no visible symptom
 * before this: a worker whose code was rebuilt under it — it kept running the
 * old code while the functions ran the new, and uploads failed with a formats
 * error (found 2026-09-28) — and a worker that is not running at all, where
 * jobs just wait. With the stand in the background, the terminal that would
 * have said so is not in front of anyone.
 */

import type { RuntimeFormat } from './catalog';
import type { TimestampLike } from './domain';

export const CONVERTER_STATUS_DOC = { collection: 'meta', id: 'converter' } as const;

/** How often the worker writes its status. */
export const CONVERTER_HEARTBEAT_S = 10;

/** No status for this long means no worker: three missed beats and margin. */
export const CONVERTER_SILENT_AFTER_S = 45;

export interface ConverterStatusDoc {
  workerId: string;
  blenderVersion: string;
  outputFormats: RuntimeFormat[];
  startedAt: TimestampLike;
  heartbeatAt: TimestampLike;
  /**
   * Why this worker takes no jobs, or `null` while it does. Set when its code
   * on disk changed after it started: the jobs wait for a restart instead of
   * being run by code that no longer matches the functions.
   */
  staleReason: string | null;
}

export type ConverterHealth =
  | { state: 'ok' }
  | { state: 'stale'; message: string }
  | { state: 'silent'; message: string };

/**
 * @param doc   `meta/converter`, or `null` when no worker has ever written it.
 * @param nowMs the reader's clock. The emulators and the browser share the
 *              laptop's, so a heartbeat is compared with it directly.
 */
export function converterHealth(doc: ConverterStatusDoc | null, nowMs: number): ConverterHealth {
  if (doc === null) {
    return { state: 'silent', message: 'Конвертер ни разу не запускался — загрузки не будут обработаны.' };
  }
  const silentS = Math.round((nowMs - doc.heartbeatAt.toMillis()) / 1000);
  if (silentS > CONVERTER_SILENT_AFTER_S) {
    return {
      state: 'silent',
      message: `Конвертер не отвечает ${silentS} с — загрузки ждут. Перезапустите npm run share (или npm run dev).`,
    };
  }
  if (doc.staleReason !== null) return { state: 'stale', message: doc.staleReason };
  return { state: 'ok' };
}
