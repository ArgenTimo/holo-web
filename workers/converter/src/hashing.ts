/**
 * Content hashes (00 rule 5: computed server-side, never supplied by a client).
 *
 * The same three lines exist in `functions/src/lib/hashing.ts`. Sharing them
 * would mean either putting `node:crypto` into the contract package, which the
 * browser also imports, or a package existing for three lines. Two copies of a
 * digest is the cheaper mistake, and the format is pinned by a test on both
 * sides.
 */

import { createHash } from 'node:crypto';

export const HASH_PREFIX = 'sha256:';

/** @returns `"sha256:<hex>"` — the form the contract uses (05 §5.2). */
export function contentHash(bytes: Uint8Array): string {
  return HASH_PREFIX + createHash('sha256').update(bytes).digest('hex');
}
