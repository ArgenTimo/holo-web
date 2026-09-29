/**
 * Where an animation breaks a model (decision 0027).
 *
 * Linear blend skinning — what every engine does, the phone included — moves
 * each vertex by a weighted average of its bones' matrices. Averaged
 * rotations are not rotations: at a bent knee the inside collapses, a twisted
 * wrist pinches to a "candy wrapper", a vertex bound to one bone next to one
 * bound to another folds into a crease. This finds those places by comparing
 * every triangle, frame by frame, with its bind shape:
 *
 *   - collapse: its area shrinks (a bent knee's inside);
 *   - stretch:  an edge lengthens (a shoulder raised);
 *   - crease:   the angle to a neighbour opens up far beyond the bind shape's.
 *
 * Edge lengths and areas, not the deformation gradient: a real mesh has
 * slivers a fraction of a millimetre wide, and across one the gradient reads
 * ×7 when its vertices moved by nothing anyone could see. For the same
 * reason a bone glitches by how much *surface* is broken and how badly, not
 * by its single worst triangle.
 *
 * Flagged triangles are grouped by the bone that moves them most, and each
 * group becomes a sphere pinned to that bone with an intensity per frame —
 * what the app draws the glitch into (effects.ts).
 *
 * Pure numbers in, numbers out: the browser feeds it from three.js, the
 * converter from the glTF itself, and both get the same track.
 */

import type { DeformationReason, EffectClipTrack, EffectVolume } from './effects';
import { invert, multiply, transformPoint, type Mat4 } from './mat4';

export interface SkinnedPrimitiveInput {
  /** Bind shape, xyz per vertex, in the mesh's own space. */
  positions: ArrayLike<number>;
  /** Triangles; `null` for a non-indexed list. */
  indices: ArrayLike<number> | null;
  /** Four joint indices per vertex, into `jointNames`. */
  joints: ArrayLike<number>;
  /** Four weights per vertex. */
  weights: ArrayLike<number>;
  jointNames: string[];
  /** Per joint, column-major. */
  inverseBindMatrices: Mat4[];
  /** The mesh's world matrix at bind (three.js: `bindMatrix`). */
  bindMatrix: Mat4;
}

export interface DeformationClipInput {
  clip: string;
  duration: number;
  /** Frames a second to sample at; the track uses the same. */
  fps: number;
  /** World matrices of the joints, by name, at `time` seconds. */
  jointWorld(time: number): Map<string, Mat4>;
}

export interface DeformationThresholds {
  /** Area ratio below which a triangle starts to count, and where it is full. */
  collapseStart: number;
  collapseFull: number;
  /** Longest edge's stretch where it starts to count, and where it is full. */
  stretchStart: number;
  stretchFull: number;
  /** Dihedral angle opened beyond the bind shape's, degrees. */
  creaseStartDeg: number;
  creaseFullDeg: number;
  /** A bone's volume below this peak is left out. */
  minPeak: number;
  /**
   * Broken surface (area × severity) where a bone starts to glitch, as a
   * share of the model's whole surface; full at `fullAreaFactor` times it.
   */
  minAreaShare: number;
  fullAreaFactor: number;
  /** Broken places of one bone further apart than this are separate spheres, metres. */
  clusterRadius: number;
  /** No sphere is bigger than this, metres: it hides what is broken, not the body. */
  maxRadius: number;
  maxVolumes: number;
}

export const DEFAULT_THRESHOLDS: DeformationThresholds = {
  // Mild on purpose: the track carries a score from the first sign of a
  // break, and the model's intensity decides from where it shows
  // (`shownIntensity`, effects.ts).
  collapseStart: 0.85,
  collapseFull: 0.3,
  stretchStart: 1.15,
  stretchFull: 2.0,
  creaseStartDeg: 25,
  creaseFullDeg: 90,
  minPeak: 0.05,
  minAreaShare: 2e-4,
  fullAreaFactor: 10,
  clusterRadius: 0.1,
  maxRadius: 0.2,
  maxVolumes: 16,
};

const REASONS: DeformationReason[] = ['collapse', 'stretch', 'crease'];

function ramp(value: number, start: number, full: number): number {
  const t = (value - start) / (full - start);
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

interface Prepared {
  input: SkinnedPrimitiveInput;
  vertexCount: number;
  triangles: Uint32Array;
  /** Per triangle: its three edge lengths at bind. */
  restEdges: Float64Array;
  restArea: Float64Array;
  /** Rest centroid, world space at bind. */
  restCentroid: Float64Array;
  /** The bone that moves the triangle most, index into `jointNames`. */
  dominant: Int32Array;
  /** Pairs of triangles sharing an edge, and their dihedral angle at bind. */
  neighbours: Uint32Array;
  restDihedral: Float64Array;
  bindInverse: Float64Array;
}

function cross(ax: number, ay: number, az: number, bx: number, by: number, bz: number): [number, number, number] {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function prepare(input: SkinnedPrimitiveInput): Prepared {
  const p = input.positions;
  const vertexCount = Math.floor(p.length / 3);
  const triangles = input.indices
    ? Uint32Array.from(input.indices as ArrayLike<number>)
    : Uint32Array.from({ length: vertexCount - (vertexCount % 3) }, (_, i) => i);
  const count = Math.floor(triangles.length / 3);

  const restEdges = new Float64Array(count * 3);
  const restArea = new Float64Array(count);
  const restCentroid = new Float64Array(count * 3);
  const restNormal = new Float64Array(count * 3);
  const dominant = new Int32Array(count).fill(-1);

  for (let t = 0; t < count; t += 1) {
    const a = triangles[t * 3] as number, b = triangles[t * 3 + 1] as number, c = triangles[t * 3 + 2] as number;
    const ax = p[a * 3] as number, ay = p[a * 3 + 1] as number, az = p[a * 3 + 2] as number;
    const e1x = (p[b * 3] as number) - ax, e1y = (p[b * 3 + 1] as number) - ay, e1z = (p[b * 3 + 2] as number) - az;
    const e2x = (p[c * 3] as number) - ax, e2y = (p[c * 3 + 1] as number) - ay, e2z = (p[c * 3 + 2] as number) - az;
    const [nx, ny, nz] = cross(e1x, e1y, e1z, e2x, e2y, e2z);
    const area2 = Math.hypot(nx, ny, nz);
    const l1 = Math.hypot(e1x, e1y, e1z);
    if (area2 < 1e-12 || l1 < 1e-9) continue; // degenerate: never flagged

    restArea[t] = area2 / 2;
    restNormal[t * 3] = nx / area2;
    restNormal[t * 3 + 1] = ny / area2;
    restNormal[t * 3 + 2] = nz / area2;

    restEdges[t * 3] = l1;
    restEdges[t * 3 + 1] = Math.hypot(e2x, e2y, e2z);
    restEdges[t * 3 + 2] = Math.hypot(e2x - e1x, e2y - e1y, e2z - e1z);

    const [wx, wy, wz] = transformPoint(
      input.bindMatrix,
      ax + (e1x + e2x) / 3,
      ay + (e1y + e2y) / 3,
      az + (e1z + e2z) / 3,
    );
    restCentroid[t * 3] = wx;
    restCentroid[t * 3 + 1] = wy;
    restCentroid[t * 3 + 2] = wz;

    // The bone with the most weight over the three corners.
    const sums = new Map<number, number>();
    for (const vertex of [a, b, c]) {
      for (let k = 0; k < 4; k += 1) {
        const weight = input.weights[vertex * 4 + k] as number;
        if (weight <= 0) continue;
        const joint = input.joints[vertex * 4 + k] as number;
        sums.set(joint, (sums.get(joint) ?? 0) + weight);
      }
    }
    let best = -1;
    let bestWeight = 0;
    for (const [joint, weight] of sums) {
      if (weight > bestWeight) {
        best = joint;
        bestWeight = weight;
      }
    }
    dominant[t] = best;
  }

  // Edges shared by two triangles, by vertex position — a UV seam splits
  // vertices but not the surface.
  const keyOf = new Map<string, number>();
  const vertexKey = new Uint32Array(vertexCount);
  for (let v = 0; v < vertexCount; v += 1) {
    const key = `${(p[v * 3] as number).toFixed(5)},${(p[v * 3 + 1] as number).toFixed(5)},${(p[v * 3 + 2] as number).toFixed(5)}`;
    let id = keyOf.get(key);
    if (id === undefined) {
      id = keyOf.size;
      keyOf.set(key, id);
    }
    vertexKey[v] = id;
  }
  const edgeOwner = new Map<number, number>();
  const pairs: number[] = [];
  const unique = keyOf.size;
  for (let t = 0; t < count; t += 1) {
    if (dominant[t] === -1) continue;
    for (let e = 0; e < 3; e += 1) {
      const i = vertexKey[triangles[t * 3 + e] as number] as number;
      const j = vertexKey[triangles[t * 3 + ((e + 1) % 3)] as number] as number;
      const key = i < j ? i * unique + j : j * unique + i;
      const other = edgeOwner.get(key);
      if (other === undefined) edgeOwner.set(key, t);
      else if (other !== -1) {
        pairs.push(other, t);
        edgeOwner.set(key, -1); // an edge of three or more: ignore the rest
      }
    }
  }
  const neighbours = Uint32Array.from(pairs);
  const restDihedral = new Float64Array(pairs.length / 2);
  for (let k = 0; k < restDihedral.length; k += 1) {
    const s = neighbours[k * 2] as number, t = neighbours[k * 2 + 1] as number;
    const dot =
      (restNormal[s * 3] as number) * (restNormal[t * 3] as number) +
      (restNormal[s * 3 + 1] as number) * (restNormal[t * 3 + 1] as number) +
      (restNormal[s * 3 + 2] as number) * (restNormal[t * 3 + 2] as number);
    restDihedral[k] = Math.acos(Math.min(1, Math.max(-1, dot)));
  }

  return {
    input,
    vertexCount,
    triangles,
    restEdges,
    restArea,
    restCentroid,
    dominant,
    neighbours,
    restDihedral,
    bindInverse: invert(input.bindMatrix),
  };
}

/** A model's meshes, measured once for all its clips. */
export interface PreparedDeformation {
  readonly prepared: readonly unknown[];
}

export function prepareDeformation(primitives: SkinnedPrimitiveInput[]): PreparedDeformation {
  return { prepared: primitives.map(prepare) };
}

/**
 * Places a broken triangle can belong to: its dominant bone and a cube of
 * `size` metres around its bind-shape centre. Fixed before the frames, so a
 * frame only adds numbers into arrays — with strings and objects per broken
 * triangle per frame a 180k-vertex model took over a minute per clip.
 */
function placesOf(prepared: Prepared[], size: number) {
  const index = new Map<string, number>();
  const bone: string[] = [];
  const inverseBind: Mat4[] = [];
  const placeOf = prepared.map((primitive) => {
    const out = new Int32Array(primitive.restArea.length).fill(-1);
    for (let t = 0; t < out.length; t += 1) {
      const joint = primitive.dominant[t] as number;
      if (joint === -1) continue;
      const name = primitive.input.jointNames[joint] as string;
      const key = `${name}|${Math.floor((primitive.restCentroid[t * 3] as number) / size)}|${Math.floor(
        (primitive.restCentroid[t * 3 + 1] as number) / size,
      )}|${Math.floor((primitive.restCentroid[t * 3 + 2] as number) / size)}`;
      let place = index.get(key);
      if (place === undefined) {
        place = bone.length;
        index.set(key, place);
        bone.push(name);
        inverseBind.push(primitive.input.inverseBindMatrices[joint] as Mat4);
      }
      out[t] = place;
    }
    return out;
  });
  return { placeOf, bone, inverseBind, count: bone.length };
}

/**
 * The glitch volumes for one clip on one model.
 *
 * @param primitives every skinned primitive of the model, or them measured
 *                   once by `prepareDeformation` for many clips
 */
export function analyzeDeformation(
  primitives: SkinnedPrimitiveInput[] | PreparedDeformation,
  clip: DeformationClipInput,
  thresholds: DeformationThresholds = DEFAULT_THRESHOLDS,
): EffectClipTrack {
  const fps = clip.fps;
  const frameCount = Math.max(2, Math.floor(clip.duration * fps + 1e-6) + 1);
  const prepared = (Array.isArray(primitives) ? primitives.map(prepare) : primitives.prepared) as Prepared[];

  let totalArea = 0;
  for (const primitive of prepared) for (const area of primitive.restArea) totalArea += area;
  const minArea = totalArea * thresholds.minAreaShare;
  const creaseStart = (thresholds.creaseStartDeg * Math.PI) / 180;
  const creaseFull = (thresholds.creaseFullDeg * Math.PI) / 180;

  const places = placesOf(prepared, thresholds.clusterRadius);
  // Per place and frame: severity × area, and area, of its broken triangles.
  const broken = new Float64Array(places.count * frameCount);
  const touched = new Float64Array(places.count * frameCount);
  const reasons = new Float64Array(places.count * REASONS.length);
  // Per triangle: the worst it gets, for where the spheres go.
  const worst = prepared.map((primitive) => new Float32Array(primitive.restArea.length));

  for (let frame = 0; frame < frameCount; frame += 1) {
    const time = Math.min(frame / fps, clip.duration);
    const world = clip.jointWorld(time);

    for (let index = 0; index < prepared.length; index += 1) {
      const primitive = prepared[index] as Prepared;
      const { input } = primitive;

      // Joint matrices in the mesh's space: bind⁻¹ · jointWorld · inverseBind · bind.
      const jointCount = input.jointNames.length;
      const matrices = new Float64Array(jointCount * 16);
      for (let j = 0; j < jointCount; j += 1) {
        const jointWorld = world.get(input.jointNames[j] as string);
        let m: Float64Array;
        if (jointWorld) {
          m = multiply(primitive.bindInverse, jointWorld);
          multiply(m, input.inverseBindMatrices[j] as Mat4, m);
          multiply(m, input.bindMatrix, m);
        } else {
          m = new Float64Array(16);
          m[0] = m[5] = m[10] = m[15] = 1;
        }
        matrices.set(m, j * 16);
      }

      // Skin every vertex.
      const p = input.positions;
      const posed = new Float64Array(primitive.vertexCount * 3);
      for (let v = 0; v < primitive.vertexCount; v += 1) {
        const x = p[v * 3] as number, y = p[v * 3 + 1] as number, z = p[v * 3 + 2] as number;
        let ox = 0, oy = 0, oz = 0, total = 0;
        for (let k = 0; k < 4; k += 1) {
          const w = input.weights[v * 4 + k] as number;
          if (w <= 0) continue;
          const o = (input.joints[v * 4 + k] as number) * 16;
          ox += w * ((matrices[o] as number) * x + (matrices[o + 4] as number) * y + (matrices[o + 8] as number) * z + (matrices[o + 12] as number));
          oy += w * ((matrices[o + 1] as number) * x + (matrices[o + 5] as number) * y + (matrices[o + 9] as number) * z + (matrices[o + 13] as number));
          oz += w * ((matrices[o + 2] as number) * x + (matrices[o + 6] as number) * y + (matrices[o + 10] as number) * z + (matrices[o + 14] as number));
          total += w;
        }
        if (total > 0) {
          posed[v * 3] = ox / total;
          posed[v * 3 + 1] = oy / total;
          posed[v * 3 + 2] = oz / total;
        } else {
          posed[v * 3] = x;
          posed[v * 3 + 1] = y;
          posed[v * 3 + 2] = z;
        }
      }

      // Per triangle.
      const count = primitive.restArea.length;
      const severity = new Float64Array(count);
      const reason = new Uint8Array(count);
      const normals = new Float64Array(count * 3);
      const { triangles } = primitive;
      for (let t = 0; t < count; t += 1) {
        if (primitive.dominant[t] === -1) continue;
        const a = triangles[t * 3] as number, b = triangles[t * 3 + 1] as number, c = triangles[t * 3 + 2] as number;
        const ax = posed[a * 3] as number, ay = posed[a * 3 + 1] as number, az = posed[a * 3 + 2] as number;
        const f1x = (posed[b * 3] as number) - ax, f1y = (posed[b * 3 + 1] as number) - ay, f1z = (posed[b * 3 + 2] as number) - az;
        const f2x = (posed[c * 3] as number) - ax, f2y = (posed[c * 3 + 1] as number) - ay, f2z = (posed[c * 3 + 2] as number) - az;
        // Inline, with sqrt: this runs for every triangle of every frame, and
        // Math.hypot and a fresh array each time made a big model take minutes.
        const nx = f1y * f2z - f1z * f2y, ny = f1z * f2x - f1x * f2z, nz = f1x * f2y - f1y * f2x;
        const area2 = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (area2 > 0) {
          normals[t * 3] = nx / area2;
          normals[t * 3 + 1] = ny / area2;
          normals[t * 3 + 2] = nz / area2;
        }
        const areaRatio = area2 / 2 / (primitive.restArea[t] as number);

        const edges = primitive.restEdges;
        const g1x = f2x - f1x, g1y = f2y - f1y, g1z = f2z - f1z;
        const longest = Math.max(
          Math.sqrt(f1x * f1x + f1y * f1y + f1z * f1z) / (edges[t * 3] as number),
          Math.sqrt(f2x * f2x + f2y * f2y + f2z * f2z) / (edges[t * 3 + 1] as number),
          Math.sqrt(g1x * g1x + g1y * g1y + g1z * g1z) / (edges[t * 3 + 2] as number),
        );

        const collapse = ramp(1 - areaRatio, 1 - thresholds.collapseStart, 1 - thresholds.collapseFull);
        const stretch = ramp(longest, thresholds.stretchStart, thresholds.stretchFull);
        if (collapse >= stretch) {
          severity[t] = collapse;
          reason[t] = 0;
        } else {
          severity[t] = stretch;
          reason[t] = 1;
        }
      }

      // Creases: the angle between neighbours opened far past the bind shape's.
      const { neighbours, restDihedral } = primitive;
      for (let k = 0; k < restDihedral.length; k += 1) {
        const s = neighbours[k * 2] as number, t = neighbours[k * 2 + 1] as number;
        const dot =
          (normals[s * 3] as number) * (normals[t * 3] as number) +
          (normals[s * 3 + 1] as number) * (normals[t * 3 + 1] as number) +
          (normals[s * 3 + 2] as number) * (normals[t * 3 + 2] as number);
        const opened = Math.acos(Math.min(1, Math.max(-1, dot))) - (restDihedral[k] as number);
        if (opened <= creaseStart) continue;
        const crease = ramp(opened, creaseStart, creaseFull);
        if (crease > (severity[s] as number)) {
          severity[s] = crease;
          reason[s] = 2;
        }
        if (crease > (severity[t] as number)) {
          severity[t] = crease;
          reason[t] = 2;
        }
      }

      const placeOf = places.placeOf[index] as Int32Array;
      const worstOf = worst[index] as Float32Array;
      for (let t = 0; t < count; t += 1) {
        const value = severity[t] as number;
        if (value <= 0.05) continue;
        const place = placeOf[t] as number;
        const area = primitive.restArea[t] as number;
        broken[place * frameCount + frame] = (broken[place * frameCount + frame] as number) + value * area;
        touched[place * frameCount + frame] = (touched[place * frameCount + frame] as number) + area;
        const r = place * REASONS.length + (reason[t] as number);
        reasons[r] = (reasons[r] as number) + value * area;
        if (value > (worstOf[t] as number)) worstOf[t] = value;
      }
    }
  }

  // Where each place's sphere goes: around its worst-hit triangles.
  const sum = new Float64Array(places.count * 4);
  prepared.forEach((primitive, index) => {
    const placeOf = places.placeOf[index] as Int32Array;
    const worstOf = worst[index] as Float32Array;
    for (let t = 0; t < worstOf.length; t += 1) {
      const value = worstOf[t] as number;
      if (value <= 0) continue;
      const o = (placeOf[t] as number) * 4;
      sum[o] = (sum[o] as number) + (primitive.restCentroid[t * 3] as number) * value;
      sum[o + 1] = (sum[o + 1] as number) + (primitive.restCentroid[t * 3 + 1] as number) * value;
      sum[o + 2] = (sum[o + 2] as number) + (primitive.restCentroid[t * 3 + 2] as number) * value;
      sum[o + 3] = (sum[o + 3] as number) + value;
    }
  });
  const distances: number[][] = Array.from({ length: places.count }, () => []);
  prepared.forEach((primitive, index) => {
    const placeOf = places.placeOf[index] as Int32Array;
    const worstOf = worst[index] as Float32Array;
    for (let t = 0; t < worstOf.length; t += 1) {
      if ((worstOf[t] as number) <= 0) continue;
      const place = placeOf[t] as number;
      const w = sum[place * 4 + 3] as number;
      const dx = (primitive.restCentroid[t * 3] as number) - (sum[place * 4] as number) / w;
      const dy = (primitive.restCentroid[t * 3 + 1] as number) - (sum[place * 4 + 1] as number) / w;
      const dz = (primitive.restCentroid[t * 3 + 2] as number) - (sum[place * 4 + 2] as number) / w;
      (distances[place] as number[]).push(Math.sqrt(dx * dx + dy * dy + dz * dz));
    }
  });

  const found: { volume: EffectVolume; world: [number, number, number]; weight: number }[] = [];
  for (let place = 0; place < places.count; place += 1) {
    const w = sum[place * 4 + 3] as number;
    if (w <= 0) continue;

    // The score: how badly the place is broken (mean severity over its
    // surface), counted only once enough of it is — a big, mildly bent
    // area is mild, and a sliver is nothing.
    const raw: number[] = [];
    for (let f = 0; f < frameCount; f += 1) {
      const area = broken[place * frameCount + f] as number;
      const surface = touched[place * frameCount + f] as number;
      raw.push(surface > 0 ? (area / surface) * ramp(area, minArea, minArea * thresholds.fullAreaFactor) : 0);
    }
    const peak = Math.max(...raw);
    if (peak < thresholds.minPeak) continue;

    // Show up a little before the break and fade after it.
    const intensity: number[] = [];
    for (let f = 0; f < frameCount; f += 1) {
      const near = (d: number) => raw[Math.min(frameCount - 1, Math.max(0, f + d))] as number;
      const value = Math.max(near(0), 0.75 * near(-1), 0.75 * near(1), 0.45 * near(-2), 0.45 * near(2));
      intensity.push(Math.round(value * 100) / 100);
    }

    const cx = (sum[place * 4] as number) / w, cy = (sum[place * 4 + 1] as number) / w, cz = (sum[place * 4 + 2] as number) / w;
    const sorted = (distances[place] as number[]).sort((a, b) => a - b);
    const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] ?? 0;
    const radius = Math.min(thresholds.maxRadius, Math.max(0.04, p90 * 1.15 + 0.02));

    let reasonIndex = 0;
    for (let r = 1; r < REASONS.length; r += 1) {
      if ((reasons[place * REASONS.length + r] as number) > (reasons[place * REASONS.length + reasonIndex] as number)) {
        reasonIndex = r;
      }
    }

    const center = transformPoint(places.inverseBind[place] as Mat4, cx, cy, cz);
    found.push({
      world: [cx, cy, cz],
      weight: w,
      volume: {
        bone: places.bone[place] as string,
        center: center.map((value) => Math.round(value * 10000) / 10000) as [number, number, number],
        radius: Math.round(radius * 1000) / 1000,
        intensity,
        peak: Math.round(peak * 100) / 100,
        reason: REASONS[reasonIndex] as DeformationReason,
      },
    });
  }

  // A knee's broken triangles belong half to the thigh, half to the shin:
  // two spheres over one place. The one with more of it stays, grown to
  // cover both.
  found.sort((a, b) => b.weight - a.weight);
  const volumes: EffectVolume[] = [];
  const kept: typeof found = [];
  for (const candidate of found) {
    const host = kept.find(
      (k) =>
        Math.hypot(k.world[0] - candidate.world[0], k.world[1] - candidate.world[1], k.world[2] - candidate.world[2]) <
        0.75 * (k.volume.radius + candidate.volume.radius),
    );
    if (!host) {
      kept.push(candidate);
      continue;
    }
    const distance = Math.hypot(
      host.world[0] - candidate.world[0],
      host.world[1] - candidate.world[1],
      host.world[2] - candidate.world[2],
    );
    host.volume.radius =
      Math.round(Math.min(thresholds.maxRadius * 1.25, Math.max(host.volume.radius, distance + candidate.volume.radius)) * 1000) / 1000;
    host.volume.intensity = host.volume.intensity.map((value, f) => Math.max(value, candidate.volume.intensity[f] ?? 0));
    host.volume.peak = Math.max(host.volume.peak, candidate.volume.peak);
  }
  for (const k of kept) volumes.push(k.volume);

  volumes.sort((a, b) => b.peak - a.peak || a.bone.localeCompare(b.bone));
  return {
    clip: clip.clip,
    duration_s: Math.round(clip.duration * 1000) / 1000,
    fps,
    volumes: volumes.slice(0, thresholds.maxVolumes),
  };
}
