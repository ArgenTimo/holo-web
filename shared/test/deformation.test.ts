import { describe, expect, it } from 'vitest';

import { analyzeDeformation, type SkinnedPrimitiveInput } from '../src/deformation';
import { DEFAULT_EFFECT_INTENSITY, intensityAt, shownIntensity } from '../src/effects';
import { compose, identity, type Mat4 } from '../src/mat4';

/**
 * A leg: a tube 1 m tall along +Y, the knee at 0.5 m. "Thigh" holds the top,
 * "Shin" the bottom; around the knee the weights blend over `blend` metres —
 * 0 is a hard seam.
 */
function leg(blend: number): SkinnedPrimitiveInput {
  const rings = 41;
  const sides = 16;
  const radius = 0.06;
  const positions: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  for (let r = 0; r < rings; r += 1) {
    const y = r / (rings - 1);
    // 1 = thigh (above the knee), 0 = shin.
    const thigh = blend === 0 ? (y >= 0.5 ? 1 : 0) : Math.min(1, Math.max(0, (y - 0.5) / blend + 0.5));
    for (let s = 0; s < sides; s += 1) {
      const angle = (s / sides) * Math.PI * 2;
      positions.push(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
      joints.push(0, 1, 0, 0);
      weights.push(thigh, 1 - thigh, 0, 0);
    }
  }
  const indices: number[] = [];
  for (let r = 0; r < rings - 1; r += 1) {
    for (let s = 0; s < sides; s += 1) {
      const a = r * sides + s;
      const b = r * sides + ((s + 1) % sides);
      indices.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  const shinInverse = compose([0, -0.5, 0], [0, 0, 0, 1], [1, 1, 1]);
  return {
    positions,
    indices,
    joints,
    weights,
    jointNames: ['Thigh', 'Shin'],
    inverseBindMatrices: [identity(), shinInverse],
    bindMatrix: identity(),
  };
}

/** The shin bends at the knee by `degrees`, over the clip's second. */
function bend(degrees: number) {
  return {
    clip: 'Bend',
    duration: 1,
    fps: 15,
    jointWorld(time: number): Map<string, Mat4> {
      const angle = ((degrees * Math.PI) / 180) * time;
      const q = [Math.sin(angle / 2), 0, 0, Math.cos(angle / 2)];
      // The shin hangs from the knee; bone space puts the knee at its origin.
      const shin = compose([0, 0.5, 0], q, [1, 1, 1]);
      return new Map<string, Mat4>([
        ['Thigh', identity()],
        ['Shin', shin],
      ]);
    },
  };
}

describe('analyzeDeformation (decision 0027)', () => {
  it('finds nothing when the leg does not bend', () => {
    const track = analyzeDeformation([leg(0.2)], bend(0));
    expect(track.volumes).toEqual([]);
  });

  it('finds nothing on a gentle bend of a well-weighted knee', () => {
    const track = analyzeDeformation([leg(0.3)], bend(35));
    expect(track.volumes).toEqual([]);
  });

  const shownPeak = (track: ReturnType<typeof analyzeDeformation>, intensity: number) =>
    Math.max(0, ...track.volumes.flatMap((v) => v.intensity.map((score) => shownIntensity(score, intensity))));

  it('scores a moderate bend of a well-weighted knee low: hidden by default, shown at full intensity', () => {
    const track = analyzeDeformation([leg(0.3)], bend(60));
    expect(shownPeak(track, DEFAULT_EFFECT_INTENSITY)).toBe(0);
    expect(shownPeak(track, 1)).toBeGreaterThan(0);
  });

  it('ignores a sliver whose vertices barely moved, however stretched it reads', () => {
    // One long, hair-thin triangle on the shin: its short side doubles when
    // the knee bends, by a fraction of a millimetre.
    const base = leg(0.3);
    const n = base.positions.length / 3;
    const positions = [...base.positions, 0.07, 0.3, 0, 0.07, 0.1, 0, 0.0702, 0.2, 0];
    const joints = [...base.joints, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0];
    const weights = [...base.weights, 1, 0, 0, 0, 1, 0, 0, 0, 0.6, 0.4, 0, 0];
    const indices = [...(base.indices as number[]), n, n + 1, n + 2];
    const withSliver = analyzeDeformation([{ ...base, positions, joints, weights, indices }], bend(20));
    expect(withSliver.volumes).toEqual(analyzeDeformation([base], bend(20)).volumes);
  });

  it('puts one sphere on the knee, not one per bone', () => {
    expect(analyzeDeformation([leg(0.2)], bend(150)).volumes).toHaveLength(1);
  });

  it('puts a sphere on the knee when a sharp bend collapses it', () => {
    const track = analyzeDeformation([leg(0.2)], bend(150));

    expect(track.volumes.length).toBeGreaterThan(0);
    const volume = track.volumes[0]!;
    // Bone space: Thigh's origin is the hip (y = 0 at bind, the tube's bottom
    // is the foot at y = 0 — the knee is at 0.5 either way); Shin's is the knee.
    const kneeY = volume.bone === 'Shin' ? 0 : 0.5;
    expect(Math.abs(volume.center[1] - kneeY)).toBeLessThan(0.15);
    expect(volume.peak).toBeGreaterThan(0.6);
    // It hides the knee, not the leg.
    expect(volume.radius).toBeLessThanOrEqual(0.25);
  });

  it('glitches only once the bend has gone far enough, and more as it goes on', () => {
    const track = analyzeDeformation([leg(0.2)], bend(150));
    const intensity = track.volumes[0]!.intensity;

    expect(intensity).toHaveLength(16);
    expect(intensity[0]).toBe(0);
    expect(intensity[15]).toBeGreaterThan(0.5);
    expect(intensity[15]!).toBeGreaterThanOrEqual(intensity[8]!);
  });

  it('finds the crease of a knee with a hard seam in its weights', () => {
    const track = analyzeDeformation([leg(0)], bend(110));
    expect(track.volumes.length).toBeGreaterThan(0);
  });

  it('reads an intensity between frames, looping or held', () => {
    const volume = {
      bone: 'b',
      center: [0, 0, 0] as [number, number, number],
      radius: 0.1,
      intensity: [0, 1, 0],
      peak: 1,
      reason: 'collapse' as const,
    };
    expect(intensityAt(volume, 2, 0.25, false, 1)).toBeCloseTo(0.5);
    expect(intensityAt(volume, 2, 1.25, true, 1)).toBeCloseTo(0.5);
    expect(intensityAt(volume, 2, 5, false, 1)).toBe(0);
  });
});

describe('shownIntensity (decision 0027)', () => {
  it('shows more, and from lower scores, as intensity rises', () => {
    expect(shownIntensity(0.2, 0)).toBe(0);
    expect(shownIntensity(0.2, 0.5)).toBe(0);
    expect(shownIntensity(0.2, 1)).toBeGreaterThan(0);
    expect(shownIntensity(1, 1)).toBe(1);
    expect(shownIntensity(0.8, 0.5)).toBeLessThan(shownIntensity(0.8, 1));
    expect(shownIntensity(1, 0)).toBeCloseTo(0.6);
  });
});
