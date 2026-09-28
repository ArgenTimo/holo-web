/**
 * The converter's own report, for the header (06 §6.4).
 *
 * `meta/converter` is written by the worker every few seconds. A stand run in
 * the background has no terminal in front of anyone, so this is where a
 * worker that went stale, or stopped, has to be seen.
 */

import { doc, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';

import {
  CONVERTER_HEARTBEAT_S,
  CONVERTER_STATUS_DOC,
  converterHealth,
  type ConverterHealth,
  type ConverterStatusDoc,
} from '@holo/shared';

import { db } from './firebase';

export function useConverterHealth(enabled: boolean): ConverterHealth | null {
  // `undefined` until the first snapshot: say nothing rather than "silent".
  const [status, setStatus] = useState<ConverterStatusDoc | null | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!enabled) {
      setStatus(undefined);
      return;
    }
    return onSnapshot(
      doc(db, CONVERTER_STATUS_DOC.collection, CONVERTER_STATUS_DOC.id),
      (snapshot) => setStatus(snapshot.exists() ? (snapshot.data() as ConverterStatusDoc) : null),
      () => setStatus(undefined),
    );
  }, [enabled]);

  // Silence is the absence of a change, so the clock has to move on its own.
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(Date.now()), CONVERTER_HEARTBEAT_S * 1000);
    return () => clearInterval(timer);
  }, [enabled]);

  return status === undefined ? null : converterHealth(status, now);
}
