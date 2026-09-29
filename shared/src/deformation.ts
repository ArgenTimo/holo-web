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
 *   - crease:   the angle to a neighbour opens up far beyond the bind shape's;
 *   - intersect: a point of one part of the body is inside another — a
 *     hand through a thigh. Only parts that were apart in the bind shape:
 *     an armpit or a crotch is close by design.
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
import { humanoidKey } from './humanoid-map';
import { invert, multiply, transformPoint, type Mat4 } from './mat4';

/**
 * The part of a body a bone moves, for "one part through another": a
 * fingertip in a fist is the hand in the hand, not a bug. From the humanoid
 * role (humanoid-map.ts); a bone of no known role is a part of its own, and
 * only the bind-distance rule keeps its neighbours apart.
 */
function bodyPartOf(bone: string): string {
  const key = humanoidKey(bone);
  if (!key) {
    // Roles the table does not name — UE5's `index_04_leaf_l` fingertips and
    // `*_metacarpal_l`, a fourth finger joint — are still part of a hand.
    const plain = bone.replace(/^mixamorig\d*:?/i, '');
    if (/thumb|index|middle|ring|pinky|finger|metacarpal|hand|palm/i.test(plain)) {
      const side = /left|(^|[_.\s-])l($|[_.\s-])/i.test(plain) ? 'l' : /right|(^|[_.\s-])r($|[_.\s-])/i.test(plain) ? 'r' : '';
      if (side) return `${side}_hand`;
    }
    return `bone:${bone}`;
  }
  if (key === 'hips' || key === 'spine' || key === 'chest' || key === 'upperchest') return 'torso';
  if (key === 'neck' || key === 'head') return key;
  const side = key.slice(0, 1);
  const role = key.slice(2);
  if (role === 'hand' || /^(thumb|index|middle|ring|pinky)\d$/.test(role)) return `${side}_hand`;
  return `${side}_${role}`;
}

/**
 * Parts that meet at a joint, or rest against each other by design — an
 * armpit, a crotch, inner thighs: pressed together, they are a body, not a
 * bug. Everything else (a hand and a thigh, a forearm and the face) is apart.
 */
const TOUCHING: [string, string][] = [
  ['torso', 'neck'],
  ['neck', 'head'],
  ...(['l', 'r'] as const).flatMap((s): [string, string][] => [
    ['torso', `${s}_shoulder`],
    ['torso', `${s}_upperarm`],
    ['neck', `${s}_shoulder`],
    [`${s}_shoulder`, `${s}_upperarm`],
    [`${s}_upperarm`, `${s}_lowerarm`],
    [`${s}_lowerarm`, `${s}_hand`],
    ['torso', `${s}_upperleg`],
    [`${s}_upperleg`, `${s}_lowerleg`],
    [`${s}_lowerleg`, `${s}_foot`],
    [`${s}_foot`, `${s}_toes`],
  ]),
  ['l_upperleg', 'r_upperleg'],
];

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
  /** Called as frames are done, for a progress bar. */
  onProgress?(done: number, total: number): void;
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
  /** How far to look for another part's surface around a point, metres. */
  intersectRadius: number;
  /** Two points closer than this in the bind shape are never "through" each other. */
  intersectMinBindDistance: number;
  /** Depth behind the other surface where it starts to count, and where it is full. */
  intersectDepthStart: number;
  intersectDepthFull: number;
  /** Points checked per frame, spread over the model. */
  intersectSamples: number;
  /** Places of a part inside another are this fine, metres: a fingertip, not the hand. */
  intersectCell: number;
  /** A sphere over a part inside another is at most this, metres. */
  intersectMaxRadius: number;
  /** Two such spheres of one part merge only while the union stays this small. */
  intersectMergeRadius: number;
  maxVolumes: number;
}

export const DEFAULT_THRESHOLDS: DeformationThresholds = {
  // Where a *bug* starts, not where a body merely moves — tuned on the
  // owner's UE5 superheroes: a walk, an idle, a sit showed nothing; a
  // collapsed knee, a stretched shoulder, a hand in a thigh do. The
  // model's intensity then chooses among the bugs (`shownIntensity`,
  // effects.ts) — at its highest it still never reaches ordinary motion
  // (the owner, 2026-09-29: "only bugs and artefacts, not any movement").
  collapseStart: 0.45,
  collapseFull: 0.2,
  stretchStart: 1.6,
  stretchFull: 2.3,
  creaseStartDeg: 60,
  creaseFullDeg: 110,
  minPeak: 0.05,
  minAreaShare: 5e-4,
  fullAreaFactor: 10,
  clusterRadius: 0.08,
  maxRadius: 0.12,
  intersectRadius: 0.04,
  // Deep, and between parts far apart in the bind shape: a hand through a
  // thigh. Inner thighs brushing in a walk, an arm grazing the ribs — a few
  // millimetres, parts close by design — are how bodies move.
  intersectMinBindDistance: 0.12,
  intersectDepthStart: 0.004,
  intersectDepthFull: 0.015,
  intersectSamples: 10000,
  intersectCell: 0.04,
  intersectMaxRadius: 0.08,
  intersectMergeRadius: 0.06,
  maxVolumes: 24,
};

const REASONS: DeformationReason[] = ['collapse', 'stretch', 'crease', 'intersect'];
const INTERSECT = 3;
/** Points kept per grid cell in the "through" search. */
const CELL_CAP = 12;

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
  /** Per vertex: the bone that moves it most, its share of the surface, where it is at bind. */
  vertexDominant: Int32Array;
  vertexArea: Float64Array;
  vertexBind: Float64Array;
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

  const vertexDominant = new Int32Array(vertexCount).fill(-1);
  const vertexBind = new Float64Array(vertexCount * 3);
  for (let v = 0; v < vertexCount; v += 1) {
    let best = -1;
    let bestWeight = 0;
    for (let k = 0; k < 4; k += 1) {
      const weight = input.weights[v * 4 + k] as number;
      if (weight > bestWeight) {
        bestWeight = weight;
        best = input.joints[v * 4 + k] as number;
      }
    }
    vertexDominant[v] = best;
    const [x, y, z] = transformPoint(input.bindMatrix, p[v * 3] as number, p[v * 3 + 1] as number, p[v * 3 + 2] as number);
    vertexBind[v * 3] = x;
    vertexBind[v * 3 + 1] = y;
    vertexBind[v * 3 + 2] = z;
  }
  const vertexArea = new Float64Array(vertexCount);
  for (let t = 0; t < count; t += 1) {
    const third = (restArea[t] as number) / 3;
    for (let k = 0; k < 3; k += 1) {
      const v = triangles[t * 3 + k] as number;
      vertexArea[v] = (vertexArea[v] as number) + third;
    }
  }

  return {
    vertexDominant,
    vertexArea,
    vertexBind,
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
function placesOf(prepared: Prepared[], size: number, vertexSize: number) {
  const index = new Map<string, number>();
  const bone: string[] = [];
  const inverseBind: Mat4[] = [];
  const placeFor = (primitive: Prepared, joint: number, at: Float64Array, i: number, cell = size): number => {
    const name = primitive.input.jointNames[joint] as string;
    const key = `${cell}|${name}|${Math.floor((at[i * 3] as number) / cell)}|${Math.floor((at[i * 3 + 1] as number) / cell)}|${Math.floor(
      (at[i * 3 + 2] as number) / cell,
    )}`;
    let place = index.get(key);
    if (place === undefined) {
      place = bone.length;
      index.set(key, place);
      bone.push(name);
      inverseBind.push(primitive.input.inverseBindMatrices[joint] as Mat4);
    }
    return place;
  };
  const placeOf = prepared.map((primitive) => {
    const out = new Int32Array(primitive.restArea.length).fill(-1);
    for (let t = 0; t < out.length; t += 1) {
      const joint = primitive.dominant[t] as number;
      if (joint !== -1) out[t] = placeFor(primitive, joint, primitive.restCentroid, t);
    }
    return out;
  });
  const vertexPlaceOf = prepared.map((primitive) => {
    const out = new Int32Array(primitive.vertexCount).fill(-1);
    for (let v = 0; v < out.length; v += 1) {
      const joint = primitive.vertexDominant[v] as number;
      if (joint !== -1) out[v] = placeFor(primitive, joint, primitive.vertexBind, v, vertexSize);
    }
    return out;
  });
  return { placeOf, vertexPlaceOf, bone, inverseBind, count: bone.length };
}

/**
 * Points of one part of the body inside another (a hand through a thigh),
 * for one frame. Every `stride`-th vertex is a sample; for each, the samples
 * of *other* bones within `intersectRadius` that were apart in the bind
 * shape; it is inside when it lies behind such a neighbour's surface —
 * against its normal — by more than `intersectDepthStart`.
 *
 * @returns per primitive, per sampled vertex, how deep it is (0..1 severity)
 */
function intersections(
  prepared: Prepared[],
  posed: Float64Array[],
  normals: Float32Array[],
  boneIds: Int32Array[],
  apart: Uint8Array,
  partCount: number,
  stride: number,
  thresholds: DeformationThresholds,
): { primitive: number; vertex: number; severity: number }[] {
  const h = thresholds.intersectRadius;
  const minBind2 = thresholds.intersectMinBindDistance ** 2;
  const points: number[] = []; // primitive, vertex pairs
  const grid = new Map<number, number[]>();
  const cellKey = (x: number, y: number, z: number) =>
    (Math.floor(x / h) * 73856093) ^ (Math.floor(y / h) * 19349663) ^ (Math.floor(z / h) * 83492791);

  prepared.forEach((primitive, index) => {
    const at = posed[index] as Float64Array;
    const bones = boneIds[index] as Int32Array;
    for (let v = 0; v < primitive.vertexCount; v += stride) {
      if ((bones[v] as number) === -1) continue;
      const id = points.length / 2;
      points.push(index, v);
      const key = cellKey(at[v * 3] as number, at[v * 3 + 1] as number, at[v * 3 + 2] as number);
      const cell = grid.get(key);
      // A cell keeps a handful: hair and layered clothes pack hundreds of
      // points into one, and checking all of them against each other made
      // a big model take minutes. A few per cell still find the surface.
      if (!cell) grid.set(key, [id]);
      else if (cell.length < CELL_CAP) cell.push(id);
    }
  });

  const out: { primitive: number; vertex: number; severity: number }[] = [];
  for (let i = 0; i < points.length / 2; i += 1) {
    const pi = points[i * 2] as number, vi = points[i * 2 + 1] as number;
    const at = posed[pi] as Float64Array;
    const x = at[vi * 3] as number, y = at[vi * 3 + 1] as number, z = at[vi * 3 + 2] as number;
    const bone = (boneIds[pi] as Int32Array)[vi] as number;
    const bind = (prepared[pi] as Prepared).vertexBind;
    const bx = bind[vi * 3] as number, by = bind[vi * 3 + 1] as number, bz = bind[vi * 3 + 2] as number;
    const cx = Math.floor(x / h), cy = Math.floor(y / h), cz = Math.floor(z / h);
    // The nearest point of another part decides which side of it this one is on.
    let nearest = h * h;
    let depth = 0;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const cell = grid.get(((cx + dx) * 73856093) ^ ((cy + dy) * 19349663) ^ ((cz + dz) * 83492791));
          if (!cell) continue;
          for (const j of cell) {
            const pj = points[j * 2] as number, vj = points[j * 2 + 1] as number;
            if (!apart[bone * partCount + ((boneIds[pj] as Int32Array)[vj] as number)]) continue;
            const other = posed[pj] as Float64Array;
            const ox = x - (other[vj * 3] as number), oy = y - (other[vj * 3 + 1] as number), oz = z - (other[vj * 3 + 2] as number);
            const d2 = ox * ox + oy * oy + oz * oz;
            if (d2 >= nearest) continue;
            const obind = (prepared[pj] as Prepared).vertexBind;
            const ex = bx - (obind[vj * 3] as number), ey = by - (obind[vj * 3 + 1] as number), ez = bz - (obind[vj * 3 + 2] as number);
            if (ex * ex + ey * ey + ez * ez < minBind2) continue;
            const n = normals[pj] as Float32Array;
            nearest = d2;
            depth = -(ox * (n[vj * 3] as number) + oy * (n[vj * 3 + 1] as number) + oz * (n[vj * 3 + 2] as number));
          }
        }
      }
    }
    const severity = ramp(depth, thresholds.intersectDepthStart, thresholds.intersectDepthFull);
    if (severity > 0.05) out.push({ primitive: pi, vertex: vi, severity });
  }
  return out;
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
  const steps = analyzeDeformationSteps(primitives, clip, thresholds);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/**
 * The same, a frame at a time: yields after each frame, returns the track.
 * The viewer's worker runs a few frames, then looks at its messages — a
 * newer request replaces this one without losing the measured model.
 */
export function* analyzeDeformationSteps(
  primitives: SkinnedPrimitiveInput[] | PreparedDeformation,
  clip: DeformationClipInput,
  thresholds: DeformationThresholds = DEFAULT_THRESHOLDS,
): Generator<number, EffectClipTrack, void> {
  const fps = clip.fps;
  const frameCount = Math.max(2, Math.floor(clip.duration * fps + 1e-6) + 1);
  const prepared = (Array.isArray(primitives) ? primitives.map(prepare) : primitives.prepared) as Prepared[];

  let totalArea = 0;
  for (const primitive of prepared) for (const area of primitive.restArea) totalArea += area;
  const minArea = totalArea * thresholds.minAreaShare;
  const creaseStart = (thresholds.creaseStartDeg * Math.PI) / 180;
  const creaseFull = (thresholds.creaseFullDeg * Math.PI) / 180;

  const places = placesOf(prepared, thresholds.clusterRadius, thresholds.intersectCell);
  // Per place and frame: severity × area, and area, of its broken triangles.
  const broken = new Float64Array(places.count * frameCount);
  const touched = new Float64Array(places.count * frameCount);
  const reasons = new Float64Array(places.count * REASONS.length);
  // Per place and frame, one part inside another: how deep at worst, and at
  // how many samples. Scored apart from the surface: fingers sunk into a
  // thigh are a few square centimetres — nothing by area, glaring to see.
  const insideWorst = new Float64Array(places.count * frameCount);
  const insideCount = new Uint16Array(places.count * frameCount);
  // Per triangle, and per vertex for intersections: the worst it gets, for
  // where the spheres go.
  const worst = prepared.map((primitive) => new Float32Array(primitive.restArea.length));
  const worstVertex = prepared.map((primitive) => new Float32Array(primitive.vertexCount));

  // Parts of the body by bone name across meshes, so a shirt and a body on
  // one part are one; and which parts may press into each other.
  const partIndex = new Map<string, number>();
  const boneIds = prepared.map((primitive) =>
    Int32Array.from(primitive.vertexDominant, (joint) => {
      if (joint === -1) return -1;
      const part = bodyPartOf(primitive.input.jointNames[joint] as string);
      let id = partIndex.get(part);
      if (id === undefined) {
        id = partIndex.size;
        partIndex.set(part, id);
      }
      return id;
    }),
  );
  const partCount = partIndex.size;
  const apart = new Uint8Array(partCount * partCount).fill(1);
  for (let i = 0; i < partCount; i += 1) apart[i * partCount + i] = 0;
  for (const [a, b] of TOUCHING) {
    const i = partIndex.get(a);
    const j = partIndex.get(b);
    if (i === undefined || j === undefined) continue;
    apart[i * partCount + j] = 0;
    apart[j * partCount + i] = 0;
  }
  const totalVertices = prepared.reduce((sum, primitive) => sum + primitive.vertexCount, 0);
  const stride = Math.max(1, Math.ceil(totalVertices / thresholds.intersectSamples));

  for (let frame = 0; frame < frameCount; frame += 1) {
    const time = Math.min(frame / fps, clip.duration);
    const world = clip.jointWorld(time);
    clip.onProgress?.(frame, frameCount);
    const posedAll: Float64Array[] = [];
    const vertexNormals: Float32Array[] = [];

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

      // Vertex normals of the posed surface, for "behind it".
      const vn = new Float32Array(primitive.vertexCount * 3);
      for (let t = 0; t < count; t += 1) {
        const area = primitive.restArea[t] as number;
        for (let k = 0; k < 3; k += 1) {
          const v = triangles[t * 3 + k] as number;
          vn[v * 3] = (vn[v * 3] as number) + (normals[t * 3] as number) * area;
          vn[v * 3 + 1] = (vn[v * 3 + 1] as number) + (normals[t * 3 + 1] as number) * area;
          vn[v * 3 + 2] = (vn[v * 3 + 2] as number) + (normals[t * 3 + 2] as number) * area;
        }
      }
      for (let v = 0; v < primitive.vertexCount; v += 1) {
        const length = Math.sqrt((vn[v * 3] as number) ** 2 + (vn[v * 3 + 1] as number) ** 2 + (vn[v * 3 + 2] as number) ** 2);
        if (length > 0) {
          vn[v * 3] = (vn[v * 3] as number) / length;
          vn[v * 3 + 1] = (vn[v * 3 + 1] as number) / length;
          vn[v * 3 + 2] = (vn[v * 3 + 2] as number) / length;
        }
      }
      posedAll.push(posed);
      vertexNormals.push(vn);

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

    // One part of the body through another. A sample stands for `stride`
    // vertices' worth of surface.
    for (const hit of intersections(prepared, posedAll, vertexNormals, boneIds, apart, partCount, stride, thresholds)) {
      const primitive = prepared[hit.primitive] as Prepared;
      const place = (places.vertexPlaceOf[hit.primitive] as Int32Array)[hit.vertex] as number;
      const area = (primitive.vertexArea[hit.vertex] as number) * stride;
      broken[place * frameCount + frame] = (broken[place * frameCount + frame] as number) + hit.severity * area;
      touched[place * frameCount + frame] = (touched[place * frameCount + frame] as number) + area;
      reasons[place * REASONS.length + INTERSECT] = (reasons[place * REASONS.length + INTERSECT] as number) + hit.severity * area;
      const cell = place * frameCount + frame;
      if (hit.severity > (insideWorst[cell] as number)) insideWorst[cell] = hit.severity;
      insideCount[cell] = Math.min(65535, (insideCount[cell] as number) + 1);
      const worstOf = worstVertex[hit.primitive] as Float32Array;
      if (hit.severity > (worstOf[hit.vertex] as number)) worstOf[hit.vertex] = hit.severity;
    }
    yield frame;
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
    const vertexPlaceOf = places.vertexPlaceOf[index] as Int32Array;
    const worstV = worstVertex[index] as Float32Array;
    for (let v = 0; v < worstV.length; v += 1) {
      const value = worstV[v] as number;
      if (value <= 0) continue;
      const o = (vertexPlaceOf[v] as number) * 4;
      sum[o] = (sum[o] as number) + (primitive.vertexBind[v * 3] as number) * value;
      sum[o + 1] = (sum[o + 1] as number) + (primitive.vertexBind[v * 3 + 1] as number) * value;
      sum[o + 2] = (sum[o + 2] as number) + (primitive.vertexBind[v * 3 + 2] as number) * value;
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
    const vertexPlaceOf = places.vertexPlaceOf[index] as Int32Array;
    const worstV = worstVertex[index] as Float32Array;
    for (let v = 0; v < worstV.length; v += 1) {
      if ((worstV[v] as number) <= 0) continue;
      const place = vertexPlaceOf[v] as number;
      const w = sum[place * 4 + 3] as number;
      const dx = (primitive.vertexBind[v * 3] as number) - (sum[place * 4] as number) / w;
      const dy = (primitive.vertexBind[v * 3 + 1] as number) - (sum[place * 4 + 1] as number) / w;
      const dz = (primitive.vertexBind[v * 3 + 2] as number) - (sum[place * 4 + 2] as number) / w;
      (distances[place] as number[]).push(Math.sqrt(dx * dx + dy * dy + dz * dz));
    }
  });

  const found: { volume: EffectVolume; world: [number, number, number]; weight: number; inverseBind: Mat4 }[] = [];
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
      const surfaceScore = surface > 0 ? (area / surface) * ramp(area, minArea, minArea * thresholds.fullAreaFactor) : 0;
      // Two samples at least: one stray point is noise.
      const inside = (insideCount[place * frameCount + f] as number) >= 2 ? (insideWorst[place * frameCount + f] as number) : 0;
      raw.push(Math.max(surfaceScore, inside));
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
    let reasonIndex = 0;
    for (let r = 1; r < REASONS.length; r += 1) {
      if ((reasons[place * REASONS.length + r] as number) > (reasons[place * REASONS.length + reasonIndex] as number)) {
        reasonIndex = r;
      }
    }
    // The broken zone and a little more; for a part inside another, the
    // contact itself and a centimetre — a fingertip, not the hand.
    const radius =
      reasonIndex === INTERSECT
        ? Math.min(thresholds.intersectMaxRadius, Math.max(0.025, p90 * 1.1 + 0.01))
        : Math.min(thresholds.maxRadius, Math.max(0.035, p90 * 1.15 + 0.015));

    const center = transformPoint(places.inverseBind[place] as Mat4, cx, cy, cz);
    found.push({
      world: [cx, cy, cz],
      weight: w,
      inverseBind: places.inverseBind[place] as Mat4,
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

  // A knee's broken triangles belong half to the thigh, half to the shin,
  // and a bent knee spans several cells: overlapping spheres over one place.
  // They become one — the smallest sphere around both — while that stays
  // within `maxRadius`. Not across parts for a body passing through another:
  // the hand's sphere must move with the hand, the thigh's with the thigh.
  found.sort((a, b) => b.weight - a.weight);
  const volumes: EffectVolume[] = [];
  const kept: typeof found = [];
  for (const candidate of found) {
    let merged = false;
    for (const host of kept) {
      const crossing = host.volume.reason === 'intersect' || candidate.volume.reason === 'intersect';
      // The fingers of one hand are one hand; a hand and a thigh are two.
      if (crossing && bodyPartOf(host.volume.bone) !== bodyPartOf(candidate.volume.bone)) continue;
      const d = Math.hypot(
        candidate.world[0] - host.world[0],
        candidate.world[1] - host.world[1],
        candidate.world[2] - host.world[2],
      );
      const r1 = host.volume.radius;
      const r2 = candidate.volume.radius;
      if (d >= r1 + r2) continue;
      const radius = d + r2 <= r1 ? r1 : d + r1 <= r2 ? r2 : (d + r1 + r2) / 2;
      if (radius > (crossing ? thresholds.intersectMergeRadius : thresholds.maxRadius)) continue;
      if (radius !== r1) {
        const shift = d > 0 ? (radius - r1) / d : 0;
        host.world = [
          host.world[0] + (candidate.world[0] - host.world[0]) * shift,
          host.world[1] + (candidate.world[1] - host.world[1]) * shift,
          host.world[2] + (candidate.world[2] - host.world[2]) * shift,
        ];
        host.volume.center = transformPoint(host.inverseBind, ...host.world).map(
          (value) => Math.round(value * 10000) / 10000,
        ) as [number, number, number];
        host.volume.radius = Math.round(radius * 1000) / 1000;
      }
      host.volume.intensity = host.volume.intensity.map((value, f) => Math.max(value, candidate.volume.intensity[f] ?? 0));
      host.volume.peak = Math.max(host.volume.peak, candidate.volume.peak);
      merged = true;
      break;
    }
    if (!merged) kept.push(candidate);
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
