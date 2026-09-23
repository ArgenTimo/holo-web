/**
 * Live reads of the operator's records.
 *
 * Firestore snapshots rather than polling: uploading is followed by a trigger
 * and then by the converter, and the operator should see each step land without
 * refreshing (06 §6.3a).
 */

import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { useEffect, useState } from 'react';

import type {
  AnimationDoc,
  ConversionJobDoc,
  EntityKind,
  ModelDoc,
  RigDoc,
} from '@holo/shared';

import { db } from './firebase';

/** Firestore keeps the id in the reference; the rest of the code wants it inline. */
function withId<T>(snapshot: QueryDocumentSnapshot): T {
  return { ...(snapshot.data() as object), id: snapshot.id } as T;
}

function useCollection<T>(path: string, orderField = 'createdAt'): T[] | null {
  const [items, setItems] = useState<T[] | null>(null);

  useEffect(() => {
    return onSnapshot(
      query(collection(db, path), orderBy(orderField, 'desc')),
      (snapshot) => setItems(snapshot.docs.map((d) => withId<T>(d))),
      (error) => {
        console.error(`[entities] ${path}`, error);
        setItems([]);
      },
    );
  }, [path, orderField]);

  return items;
}

export const useRigs = () => useCollection<RigDoc>('rigs');
export const useModels = () => useCollection<ModelDoc>('models');
export const useAnimations = () => useCollection<AnimationDoc>('animations');

export function useEntity<T>(kind: EntityKind, id: string | undefined): T | null | undefined {
  // `undefined` while loading, `null` when there is no such record.
  const [entity, setEntity] = useState<T | null | undefined>(undefined);

  useEffect(() => {
    if (!id) {
      setEntity(null);
      return;
    }
    return onSnapshot(
      doc(db, kind, id),
      (snapshot) => setEntity(snapshot.exists() ? withId<T>(snapshot as QueryDocumentSnapshot) : null),
      () => setEntity(null),
    );
  }, [kind, id]);

  return entity;
}

/** The conversion jobs for one record, newest first (11 §11.5). */
export function useConversionJobs(entityId: string | undefined): ConversionJobDoc[] {
  const [jobs, setJobs] = useState<ConversionJobDoc[]>([]);

  useEffect(() => {
    if (!entityId) {
      setJobs([]);
      return;
    }
    return onSnapshot(
      query(
        collection(db, 'conversionJobs'),
        where('entityId', '==', entityId),
        orderBy('queuedAt', 'desc'),
      ),
      (snapshot) => setJobs(snapshot.docs.map((d) => withId<ConversionJobDoc>(d))),
      (error) => {
        console.error('[entities] conversionJobs', error);
        setJobs([]);
      },
    );
  }, [entityId]);

  return jobs;
}
