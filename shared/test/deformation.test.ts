import { describe, expect, it } from 'vitest';

import { analyzeDeformation, type SkinnedPrimitiveInput } from '../src/deformation';
import {
  DEFAULT_EFFECT_INTENSITY,
  glitchSettings,
  glitchTimeline,
  intensityAt,
  shownIntensity,
  type GlitchSettings,
} from '../src/effects';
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

  // Ordinary movement is not a bug: the owner wants the glitch on artefacts
  // only (2026-09-29), whatever the intensity.
  it('never glitches a moderate bend of a well-weighted knee, at any intensity', () => {
    const track = analyzeDeformation([leg(0.3)], bend(60));
    expect(shownPeak(track, DEFAULT_EFFECT_INTENSITY)).toBe(0);
    expect(shownPeak(track, 1)).toBe(0);
  });

  it('glitches a bend that does break the knee at the default intensity', () => {
    expect(shownPeak(analyzeDeformation([leg(0.2)], bend(150)), DEFAULT_EFFECT_INTENSITY)).toBeGreaterThan(0.5);
  });

  it('ignores one tiny broken triangle: noise, not a visible bug', () => {
    // A millimetre triangle beside the knee, one corner on the thigh and two
    // on the shin: bending tears it 70× apart — and it is still a speck.
    const base = leg(0.3);
    const n = base.positions.length / 3;
    const positions = [...base.positions, 0.07, 0.49, 0, 0.07, 0.491, 0, 0.07, 0.49, 0.001];
    const joints = [...base.joints, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0];
    const weights = [...base.weights, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    const indices = [...(base.indices as number[]), n, n + 1, n + 2];
    const withSpeck = analyzeDeformation([{ ...base, positions, joints, weights, indices }], bend(60));
    expect(withSpeck.volumes).toEqual(analyzeDeformation([base], bend(60)).volumes);
  });

  it('keeps every sphere at the knee, each small', () => {
    const track = analyzeDeformation([leg(0.2)], bend(150));
    for (const volume of track.volumes) {
      // Bone space: the shin's origin is the knee; the thigh's is the foot's level.
      const y = volume.bone === 'Shin' ? volume.center[1] : volume.center[1] - 0.5;
      expect(Math.abs(y)).toBeLessThan(0.25);
      expect(volume.radius).toBeLessThanOrEqual(0.15);
    }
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
  it('shows more, and from lower scores, as sensitivity rises', () => {
    expect(shownIntensity(0.2, 0)).toBe(0);
    expect(shownIntensity(0.2, 0.5)).toBe(0);
    expect(shownIntensity(0.2, 1)).toBeGreaterThan(0);
    expect(shownIntensity(1, 1)).toBe(1);
    expect(shownIntensity(0.8, 0.5)).toBeLessThan(shownIntensity(0.8, 1));
  });

  it('glitches harder with strength, from the same scores', () => {
    expect(shownIntensity(0.6, 0.5, 0)).toBeLessThan(shownIntensity(0.6, 0.5, 1));
    expect(shownIntensity(0.2, 0.5, 1)).toBe(0);
  });
});

describe('glitchTimeline (decision 0027)', () => {
  const volume = (intensity: number[]) => ({
    bone: 'b',
    center: [0, 0, 0] as [number, number, number],
    radius: 0.05,
    intensity,
    peak: 1,
    reason: 'intersect' as const,
  });
  const settings = (overrides: Partial<GlitchSettings> = {}) => glitchSettings({ fade_s: 0, ...overrides });

  // "A collision of half a second need not glitch at all."
  it('leaves out a bug shorter than the minimum duration', () => {
    const brief = volume([0, 1, 1, 0, 0, 0, 0, 0, 0, 0]);
    expect(glitchTimeline(brief, 10, settings({ min_duration_s: 0.5 }), false).every((v) => v === 0)).toBe(true);
    expect(glitchTimeline(brief, 10, settings({ min_duration_s: 0.1 }), false).some((v) => v > 0)).toBe(true);
  });

  it('counts a bug across the loop point as one', () => {
    const wrapped = volume([1, 1, 1, 0, 0, 0, 0, 0, 1, 1]);
    expect(glitchTimeline(wrapped, 10, settings({ min_duration_s: 0.5 }), true)[0]).toBeGreaterThan(0);
    expect(glitchTimeline(wrapped, 10, settings({ min_duration_s: 0.5 }), false)[0]).toBe(0);
  });

  it('fades in and out around a bug', () => {
    const line = glitchTimeline(volume([0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0]), 10, settings({ fade_s: 0.2, min_duration_s: 0 }), false);
    expect(line[3]).toBeGreaterThan(0);
    expect(line[3]!).toBeLessThan(line[4]!);
    expect(line[0]).toBe(0);
  });

  it('reads stored settings, clamped, with the old intensity as sensitivity', () => {
    expect(glitchSettings({ radius_scale: 9, style: 'lines' })).toMatchObject({ radius_scale: 2, style: 'lines' });
    expect(glitchSettings(undefined, 0.8).sensitivity).toBe(0.8);
  });
});

/**
 * A hand passing through a thigh: two straight tubes on two bones, the thin
 * one ("Hand") slid sideways into the thick one ("Thigh"). Nothing bends or
 * stretches — only the passing through can glitch.
 */
function tube(x: number, radius: number, joint: number, vertexOffset: number) {
  const rings = 21;
  const sides = 16;
  const positions: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r < rings; r += 1) {
    for (let s = 0; s < sides; s += 1) {
      const angle = (s / sides) * Math.PI * 2;
      positions.push(x + Math.cos(angle) * radius, 0.3 + (r / (rings - 1)) * 0.4, Math.sin(angle) * radius);
      joints.push(joint, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
  }
  for (let r = 0; r < rings - 1; r += 1) {
    for (let s = 0; s < sides; s += 1) {
      const a = vertexOffset + r * sides + s;
      const b = vertexOffset + r * sides + ((s + 1) % sides);
      indices.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  return { positions, joints, weights, indices };
}

function thighAndHand(
  handRadius = 0.03,
  withBody = false,
  names: [string, string] = ['Thigh', 'Hand'],
): SkinnedPrimitiveInput {
  const thigh = tube(0, 0.07, 0, 0);
  const hand = tube(0.4, handRadius, 1, thigh.positions.length / 3);
  // The rest of a person, far off: a real body's surface, about 2 m², so a
  // few square centimetres are as small a share of it as on a real model.
  const body = withBody
    ? tube(-2, 0.8, 0, (thigh.positions.length + hand.positions.length) / 3)
    : { positions: [], indices: [], joints: [], weights: [] };
  return {
    positions: [...thigh.positions, ...hand.positions, ...body.positions],
    indices: [...thigh.indices, ...hand.indices, ...body.indices],
    joints: [...thigh.joints, ...hand.joints, ...body.joints],
    weights: [...thigh.weights, ...hand.weights, ...body.weights],
    jointNames: names,
    inverseBindMatrices: [identity(), identity()],
    bindMatrix: identity(),
  };
}

/** The hand slides `to` metres towards the thigh's axis over the second. */
function slide(to: number, names: [string, string] = ['Thigh', 'Hand']) {
  return {
    clip: 'Through',
    duration: 1,
    fps: 15,
    jointWorld: (time: number) =>
      new Map<string, Mat4>([
        [names[0], identity()],
        [names[1], compose([-to * time, 0, 0], [0, 0, 0, 1], [1, 1, 1])],
      ]),
  };
}

describe('analyzeDeformation — one part through another (decision 0027)', () => {
  it('glitches the hand where it is inside the thigh, and only there', () => {
    const track = analyzeDeformation([thighAndHand()], slide(0.4));

    const through = track.volumes.filter((volume) => volume.reason === 'intersect');
    expect(through.length).toBeGreaterThan(0);
    for (const volume of track.volumes) expect(volume.reason).toBe('intersect');
    const hand = through.find((volume) => volume.bone === 'Hand')!;
    // Pinned to the hand; the zone in the thigh at the end, a little more.
    expect(hand).toBeDefined();
    // The contact and a centimetre, not the whole hand.
    expect(hand.radius).toBeLessThanOrEqual(0.08);
    // Not while the hand is still outside: the first frames are clear.
    expect(hand.intensity.slice(0, 5).every((value) => value === 0)).toBe(true);
    expect(hand.peak).toBeGreaterThan(0.5);
  });

  // Fingers resting on a thigh, sunk a centimetre into it (the owner's
  // sitting girl): a few square centimetres, and plain to see.
  it('glitches a finger sunk a centimetre into the thigh, at the default intensity', () => {
    const track = analyzeDeformation([thighAndHand(0.012, true)], slide(0.33));
    const shown = Math.max(
      0,
      ...track.volumes.flatMap((v) => v.intensity.map((score) => shownIntensity(score, DEFAULT_EFFECT_INTENSITY))),
    );
    expect(track.volumes.some((v) => v.reason === 'intersect')).toBe(true);
    expect(shown).toBeGreaterThan(0.3);
  });

  // The same geometry under Mixamo names: what the two parts are decides.
  it('glitches a hand in a thigh, but not a fingertip in its own palm', () => {
    const through = (names: [string, string]) =>
      analyzeDeformation([thighAndHand(0.012, true, names)], slide(0.33, names)).volumes.some(
        (v) => v.reason === 'intersect',
      );
    expect(through(['mixamorig:LeftUpLeg', 'mixamorig:RightHand'])).toBe(true);
    expect(through(['mixamorig:LeftHand', 'mixamorig:LeftHandIndex3'])).toBe(false);
    // UE5's fingertip "leaf" bones are not in the role table: still the hand.
    expect(through(['middle_03_l', 'ring_04_leaf_l'])).toBe(false);
    expect(through(['thigh_l', 'index_04_leaf_r'])).toBe(true);
    // Inner thighs pressed together in a walk: a body, not a bug.
    expect(through(['mixamorig:LeftUpLeg', 'mixamorig:RightUpLeg'])).toBe(false);
  });

  it('does not glitch a hand that only comes close', () => {
    // Stops with its surface 1 cm from the thigh's.
    expect(analyzeDeformation([thighAndHand()], slide(0.29)).volumes).toEqual([]);
  });
});
