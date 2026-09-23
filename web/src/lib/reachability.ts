/**
 * Whether this browser can reach the emulators at all.
 *
 * The console talks to Auth, Firestore, Storage and Functions directly, on
 * four ports besides the one that served the page (`12` §12.1). Open it
 * through a tunnel that carries only port 5000 — the right way to share the
 * API — and the login form is there, looks fine, and can never succeed.
 *
 * Saying so is the difference between "the tool is broken" and "you are
 * looking at it through a tunnel that carries one port".
 */

import { useEffect, useState } from 'react';

import { EMULATOR_PORTS } from '@holo/shared';

export type Reachability =
  | { state: 'checking' }
  | { state: 'ok' }
  | { state: 'unreachable'; host: string; port: number };

export function useEmulatorReachability(): Reachability {
  const [result, setResult] = useState<Reachability>({ state: 'checking' });

  useEffect(() => {
    const host = window.location.hostname;
    const port = EMULATOR_PORTS.auth;
    let cancelled = false;

    // The Auth emulator stands for all of them: if it answers, the browser can
    // reach this machine on a port other than the one that served the page,
    // which is the thing in question.
    //
    // `no-cors` because the emulator's root sends no CORS headers; an opaque
    // response still proves the connection was made, and a network failure
    // still rejects.
    fetch(`http://${host}:${port}/`, {
      mode: 'no-cors',
      signal: AbortSignal.timeout(4000),
    })
      .then(() => {
        if (!cancelled) setResult({ state: 'ok' });
      })
      .catch(() => {
        if (!cancelled) setResult({ state: 'unreachable', host, port });
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return result;
}
