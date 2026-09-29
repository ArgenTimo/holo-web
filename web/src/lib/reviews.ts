/**
 * Which animations were approved or rejected for a model, live (decision 0026).
 */

import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useEffect, useState } from 'react';

import type { AnimationReviewDoc, ReviewVerdict } from '@holo/shared';

import { db } from './firebase';

/** animationId -> verdict, for the animations judged on `modelId`. */
export function useModelReviews(modelId: string | undefined): Map<string, ReviewVerdict> {
  const [verdicts, setVerdicts] = useState<Map<string, ReviewVerdict>>(new Map());

  useEffect(() => {
    if (!modelId) {
      setVerdicts(new Map());
      return;
    }
    return onSnapshot(
      query(collection(db, 'animationReviews'), where('modelId', '==', modelId)),
      (snapshot) => {
        const out = new Map<string, ReviewVerdict>();
        for (const d of snapshot.docs) {
          const review = d.data() as AnimationReviewDoc;
          if (review.verdict) out.set(review.animationId, review.verdict);
        }
        setVerdicts(out);
      },
      (error) => {
        console.error('[reviews]', error);
        setVerdicts(new Map());
      },
    );
  }, [modelId]);

  return verdicts;
}
