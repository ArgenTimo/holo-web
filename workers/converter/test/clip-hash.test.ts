/**
 * A clip's content hash (clip-hash.ts, decision 0032): the same motion, the
 * same hash, in another file and under another name; any change to it, a
 * different hash.
 */
import { describe, expect, it } from 'vitest';

import { clipHashesOfGlb } from '../src/clip-hash';
import { aValidAnimationGlb, aValidModelGlb } from './support/glb-fixtures';

describe('clipHashesOfGlb', () => {
  it('gives the same clip the same hash in a model and in an animation file', async () => {
    const model = await clipHashesOfGlb(await aValidModelGlb({ clips: { Idle: 2, Walk: 1 } }));
    const animation = await clipHashesOfGlb(await aValidAnimationGlb({ clips: { Idle: 2 } }));
    expect(model.get('Idle')).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(animation.get('Idle')).toBe(model.get('Idle'));
  });

  it('ignores the clip name', async () => {
    const a = await clipHashesOfGlb(await aValidAnimationGlb({ clips: { Idle: 2 } }));
    const b = await clipHashesOfGlb(await aValidAnimationGlb({ clips: { 'mixamo.com': 2 } }));
    expect(b.get('mixamo.com')).toBe(a.get('Idle'));
  });

  it('tells a different motion apart', async () => {
    const hashes = await clipHashesOfGlb(await aValidModelGlb({ clips: { Short: 1, Long: 3 } }));
    expect(hashes.get('Short')).not.toBe(hashes.get('Long'));
  });

  it('is empty for bytes that are not a GLB', async () => {
    expect((await clipHashesOfGlb(new Uint8Array([1, 2, 3]))).size).toBe(0);
  });
});
