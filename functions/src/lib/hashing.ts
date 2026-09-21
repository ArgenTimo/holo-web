/**
 * Content hashes (00 rule 5: computed server-side, never supplied by a client).
 */

import { createHash } from 'node:crypto';

export const HASH_PREFIX = 'sha256:';

/** @returns `"sha256:<hex>"` — the form the contract uses (05 §5.2). */
export function contentHash(bytes: Uint8Array): string {
  return HASH_PREFIX + createHash('sha256').update(bytes).digest('hex');
}

const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

export function isContentHash(value: string): boolean {
  return HASH_PATTERN.test(value);
}
