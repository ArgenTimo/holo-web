/**
 * Conversion jobs, live (06 §6.1, §6.4).
 *
 * The library needs the current job per record for its badge, and the header
 * needs the counts — both from one subscription rather than one per card.
 */

import { collection, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'react';

import type { ConversionJobDoc } from '@holo/shared';

import { db } from './firebase';

/** Jobs that have not finished, plus recent failures. */
export function useActiveJobs(enabled: boolean): ConversionJobDoc[] {
  const [jobs, setJobs] = useState<ConversionJobDoc[]>([]);

  useEffect(() => {
    if (!enabled) {
      setJobs([]);
      return;
    }
    return onSnapshot(
      query(
        collection(db, 'conversionJobs'),
        where('status', 'in', ['queued', 'running', 'failed']),
        orderBy('queuedAt', 'desc'),
      ),
      (snapshot) =>
        setJobs(
          snapshot.docs.map((d) => ({ ...(d.data() as ConversionJobDoc), id: d.id })),
        ),
      (error) => {
        console.error('[jobs]', error);
        setJobs([]);
      },
    );
  }, [enabled]);

  return jobs;
}

/** The newest unfinished job per entity, for the card badges. */
export function useJobsByEntity(enabled: boolean): Map<string, ConversionJobDoc> {
  const jobs = useActiveJobs(enabled);

  return useMemo(() => {
    const byEntity = new Map<string, ConversionJobDoc>();
    // Newest first, so the first one seen for an entity is the one to show.
    for (const job of jobs) {
      if (!byEntity.has(job.entityId)) byEntity.set(job.entityId, job);
    }
    return byEntity;
  }, [jobs]);
}

export interface JobCounts {
  queued: number;
  running: number;
  failed: number;
  total: number;
}

export function countJobs(jobs: ConversionJobDoc[]): JobCounts {
  const counts = { queued: 0, running: 0, failed: 0, total: jobs.length };
  for (const job of jobs) {
    if (job.status === 'queued') counts.queued += 1;
    else if (job.status === 'running') counts.running += 1;
    else if (job.status === 'failed') counts.failed += 1;
  }
  return counts;
}
