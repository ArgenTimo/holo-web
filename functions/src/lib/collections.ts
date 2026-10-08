/**
 * Collection names (03 §3.1), in one place so a typo is a compile error rather
 * than a document quietly written somewhere nobody reads.
 */

import type { EntityKind } from '@holo/shared';

export const COLLECTIONS = {
  rigs: 'rigs',
  models: 'models',
  animations: 'animations',
  conversionJobs: 'conversionJobs',
  meta: 'meta',
  audit: 'audit',
  /** Written by the converter only (decision 0027). */
  effectTracks: 'effectTracks',
  /** Written by the converter only (decision 0028). */
  contactPoints: 'contactPoints',
  /** Written by the effect-preset callables only (decision 0034). */
  effectPresets: 'effectPresets',
  /** The operator's verdict on an animation for a model (decision 0026); written by reviewAnimation only. */
  animationReviews: 'animationReviews',
} as const;

export function collectionFor(kind: EntityKind): string {
  return kind === 'models' ? COLLECTIONS.models : COLLECTIONS.animations;
}
