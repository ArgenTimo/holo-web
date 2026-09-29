import { describe, expect, it } from 'vitest';

import { reviewId, reviewRank } from '../src/animation-review';

describe('reviewRank — the console list for a model (decision 0026)', () => {
  it('puts approved first, then the own rig, then other rigs, and rejected last', () => {
    const rows = [
      { name: 'rejected', rank: reviewRank('rejected', true) },
      { name: 'other rig', rank: reviewRank(undefined, false) },
      { name: 'approved', rank: reviewRank('approved', false) },
      { name: 'own rig', rank: reviewRank(null, true) },
    ];
    expect(rows.sort((a, b) => a.rank - b.rank).map((r) => r.name)).toEqual([
      'approved',
      'own rig',
      'other rig',
      'rejected',
    ]);
  });

  it('keys one review per model and animation', () => {
    expect(reviewId('mdl_a', 'anim_b')).toBe('mdl_a__anim_b');
  });
});
