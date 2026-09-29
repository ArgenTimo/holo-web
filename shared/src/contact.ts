/**
 * The holo glitch where the model touches something that is not it
 * (decision 0028): in AR, a real table, a wall, a hand; in the console, the
 * probe the operator drags through the model.
 *
 * Nothing about the other object is known in advance, so nothing can be
 * precomputed about the contact — it is found live, every frame. What the
 * service does precompute is the model's side: *contact points*, ~1500
 * points spread over its surface by area, each pinned to the bone that moves
 * it most (position and normal in that bone's space at bind — like the
 * glitch volumes, `world = boneWorld × point`). Moving 1500 points with their
 * bones is cheap on a phone; skinning the whole mesh on the CPU is not.
 *
 * Each frame the app asks, for every point, "how far is the real world from
 * here?" — a signed distance: negative inside a real object (behind a
 * detected plane, beyond the depth map's surface, inside the scene mesh),
 * positive outside. `contactSpheres` turns the points that are inside or
 * within the margin into a few small spheres, and those are drawn by the same
 * glitch as the animation's bugs.
 */

import type { Mat4 } from './mat4';
import { multiply, transformPoint } from './mat4';
import type { SkinnedPrimitiveInput } from './deformation';

/** The model's contact points, as served (`GET /contact-points/{model}`). */
export interface ContactPointSet {
  format: 'holo-contact-points';
  version: 1;
  model_id: string;
  /**
   * Bone node names, as in the model file. `''` is the model itself — the
   * points of a mesh with no skeleton (a static model): world = the model's
   * transform × point.
   */
  bones: string[];
  /**
   * 7 numbers per point: bone index into `bones`, position x y z (metres)
   * and outward normal x y z, both in that bone's space at bind.
   */
  points: number[];
}

export const CONTACT_POINT_COUNT = 1500;

/** A small deterministic generator: the same model gives the same points, everywhere. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (value: number) => Math.round(value * 10000) / 10000;

/**
 * ~`count` points spread over the model's surface by area (so a big
 * torso gets many, a finger a few), stratified so they do not bunch.
 */
export function contactPoints(
  modelId: string,
  primitives: SkinnedPrimitiveInput[],
  count = CONTACT_POINT_COUNT,
): ContactPointSet {
  interface Triangle {
    primitive: number;
    a: number;
    b: number;
    c: number;
    bone: number;
    area: number;
  }
  const triangles: Triangle[] = [];
  const worlds: Float64Array[] = [];

  primitives.forEach((input, index) => {
    const p = input.positions;
    const vertexCount = Math.floor(p.length / 3);
    const world = new Float64Array(vertexCount * 3);
    for (let v = 0; v < vertexCount; v += 1) {
      const [x, y, z] = transformPoint(input.bindMatrix, p[v * 3] as number, p[v * 3 + 1] as number, p[v * 3 + 2] as number);
      world[v * 3] = x;
      world[v * 3 + 1] = y;
      world[v * 3 + 2] = z;
    }
    worlds.push(world);
    const indices = input.indices ?? Array.from({ length: vertexCount - (vertexCount % 3) }, (_, i) => i);
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const a = indices[t] as number, b = indices[t + 1] as number, c = indices[t + 2] as number;
      const e1x = (world[b * 3] as number) - (world[a * 3] as number);
      const e1y = (world[b * 3 + 1] as number) - (world[a * 3 + 1] as number);
      const e1z = (world[b * 3 + 2] as number) - (world[a * 3 + 2] as number);
      const e2x = (world[c * 3] as number) - (world[a * 3] as number);
      const e2y = (world[c * 3 + 1] as number) - (world[a * 3 + 1] as number);
      const e2z = (world[c * 3 + 2] as number) - (world[a * 3 + 2] as number);
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const area = Math.sqrt(nx * nx + ny * ny + nz * nz) / 2;
      if (area < 1e-10) continue;
      // The bone with the most weight over the three corners.
      const sums = new Map<number, number>();
      for (const vertex of [a, b, c]) {
        for (let k = 0; k < 4; k += 1) {
          const weight = input.weights[vertex * 4 + k] as number;
          if (weight > 0) {
            const joint = input.joints[vertex * 4 + k] as number;
            sums.set(joint, (sums.get(joint) ?? 0) + weight);
          }
        }
      }
      let bone = -1;
      let best = 0;
      for (const [joint, weight] of sums) {
        if (weight > best) {
          best = weight;
          bone = joint;
        }
      }
      if (bone === -1) continue;
      triangles.push({ primitive: index, a, b, c, bone, area });
    }
  });

  const bones: string[] = [];
  const boneIndex = new Map<string, number>();
  const points: number[] = [];
  if (triangles.length === 0) return { format: 'holo-contact-points', version: 1, model_id: modelId, bones, points };

  const cumulative = new Float64Array(triangles.length);
  let total = 0;
  triangles.forEach((triangle, i) => {
    total += triangle.area;
    cumulative[i] = total;
  });

  const next = random(0x9e3779b9);
  for (let i = 0; i < count; i += 1) {
    // Stratified: the i-th point falls in the i-th slice of the surface.
    const target = ((i + next()) / count) * total;
    let low = 0;
    let high = triangles.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((cumulative[mid] as number) < target) low = mid + 1;
      else high = mid;
    }
    const triangle = triangles[low] as Triangle;
    const input = primitives[triangle.primitive] as SkinnedPrimitiveInput;
    const world = worlds[triangle.primitive] as Float64Array;

    // A uniform point in the triangle.
    let u = next();
    let v = next();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const w = 1 - u - v;
    const at = (k: number) =>
      w * (world[triangle.a * 3 + k] as number) + u * (world[triangle.b * 3 + k] as number) + v * (world[triangle.c * 3 + k] as number);
    const px = at(0), py = at(1), pz = at(2);
    const e1 = [0, 1, 2].map((k) => (world[triangle.b * 3 + k] as number) - (world[triangle.a * 3 + k] as number));
    const e2 = [0, 1, 2].map((k) => (world[triangle.c * 3 + k] as number) - (world[triangle.a * 3 + k] as number));
    let nx = (e1[1] as number) * (e2[2] as number) - (e1[2] as number) * (e2[1] as number);
    let ny = (e1[2] as number) * (e2[0] as number) - (e1[0] as number) * (e2[2] as number);
    let nz = (e1[0] as number) * (e2[1] as number) - (e1[1] as number) * (e2[0] as number);

    // Into the bone's space at bind: the same matrix as the glitch volumes.
    const inverseBind = input.inverseBindMatrices[triangle.bone] as Mat4;
    const [bx, by, bz] = transformPoint(inverseBind, px, py, pz);
    const rotation = multiply(inverseBind, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const rx = (rotation[0] as number) * nx + (rotation[4] as number) * ny + (rotation[8] as number) * nz;
    const ry = (rotation[1] as number) * nx + (rotation[5] as number) * ny + (rotation[9] as number) * nz;
    const rz = (rotation[2] as number) * nx + (rotation[6] as number) * ny + (rotation[10] as number) * nz;
    const length = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
    nx = rx / length;
    ny = ry / length;
    nz = rz / length;

    const name = input.jointNames[triangle.bone] as string;
    let index = boneIndex.get(name);
    if (index === undefined) {
      index = bones.length;
      bones.push(name);
      boneIndex.set(name, index);
    }
    points.push(index, round(bx), round(by), round(bz), round(nx), round(ny), round(nz));
  }

  return { format: 'holo-contact-points', version: 1, model_id: modelId, bones, points };
}

/** A glitch sphere where the model touches something, for this frame. */
export interface ContactSphere {
  center: [number, number, number];
  radius: number;
  /** 0..1, before the model's strength. */
  intensity: number;
}

export interface ContactOptions {
  /** How close counts as touching, metres (`contact_margin_m`). */
  margin: number;
  /** Points closer than this belong to one sphere, metres. */
  cluster?: number;
  maxSpheres?: number;
}

/**
 * This frame's contact spheres (decision 0028) — what the app computes live.
 *
 * @param world      the contact points in the world this frame: x y z per
 *                   point (`boneWorld × point`)
 * @param distanceTo signed distance from a world point to the other
 *                   object(s): negative inside, positive outside
 */
export function contactSpheres(
  world: ArrayLike<number>,
  distanceTo: (x: number, y: number, z: number) => number,
  options: ContactOptions,
): ContactSphere[] {
  const margin = Math.max(0, options.margin);
  const cluster = options.cluster ?? 0.06;
  const maxSpheres = options.maxSpheres ?? 8;

  // A point touches when it is inside, or within the margin outside; how
  // hard grows with how deep, full 2 cm past the margin.
  const hits: { x: number; y: number; z: number; strength: number }[] = [];
  for (let i = 0; i + 2 < world.length; i += 3) {
    const x = world[i] as number, y = world[i + 1] as number, z = world[i + 2] as number;
    const d = distanceTo(x, y, z);
    if (d >= margin) continue;
    hits.push({ x, y, z, strength: Math.min(1, Math.max(0, (margin - d) / (margin + 0.02))) });
  }
  hits.sort((a, b) => b.strength - a.strength);

  // Greedy, deepest first: a point joins the first sphere within `cluster`.
  const groups: { sx: number; sy: number; sz: number; n: number; seed: [number, number, number]; peak: number; members: typeof hits }[] = [];
  for (const hit of hits) {
    const group = groups.find(
      (g) => Math.hypot(g.seed[0] - hit.x, g.seed[1] - hit.y, g.seed[2] - hit.z) < cluster,
    );
    if (group) {
      group.sx += hit.x;
      group.sy += hit.y;
      group.sz += hit.z;
      group.n += 1;
      group.members.push(hit);
    } else {
      groups.push({ sx: hit.x, sy: hit.y, sz: hit.z, n: 1, seed: [hit.x, hit.y, hit.z], peak: hit.strength, members: [hit] });
    }
  }

  return groups.slice(0, maxSpheres).map((group) => {
    const cx = group.sx / group.n, cy = group.sy / group.n, cz = group.sz / group.n;
    let spread = 0;
    for (const member of group.members) spread = Math.max(spread, Math.hypot(member.x - cx, member.y - cy, member.z - cz));
    return {
      center: [round(cx), round(cy), round(cz)],
      // The contact and a little more; points are ~2–4 cm apart on a body.
      radius: round(Math.min(0.12, Math.max(0.03, spread + 0.025))),
      intensity: round(group.peak),
    };
  });
}

/** What is drawn for a contact sphere, with the model's strength (0..1). */
export function contactShown(intensity: number, strength: number): number {
  return Math.min(1, Math.max(0, intensity) * (0.6 + 0.8 * Math.min(1, Math.max(0, strength))));
}

/** The world positions of the contact points this frame, from their bones. */
export function contactPointsInWorld(
  set: ContactPointSet,
  boneWorld: (bone: string) => Mat4 | undefined,
): Float64Array {
  const count = Math.floor(set.points.length / 7);
  const out = new Float64Array(count * 3);
  const matrices = set.bones.map((bone) => boneWorld(bone));
  for (let i = 0; i < count; i += 1) {
    const matrix = matrices[set.points[i * 7] as number];
    const x = set.points[i * 7 + 1] as number, y = set.points[i * 7 + 2] as number, z = set.points[i * 7 + 3] as number;
    const [wx, wy, wz] = matrix ? transformPoint(matrix, x, y, z) : [x, y, z];
    out[i * 3] = wx;
    out[i * 3 + 1] = wy;
    out[i * 3 + 2] = wz;
  }
  return out;
}
