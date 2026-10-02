import { describe, expect, it } from 'vitest';

import { clipModels, planDuplicates, sourceKey } from '../src/dedup';

const H = 'sha256:aaaa';
const at = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
function rec(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    status: 'draft' as const,
    version: 0,
    publishedFiles: null,
    createdAt: at(1000),
    draftFiles: { source: { path: id, sizeBytes: 1, contentHash: H, uploadedAt: at(1000) } },
    archiveEntry: null as string | null,
    ...over,
  };
}

describe('sourceKey', () => {
  it('tells apart assets of one archive', () => {
    expect(sourceKey(rec('a', { archiveEntry: 'Girl' }))).not.toBe(sourceKey(rec('b', { archiveEntry: 'Boy' })));
    expect(sourceKey(rec('a'))).toBe(sourceKey(rec('b')));
  });

  it('is null before the file landed', () => {
    expect(sourceKey(rec('a', { draftFiles: {} }))).toBeNull();
  });
});

describe('planDuplicates', () => {
  it('keeps the oldest of equal copies and drops the rest', () => {
    const [group] = planDuplicates([rec('new', { createdAt: at(2000) }), rec('old')], sourceKey);
    expect(group?.keep.id).toBe('old');
    expect(group?.drop.map((d) => d.id)).toEqual(['new']);
  });

  it('keeps the published one, and never drops a copy that was published', () => {
    const plan = planDuplicates(
      [rec('draft'), rec('pub', { status: 'published', version: 1, createdAt: at(5000) }), rec('was', { status: 'unpublished', version: 1 })],
      sourceKey,
    );
    expect(plan[0]?.keep.id).toBe('pub');
    expect(plan[0]?.drop.map((d) => d.id)).toEqual(['draft']);
    expect(plan[0]?.blocked.map((d) => d.id)).toEqual(['was']);
  });

  it('prefers the copy with verdicts over an older one', () => {
    const plan = planDuplicates([rec('old'), rec('judged', { createdAt: at(9000) })], sourceKey, (id) => (id === 'judged' ? 2 : 0));
    expect(plan[0]?.keep.id).toBe('judged');
  });

  it('has nothing to say about unique files', () => {
    expect(planDuplicates([rec('a'), rec('b', { draftFiles: { source: { path: 'b', sizeBytes: 1, contentHash: 'sha256:bbbb', uploadedAt: at(1) } } })], sourceKey)).toEqual([]);
  });
});

describe('clipModels', () => {
  it('lists the source model and the others, once each', () => {
    expect(clipModels({ sourceModelId: 'm1', alsoInModelIds: ['m2', 'm1', 'm3'] })).toEqual(['m1', 'm2', 'm3']);
    expect(clipModels({ sourceModelId: null })).toEqual([]);
  });
});
