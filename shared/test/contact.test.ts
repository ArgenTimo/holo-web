import { describe, expect, it } from 'vitest';

import { contactPoints, contactPointsInWorld, contactSpheres } from '../src/contact';
import { glitterDensity, rainLevels, rainSettings, shimmerSettings, sweepAt } from '../src/effects';
import type { SkinnedPrimitiveInput } from '../src/deformation';
import { compose, identity } from '../src/mat4';

/** A 1 m tube along +Y on bone "Leg", radius 7 cm, its bone origin at the tube's foot. */
function tube(): SkinnedPrimitiveInput {
  const rings = 21;
  const sides = 16;
  const positions: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r < rings; r += 1) {
    for (let s = 0; s < sides; s += 1) {
      const angle = (s / sides) * Math.PI * 2;
      positions.push(Math.cos(angle) * 0.07, r / (rings - 1), Math.sin(angle) * 0.07);
      joints.push(0, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
  }
  for (let r = 0; r < rings - 1; r += 1) {
    for (let s = 0; s < sides; s += 1) {
      const a = r * sides + s;
      const b = r * sides + ((s + 1) % sides);
      indices.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  return {
    positions,
    indices,
    joints,
    weights,
    jointNames: ['Leg'],
    inverseBindMatrices: [identity()],
    bindMatrix: identity(),
  };
}

/** A ball of `radius` at (x, y, z), as a signed distance. */
const ball = (x: number, y: number, z: number, radius: number) => (px: number, py: number, pz: number) =>
  Math.hypot(px - x, py - y, pz - z) - radius;

describe('contact points (decision 0028)', () => {
  it('spreads points over the surface, pinned to their bone, the same every time', () => {
    const set = contactPoints('mdl_x', [tube()], 300);
    expect(set.bones).toEqual(['Leg']);
    expect(set.points).toHaveLength(300 * 7);
    expect(contactPoints('mdl_x', [tube()], 300)).toEqual(set);
    // On the surface: about 7 cm from the axis (a flat facet dips a little), between the ends.
    for (let i = 0; i < 300; i += 1) {
      const x = set.points[i * 7 + 1]!;
      const y = set.points[i * 7 + 2]!;
      const z = set.points[i * 7 + 3]!;
      expect(Math.hypot(x, z)).toBeGreaterThan(0.065);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
    }
  });

  it('moves the points with their bone', () => {
    const set = contactPoints('mdl_x', [tube()], 50);
    const moved = contactPointsInWorld(set, () => compose([1, 0, 0], [0, 0, 0, 1], [1, 1, 1]));
    expect(moved[0]).toBeCloseTo(set.points[1]! + 1, 4);
  });
});

describe('contactSpheres (decision 0028)', () => {
  const world = contactPointsInWorld(contactPoints('mdl_x', [tube()]), () => identity());

  it('glitches where a ball goes into the leg, and only there', () => {
    // A 10 cm ball pushed 3 cm into the side of the leg, half a metre up.
    const spheres = contactSpheres(world, ball(0.14, 0.5, 0, 0.1), { margin: 0.01 });
    expect(spheres.length).toBeGreaterThan(0);
    for (const sphere of spheres) {
      expect(Math.abs(sphere.center[1] - 0.5)).toBeLessThan(0.12);
      expect(sphere.center[0]).toBeGreaterThan(0.03);
      expect(sphere.radius).toBeLessThanOrEqual(0.12);
    }
    expect(Math.max(...spheres.map((s) => s.intensity))).toBeGreaterThan(0.5);
  });

  it('does nothing while the ball is away, and starts within the margin', () => {
    expect(contactSpheres(world, ball(0.3, 0.5, 0, 0.1), { margin: 0.01 })).toEqual([]);
    // 1.5 cm off the surface: outside a 1 cm margin, inside a 3 cm one.
    expect(contactSpheres(world, ball(0.185, 0.5, 0, 0.1), { margin: 0.01 })).toEqual([]);
    expect(contactSpheres(world, ball(0.185, 0.5, 0, 0.1), { margin: 0.03 }).length).toBeGreaterThan(0);
  });
});

describe('rainSettings and rainLevels (decision 0029)', () => {
  it('fills and clamps what is stored', () => {
    expect(rainSettings(undefined)).toEqual({ intensity: 0.35, speed_m_s: 3, streak_m: 0.12, trickle: 0.5, drop_px: 1 });
    expect(rainSettings({ intensity: 3, drop_px: 0, speed_m_s: 99 })).toMatchObject({ intensity: 1, drop_px: 1, speed_m_s: 8 });
  });

  // "From a couple of drops to a downpour."
  it('goes from a couple of drops to a downpour', () => {
    const settings = rainSettings(undefined);
    const few = rainLevels({ ...settings, intensity: 0 });
    const pour = rainLevels({ ...settings, intensity: 1 });
    // A person's footprint, ~0.5 × 0.3 m, is ~9 400 columns of 4 mm.
    const columns = (0.5 * 0.3) / (0.004 * 0.004);
    expect(few.falling * columns).toBeGreaterThan(2);
    expect(few.falling * columns).toBeLessThan(10);
    expect(pour.falling * columns).toBeGreaterThan(1000);
  });

  it('stops with the app signal at 0, and scales with it', () => {
    const settings = rainSettings({ intensity: 1 });
    expect(rainLevels(settings, 0)).toMatchObject({ on: false, falling: 0, trickling: 0, splashing: 0 });
    expect(rainLevels(settings, 0.5).falling).toBeLessThan(rainLevels(settings, 1).falling);
  });
});

describe('the shimmer (decision 0030)', () => {
  it('fills and clamps what is stored', () => {
    expect(shimmerSettings({ glitter: 5, sweep_every_s: -1, opacity: 0 })).toMatchObject({
      glitter: 1,
      sweep_every_s: 0,
      hologram: 0.3,
      opacity: 0.1,
      sweep_direction: 'down',
    });
  });

  it('sweeps a band from above the top to below the feet, then rests until the next', () => {
    const settings = shimmerSettings({ sweep_every_s: 10, sweep_speed_m_s: 1, sweep_height_m: 0.1 });
    const seen: number[] = [];
    for (let t = 0; t < 10; t += 0.05) {
      const y = sweepAt(t, settings, 1.8, 0);
      if (y !== null) seen.push(y);
    }
    // One pass per period, top to bottom, and quiet the rest of it.
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.length).toBeLessThan(200);
    expect(seen[0]!).toBeGreaterThan(seen[seen.length - 1]!);
    expect(Math.max(...seen)).toBeLessThanOrEqual(1.9 + 1e-9);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(-0.1 - 1e-9);
  });

  // "Whatever the settings, the band goes from one end of the model to the other."
  it('crosses the whole model even when it is slower than its period', () => {
    const settings = shimmerSettings({ sweep_every_s: 1, sweep_speed_m_s: 0.5, sweep_height_m: 0.1 });
    const passes: number[][] = [];
    let current: number[] | null = null;
    for (let t = 0; t < 30; t += 0.02) {
      const y = sweepAt(t, settings, 1.8, 0);
      if (y === null) {
        if (current) passes.push(current);
        current = null;
      } else (current ??= []).push(y);
    }
    const whole = passes.filter((pass) => pass.length > 2);
    expect(whole.length).toBeGreaterThan(2);
    for (const pass of whole) {
      expect(pass[0]!).toBeGreaterThan(1.8);
      expect(pass[pass.length - 1]!).toBeLessThan(0);
      for (let i = 1; i < pass.length; i += 1) expect(pass[i]!).toBeLessThan(pass[i - 1]!);
    }
  });

  it('can sweep bottom to top', () => {
    const settings = shimmerSettings({ sweep_every_s: 10, sweep_speed_m_s: 1, sweep_direction: 'up' });
    const seen: number[] = [];
    for (let t = 0; t < 10; t += 0.05) {
      const y = sweepAt(t, settings, 1.8, 0);
      if (y !== null) seen.push(y);
    }
    expect(seen[0]!).toBeLessThan(0);
    expect(seen[seen.length - 1]!).toBeGreaterThan(1.8);
  });

  it('thins glitter down to single pixels at the low end', () => {
    expect(glitterDensity(0)).toBe(0);
    // ~300 000 pixels of a model on screen: a handful at 5 %, many at 100 %.
    expect(glitterDensity(0.05) * 300_000).toBeLessThan(20);
    expect(glitterDensity(1) * 300_000).toBeGreaterThan(5000);
  });

  it('never sweeps at 0', () => {
    const settings = shimmerSettings({ sweep_every_s: 0 });
    expect([0, 1, 5, 20].map((t) => sweepAt(t, settings, 1.8, 0))).toEqual([null, null, null, null]);
  });
});
