/**
 * What a publish will change, in words the operator can check (06 §6.3).
 *
 * "On click: confirmation showing what will change — «версия 2 → 3», files that
 * changed by hash, «на телефоне появится после следующей синхронизации»."
 *
 * The file-by-file part is the reason this exists. A publish either mints a new
 * version or does not, and the difference is entirely in the content hashes —
 * which are the one thing an operator cannot eyeball. Showing them turns
 * "press and hope" into "press because I can see what moves".
 */

import type { RuntimeFormat } from './catalog';
import type { FileSet } from './domain';

export type FileChange = 'added' | 'replaced' | 'unchanged' | 'removed';

export interface FileDiffEntry {
  /** `canonical`, `thumbnail`, or an output format. */
  role: string;
  change: FileChange;
  sizeBytes: number | null;
  /** Short hashes, for the operator to compare at a glance. */
  fromHash: string | null;
  toHash: string | null;
}

export interface PublishDiff {
  fromVersion: number;
  toVersion: number;
  /** True when at least one file's content hash differs (03 §3.3). */
  contentChanged: boolean;
  entries: FileDiffEntry[];
}

function rolesOf(files: FileSet | null): Map<string, { hash: string; size: number }> {
  const roles = new Map<string, { hash: string; size: number }>();
  if (!files) return roles;

  if (files.canonical) {
    roles.set('canonical', {
      hash: files.canonical.contentHash,
      size: files.canonical.sizeBytes,
    });
  }
  if (files.thumbnail) {
    roles.set('thumbnail', {
      hash: files.thumbnail.contentHash,
      size: files.thumbnail.sizeBytes,
    });
  }
  for (const [format, ref] of Object.entries(files.outputs)) {
    if (ref) roles.set(format as RuntimeFormat, { hash: ref.contentHash, size: ref.sizeBytes });
  }

  // The source is deliberately absent: it is never published (11 §11.3), so it
  // can never be part of what a publish changes.
  return roles;
}

export function shortHash(hash: string | null): string | null {
  if (!hash) return null;
  return hash.replace(/^sha256:/, '').slice(0, 8);
}

export function describePublishChange(
  currentVersion: number,
  draftFiles: FileSet,
  publishedFiles: FileSet | null,
): PublishDiff {
  const before = rolesOf(publishedFiles);
  const after = rolesOf(draftFiles);

  const roles = [...new Set([...before.keys(), ...after.keys()])].sort();
  const entries: FileDiffEntry[] = [];
  let contentChanged = false;

  for (const role of roles) {
    const from = before.get(role);
    const to = after.get(role);

    let change: FileChange;
    if (!from && to) change = 'added';
    else if (from && !to) change = 'removed';
    else if (from && to && from.hash !== to.hash) change = 'replaced';
    else change = 'unchanged';

    if (change !== 'unchanged') contentChanged = true;

    entries.push({
      role,
      change,
      sizeBytes: to?.size ?? from?.size ?? null,
      fromHash: from?.hash ?? null,
      toHash: to?.hash ?? null,
    });
  }

  return {
    fromVersion: currentVersion,
    // 03 §3.3 — the version moves only when the content does. A first publish
    // of unchanged-looking files still becomes v1.
    toVersion: contentChanged ? currentVersion + 1 : Math.max(currentVersion, 1),
    contentChanged,
    entries,
  };
}
