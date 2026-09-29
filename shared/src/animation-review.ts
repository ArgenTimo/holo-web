/**
 * An operator's verdict on an animation for one model (decision 0026).
 *
 * Rig compatibility says an animation *can* play on a model (04 §4.6); a
 * review says someone watched it on that model and it is right — or that it
 * is not. Approved animations reach the API on the model's entry
 * (`approved_animations`); rejected ones sink to the bottom of the console's
 * list, greyed. Both are kept, with every earlier verdict, for later analysis.
 */

import type { CatalogAnimation, CatalogApprovedAnimation } from './catalog';
import type { TimestampLike } from './domain';

export type ReviewVerdict = 'approved' | 'rejected';

export interface AnimationReviewDoc {
  id: string;
  modelId: string;
  animationId: string;
  /** `null` once withdrawn; the history keeps what it was. */
  verdict: ReviewVerdict | null;
  /** The rigs when judged: an approval across rigs was of a retargeted preview. */
  modelRigId: string | null;
  animationRigId: string | null;
  retargeted: boolean;
  reviewedAt: TimestampLike;
  reviewedBy: string;
  /** Every verdict ever given for this pair, oldest first; `cleared` when withdrawn. */
  history: { verdict: ReviewVerdict | 'cleared'; at: TimestampLike; by: string }[];
}

/** One document per model and animation. */
export function reviewId(modelId: string, animationId: string): string {
  return `${modelId}__${animationId}`;
}

/**
 * The approved animations of a model as the catalog lists them: only those
 * the catalog itself carries (published, and in the requested format), in
 * the order they were approved.
 */
export function approvedAnimationsFor(
  modelId: string,
  modelRigId: string | null,
  reviews: readonly AnimationReviewDoc[],
  catalogAnimations: readonly CatalogAnimation[],
): CatalogApprovedAnimation[] {
  const inCatalog = new Map(catalogAnimations.map((animation) => [animation.id, animation]));
  return reviews
    .filter((review) => review.modelId === modelId && review.verdict === 'approved' && inCatalog.has(review.animationId))
    .sort((a, b) => a.reviewedAt.toMillis() - b.reviewedAt.toMillis())
    .map((review) => ({
      animation_id: review.animationId,
      same_rig: modelRigId !== null && inCatalog.get(review.animationId)?.rig_id === modelRigId,
    }));
}

/**
 * The console's order for a model's animation list: approved first, then
 * the rest — the model's own rig before others — and rejected last.
 */
export function reviewRank(verdict: ReviewVerdict | null | undefined, sameRig: boolean): number {
  if (verdict === 'approved') return 0;
  if (verdict === 'rejected') return 3;
  return sameRig ? 1 : 2;
}
