import { useCallback, useEffect, useState } from 'react';

/**
 * Remembers a bit of screen state across reloads.
 *
 * The operator filters the library, opens a record, comes back — and the
 * filters were gone. Losing that on every navigation is the kind of small
 * friction that adds up over an afternoon of uploading.
 *
 * Only view preferences go here. Nothing that matters is stored in a browser.
 */
export function usePersistedState<T>(key: string, initial: T): [T, (value: T) => void] {
  const storageKey = `holo:${key}`;

  const [value, setValue] = useState<T>(() => {
    try {
      const stored = window.localStorage.getItem(storageKey);
      return stored === null ? initial : (JSON.parse(stored) as T);
    } catch {
      // Private mode, blocked storage, or something else wrote nonsense here.
      return initial;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      // Not being able to remember a filter is not worth an error.
    }
  }, [storageKey, value]);

  return [value, useCallback((next: T) => setValue(next), [])];
}
