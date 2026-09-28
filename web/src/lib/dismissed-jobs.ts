/**
 * Failed jobs the operator has looked at (the owner, 2026-09-28: «после
 * просмотра уведомления не показывать»).
 *
 * Per browser, in localStorage: it is this viewer's "I have seen it", not a
 * fact about the job, and jobs are the server's to write (firestore.rules).
 * Shared between the header's count and the page that lists the failures.
 */

import { useSyncExternalStore } from 'react';

const KEY = 'holo:dismissed-jobs';
const listeners = new Set<() => void>();
let cache: ReadonlySet<string> | null = null;

function read(): ReadonlySet<string> {
  if (cache) return cache;
  try {
    const stored = window.localStorage.getItem(KEY);
    cache = new Set(stored ? (JSON.parse(stored) as string[]) : []);
  } catch {
    cache = new Set();
  }
  return cache;
}

export function dismissJobs(ids: readonly string[]): void {
  const next = new Set(read());
  for (const id of ids) next.add(id);
  cache = next;
  try {
    // The newest few hundred are plenty; the list must not grow for ever.
    window.localStorage.setItem(KEY, JSON.stringify([...next].slice(-500)));
  } catch {
    // Storage blocked: dismissed for this page's life only.
  }
  for (const listener of listeners) listener();
}

export function useDismissedJobs(): ReadonlySet<string> {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    read,
  );
}
