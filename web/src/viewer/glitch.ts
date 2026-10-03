/**
 * The holo effects, drawn (decisions 0027, 0029, 0030, 0033).
 *
 * One hologram, in one style (`holo_style`): the palette, the scanlines, the
 * glow, the pixel. The shimmer shows a little of it all the time; inside a
 * glitch volume — a sphere pinned to a bone where the animation breaks the
 * model, or a contact — the surface becomes the whole hologram and fails:
 * whole scanlines drop out, its pixels tear and drop out, it flickers, slices
 * jump sideways. The wireframe draws the polygon mesh in the palette with a
 * band of light passing over it. Every piece uses the same functions below,
 * so they cannot drift apart. Translucency inside a volume is by dropped
 * pixels, not by blending: the material stays opaque.
 *
 * This is the reference the app's renderer follows (docs/MOBILE-INTEGRATION.md).
 */

import * as THREE from 'three';

import {
  DEFAULT_GLITCH_SETTINGS,
  effectById,
  glitchTimeline,
  HOLO_GLITCH,
  HOLO_RAIN,
  HOLO_SHIMMER,
  contactShown,
  type ContactSphere,
  type EffectClipTrack,
  type GlitchSettings,
  DEFAULT_STYLE_SETTINGS,
  rainLevels,
  sweepAt,
  glitterDensity,
  type RainSettings,
  type ShimmerSettings,
  type StyleSettings,
  type WireframeSettings,
  wireAlpha,
} from '@holo/shared';

const MAX_VOLUMES = 24;

const PARAMS = effectById(HOLO_GLITCH)?.params ?? {};
const RAIN_PARAMS = effectById(HOLO_RAIN)?.params ?? {};
const rainParam = (name: string, fallback: number) => {
  const value = RAIN_PARAMS[name];
  return typeof value === 'number' ? value : fallback;
};
const RAIN = {
  column: rainParam('column_m', 0.004),
  rate: rainParam('rate_hz', 5),
  life: rainParam('drop_life_s', 0.18),
  upFrom: rainParam('up_from', 0.15),
  trickleSpeed: rainParam('trickle_speed_m_s', 0.07),
  trickleTail: rainParam('trickle_m', 0.035),
};
const param = (name: string, fallback: number) => {
  const value = PARAMS[name];
  return typeof value === 'number' ? value : fallback;
};

export interface GlitchUniforms {
  uGlitchCount: { value: number };
  uGlitchSpheres: { value: THREE.Vector4[] };
  uGlitchIntensity: { value: number[] };
  uGlitchTime: { value: number };
  uGlitchColor: { value: THREE.Color };
  uGlitchColor2: { value: THREE.Color };
  uGlitchOpacity: { value: number };
  uGlitchBlock: { value: number };
  uGlitchDropout: { value: number };
  uGlitchJitter: { value: number };
  uGlitchFlicker: { value: number };
  uGlitchScan: { value: number };
  uGlitchFalloff: { value: number };
  /** Draw every volume at full strength — "show me what it covers". */
  uGlitchDebug: { value: number };
  /** 0 pixels, 1 lines, 2 mixed. */
  uGlitchStyle: { value: number };
  /** The rain (decision 0029), from `rainLevels`: 0 — off. */
  uRainOn: { value: number };
  uRainFalling: { value: number };
  uRainTrickling: { value: number };
  uRainSplashing: { value: number };
  uRainSpeed: { value: number };
  uRainTail: { value: number };
  uRainPx: { value: number };
  /** Metres between drops in a column. */
  uRainGap: { value: number };
  /** The shimmer (decision 0030). */
  uShimOn: { value: number };
  uShimHologram: { value: number };
  uShimRim: { value: number };
  uShimFlicker: { value: number };
  uShimGlitter: { value: number };
  uShimGlitterPx: { value: number };
  /** The sweep band's centre height this frame (far away between sweeps), height, strength. */
  uShimSweepY: { value: number };
  uShimSweepH: { value: number };
  uShimSweepStrength: { value: number };
  /** The style (decision 0033); the palette is uGlitchColor / uGlitchColor2. */
  uStyleTint: { value: number };
  uStyleScan: { value: number };
  uStyleScanStrength: { value: number };
  uStyleGlow: { value: number };
  uStylePx: { value: number };
  /** The wireframe (decision 0033). */
  uWireOpacity: { value: number };
  uWireMix: { value: number };
  uWireSweepY: { value: number };
  uWireSweepH: { value: number };
  uWireGlow: { value: number };
}

function createUniforms(): GlitchUniforms {
  return {
    uGlitchCount: { value: 0 },
    uGlitchSpheres: { value: Array.from({ length: MAX_VOLUMES }, () => new THREE.Vector4()) },
    uGlitchIntensity: { value: new Array<number>(MAX_VOLUMES).fill(0) },
    uGlitchTime: { value: 0 },
    uGlitchColor: { value: new THREE.Color(DEFAULT_STYLE_SETTINGS.color) },
    uGlitchColor2: { value: new THREE.Color(DEFAULT_STYLE_SETTINGS.color2) },
    uGlitchOpacity: { value: param('opacity', 0.35) },
    uGlitchBlock: { value: param('block_px', 6) },
    uGlitchDropout: { value: param('dropout', 0.35) },
    uGlitchJitter: { value: param('jitter_m', 0.012) },
    uGlitchFlicker: { value: param('flicker_hz', 14) },
    uGlitchScan: { value: param('scanlines_per_m', 180) },
    uGlitchFalloff: { value: param('falloff', 0.35) },
    uGlitchDebug: { value: 0 },
    uGlitchStyle: { value: 0 },
    uRainOn: { value: 0 },
    uRainFalling: { value: 0 },
    uRainTrickling: { value: 0 },
    uRainSplashing: { value: 0 },
    uRainSpeed: { value: 3 },
    uRainTail: { value: 0.12 },
    uRainPx: { value: 1 },
    uRainGap: { value: 1 },
    uShimOn: { value: 0 },
    uShimHologram: { value: 0 },
    uShimRim: { value: 0 },
    uShimFlicker: { value: 0 },
    uShimGlitter: { value: 0 },
    uShimGlitterPx: { value: 1 },
    uShimSweepY: { value: -1e5 },
    uShimSweepH: { value: 0.08 },
    uShimSweepStrength: { value: 0 },
    uStyleTint: { value: DEFAULT_STYLE_SETTINGS.tint },
    uStyleScan: { value: DEFAULT_STYLE_SETTINGS.scanlines_per_m },
    uStyleScanStrength: { value: DEFAULT_STYLE_SETTINGS.scanline_strength },
    uStyleGlow: { value: DEFAULT_STYLE_SETTINGS.glow },
    uStylePx: { value: DEFAULT_STYLE_SETTINGS.pixel_px },
    uWireOpacity: { value: 0 },
    uWireMix: { value: 0 },
    uWireSweepY: { value: -1e5 },
    uWireSweepH: { value: 0.15 },
    uWireGlow: { value: 0 },
  };
}

const COMMON = /* glsl */ `
uniform int uGlitchCount;
uniform vec4 uGlitchSpheres[${MAX_VOLUMES}];
uniform float uGlitchIntensity[${MAX_VOLUMES}];
uniform float uGlitchTime;
uniform float uGlitchJitter;
uniform float uGlitchFlicker;
uniform float uGlitchFalloff;
uniform float uGlitchDebug;
uniform float uShimSweepY;
uniform float uShimSweepH;
uniform float uShimSweepStrength;
varying vec3 vGlitchWorld;

float glitchHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

// For rare events — a single glitter pixel, a couple of raindrops. The
// sine hash above is steps of ~0.003 in 32-bit floats, so a 0.004 % chance
// came out tens of times more often; this one has no sine in it.
float rareHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// 0 outside every volume, its intensity inside, a soft edge between.
float glitchMask(vec3 world) {
  float mask = 0.0;
  for (int i = 0; i < ${MAX_VOLUMES}; i++) {
    if (i >= uGlitchCount) break;
    vec4 sphere = uGlitchSpheres[i];
    float d = distance(world, sphere.xyz);
    float edge = 1.0 - smoothstep(sphere.w * (1.0 - uGlitchFalloff), sphere.w, d);
    float strength = uGlitchDebug > 0.5 ? 1.0 : uGlitchIntensity[i];
    mask = max(mask, edge * strength);
  }
  // The shimmer's sweep (decision 0030): a band of glitch travelling down.
  float band = 1.0 - smoothstep(uShimSweepH * 0.3, uShimSweepH * 0.5, abs(world.y - uShimSweepY));
  mask = max(mask, band * uShimSweepStrength);
  return mask;
}
`;

/**
 * The hologram itself, for every fragment that draws it — the shimmer, the
 * glitch, the wireframe (decision 0033). One definition: they cannot drift.
 */
const HOLO = /* glsl */ `
uniform vec3 uGlitchColor;
uniform vec3 uGlitchColor2;
uniform float uStyleTint;
uniform float uStyleScan;
uniform float uStyleScanStrength;
uniform float uStyleGlow;
uniform float uStylePx;

// The palette along the model: its two colours drifting into each other.
vec3 holoPalette(vec3 p) {
  return mix(uGlitchColor, uGlitchColor2, 0.5 + 0.5 * sin(p.y * 3.0 + uGlitchTime * 0.7));
}
// Scanlines climbing slowly: 1 on a line, 0 in the gap.
float holoScan(vec3 p) {
  return 0.5 + 0.5 * sin((p.y + uGlitchTime * ${0.05.toFixed(3)}) * uStyleScan * 6.2831);
}
// Which scanline a point is on, for tearing whole lines out.
float holoLine(vec3 p) {
  return floor((p.y + uGlitchTime * ${0.05.toFixed(3)}) * uStyleScan);
}
// The surface as hologram, \`amount\` of the way: the palette, its shading
// kept (light stays light), the scanline gaps darkened.
vec3 holoSurface(vec3 base, vec3 p, float amount) {
  float light = dot(base, vec3(0.299, 0.587, 0.114));
  // A floor of light: a dark surface is still a hologram, not a shadow.
  vec3 holo = holoPalette(p) * (0.45 + 0.9 * light);
  vec3 c = mix(base, mix(base, holo, uStyleTint), amount);
  return c * (1.0 - amount * uStyleScanStrength * 0.7 * (1.0 - holoScan(p)));
}
float holoFresnel(vec3 p) {
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  return pow(1.0 - abs(dot(n, normalize(cameraPosition - p))), 3.0);
}
`;

const RAIN_COMMON = /* glsl */ `
uniform float uRainOn;
uniform float uRainFalling;
uniform float uRainTrickling;
uniform float uRainSplashing;
uniform float uRainSpeed;
uniform float uRainTail;
uniform float uRainPx;
uniform float uRainGap;

// Drops in this point's vertical column, if the column has them: one every
// \`gap\` metres, falling at \`speed\`; 1 at a drop's head, fading up its
// tail, 0 between. Columns are \`cell\` metres square in the world, so a drop
// keeps its place on the model as the camera moves.
float rainStreak(vec3 p, float seed, float cell, float speed, float tail, float gap, float density) {
  vec2 column = floor(p.xz / cell);
  if (rareHash(column + seed) > density) return 0.0;
  float phase = glitchHash(column * 1.91 + seed * 3.7);
  // Height above the drop's head below this point, wrapped every gap.
  float d = mod(p.y + uGlitchTime * speed * (0.8 + 0.4 * phase) + phase * gap * 7.0, gap);
  if (d > tail) return 0.0;
  float k = 1.0 - d / tail;
  return k * k;
}
`;

const SHIMMER_PARAMS = effectById(HOLO_SHIMMER)?.params ?? {};
const shimParam = (name: string, fallback: number) => {
  const value = SHIMMER_PARAMS[name];
  return typeof value === 'number' ? value : fallback;
};
const SHIM = {
  scanlines: shimParam('scanlines_per_m', 140),
  scanSpeed: shimParam('scan_speed_m_s', 0.05),
  glitterRate: shimParam('glitter_rate_hz', 5),
  glitterLife: shimParam('glitter_life_s', 0.18),
};

const VERTEX = /* glsl */ `
#include <project_vertex>
{
  vec4 glitchWorld = modelMatrix * vec4(transformed, 1.0);
  vGlitchWorld = glitchWorld.xyz;
  float gm = glitchMask(glitchWorld.xyz);
  if (gm > 0.001) {
    // Horizontal slices jump sideways, a few at a time.
    float slice = floor(glitchWorld.y * 60.0);
    float tick = floor(uGlitchTime * uGlitchFlicker);
    if (glitchHash(vec2(slice, tick)) > 0.55) {
      mvPosition.x += (glitchHash(vec2(slice + 7.0, tick)) - 0.5) * 2.0 * uGlitchJitter * gm;
      gl_Position = projectionMatrix * mvPosition;
    }
  }
}
`;

const FRAGMENT = /* glsl */ `
#include <dithering_fragment>
// The surface as the file draws it, before any hologram.
vec3 holoBase = gl_FragColor.rgb;
{
  // The shimmer (decision 0030): a little of the hologram, all the time —
  // tint and scanlines, a glow along the silhouette, a flicker — and
  // glitter: its pixels sparkling, most where the surface turns away.
  if (uShimOn > 0.5) {
    vec3 p = vGlitchWorld;
    float fresnel = holoFresnel(p);
    vec3 c = holoSurface(gl_FragColor.rgb, p, uShimHologram * 0.6);
    float flutter = glitchHash(vec2(floor(uGlitchTime * 24.0), 3.3));
    float dip = step(0.97, glitchHash(vec2(floor(uGlitchTime * 6.0), 9.1)));
    c *= 1.0 - uShimFlicker * (0.06 * flutter + 0.25 * dip);
    c += holoPalette(p) * uShimRim * fresnel * (0.35 + 0.65 * uStyleGlow);
    // Glitter as the rain's splashes: a pixel flashes at once and fades,
    // a palette colour with a white heart (the owner, 2026-10-03).
    vec2 cell = floor(gl_FragCoord.xy / uShimGlitterPx);
    float t = uGlitchTime * ${SHIM.glitterRate.toFixed(2)} + glitchHash(cell * 0.53) * 23.0;
    float slot = floor(t);
    float age = fract(t) / ${(SHIM.glitterRate * SHIM.glitterLife).toFixed(3)};
    if (age < 1.0 && rareHash(cell * 1.3 + slot * 2.1) < uShimGlitter * (0.5 + 1.5 * fresnel)) {
      float flash = (1.0 - age) * (1.0 - age);
      vec3 tint = glitchHash(cell + slot) < 0.5 ? uGlitchColor : uGlitchColor2;
      vec3 spark = mix(tint, vec3(1.0), 0.6) * (1.1 + 0.5 * flash) * (1.0 + 0.4 * uStyleGlow);
      c = mix(c, spark, clamp(flash * 1.1, 0.0, 0.95));
    }
    gl_FragColor.rgb = c;
  }
}
{
  // The glitch (decisions 0027, 0033): where the animation breaks the model,
  // the same hologram, all of it, failing. Whole scanlines tear out, its
  // pixels drop out and tear, it flickers; under the dropped bits the world
  // behind shows. The palette and the scanlines are the shimmer's own.
  float gm = glitchMask(vGlitchWorld);
  if (gm > 0.001) {
    // The look is full from a third of the strength on: a bug is covered, not hinted at.
    float look = smoothstep(0.0, 0.35, gm);
    vec3 p = vGlitchWorld;
    float tick = floor(uGlitchTime * uGlitchFlicker);
    float block = max(uStylePx, uGlitchBlock);
    // Pixels: the hologram's own pixels. Lines: long torn segments, each band
    // slid sideways. Mixed: some bands one, some the other.
    float band = floor(gl_FragCoord.y / (block * 1.5));
    float lines = uGlitchStyle > 1.5 ? step(0.5, glitchHash(vec2(band, floor(tick * 0.5)))) : uGlitchStyle;
    vec2 square = floor(gl_FragCoord.xy / block);
    vec2 segment = vec2(floor(gl_FragCoord.x / (block * 18.0) + glitchHash(vec2(band, tick)) * 9.0), band);
    vec2 px = mix(square, segment, lines);

    // See-through: scanlines torn out whole, pixels dropping out.
    float dropped = look * max(uGlitchDropout, 1.0 - uGlitchOpacity);
    if (rareHash(vec2(holoLine(p), tick)) < dropped * 0.45) discard;
    if (glitchHash(px + tick * 7.3) < dropped * 0.3) discard;

    // The hologram, whole: the palette, the scanlines at full depth.
    vec3 c = holoSurface(holoBase, p, 1.0);
    c *= 0.85 + 0.3 * glitchHash(px * 1.31 + tick);
    // The failing signal flickers as one.
    c *= 0.8 + 0.4 * glitchHash(vec2(tick, 5.1));
    // Its pixels flare in the palette, more the harder it fails.
    float flare = glitchHash(px * 2.17 + tick * 5.1);
    vec3 pixel = flare < 0.5 ? uGlitchColor : uGlitchColor2;
    if (glitchHash(px * 0.73 + tick * 2.3) < 0.05 + 0.1 * look) c = mix(c, pixel * (1.0 + 0.8 * uStyleGlow), 0.8);
    // And glows along the silhouette like the rest of it.
    c += holoPalette(p) * holoFresnel(p) * uStyleGlow * 0.8;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, c, look);
  }
}
{
  // The rain (decision 0029). Not water: the hologram being rained on.
  if (uRainOn > 0.5) {
    vec3 p = vGlitchWorld;
    vec3 facet = normalize(cross(dFdx(p), dFdy(p)));

    // Falling: drops cross the model top to bottom in thin columns, a
    // bright head and a fading tail, two layers at different speeds.
    float fall = max(
      rainStreak(p, 0.0, ${RAIN.column.toFixed(4)}, uRainSpeed, uRainTail, uRainGap, uRainFalling),
      rainStreak(p, 17.0, ${RAIN.column.toFixed(4)}, uRainSpeed * 1.35, uRainTail * 0.75, uRainGap * 1.3, uRainFalling * 0.6)
    );
    // Running: water crawling down whatever does not face down.
    float wetSide = smoothstep(-0.35, 0.2, facet.y);
    float run = rainStreak(p, 41.0, ${(RAIN.column * 0.75).toFixed(4)}, ${RAIN.trickleSpeed.toFixed(3)}, ${RAIN.trickleTail.toFixed(3)}, 0.25, uRainTrickling) * wetSide;
    // Splashing: single pixels flashing where the rain lands, facing up.
    float up = smoothstep(${RAIN.upFrom.toFixed(3)}, 0.75, facet.y);
    float splash = 0.0;
    if (up > 0.0) {
      vec2 cell = floor(gl_FragCoord.xy / uRainPx);
      float t = uGlitchTime * ${RAIN.rate.toFixed(2)} + glitchHash(cell * 0.37) * 17.0;
      float slot = floor(t);
      float age = fract(t) / ${(RAIN.rate * RAIN.life).toFixed(3)};
      if (age < 1.0 && rareHash(cell + slot * 1.7) < uRainSplashing * up) splash = (1.0 - age) * (1.0 - age);
    }

    float wet = max(max(fall, run * 0.85), splash);
    if (wet > 0.01) {
      float tick = floor(uGlitchTime * uGlitchFlicker);
      vec2 column = floor(p.xz / ${RAIN.column.toFixed(4)});
      // Each drop keeps a colour; the head burns near white.
      vec3 tint = glitchHash(column * 0.61) < 0.55 ? uGlitchColor : uGlitchColor2;
      vec3 drop = mix(tint, vec3(1.0), smoothstep(0.75, 1.0, wet) * 0.6);
      // A torn pixel here and there, as the rest of the hologram does.
      if (wet > 0.6 && glitchHash(gl_FragCoord.xy + tick * 2.9) < 0.12) discard;
      // The surface shows through the tail: colours bent, not painted over.
      vec3 under = gl_FragColor.rgb * vec3(0.8, 1.0, 1.15);
      gl_FragColor.rgb = mix(under, drop * (1.1 + 0.5 * wet), clamp(wet * 1.1, 0.0, 0.95));
    }
  }
}
`;

/**
 * The wireframe's material (decision 0033): the polygon edges in the palette,
 * faint along the scanlines, lit up by a passing band — light, not a glitch.
 * Where a glitch volume is, the edges fail with it.
 */
const WIRE_VERTEX = /* glsl */ `
#include <project_vertex>
vGlitchWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
// A hair towards the eye: the edge wins the depth test against its own face.
gl_Position.z -= 0.0006 * gl_Position.w;
`;
const WIRE_FRAGMENT = /* glsl */ `
#include <dithering_fragment>
{
  vec3 p = vGlitchWorld;
  float bandHalf = uWireSweepH * 0.5;
  float band = 1.0 - smoothstep(bandHalf * 0.4, bandHalf, abs(p.y - uWireSweepY));
  float lit = band * uWireGlow;
  float gm = glitchMask(p);
  float tick = floor(uGlitchTime * 14.0);
  if (gm > 0.05 && glitchHash(floor(gl_FragCoord.xy / max(uStylePx, 2.0)) + tick) < gm * 0.6) discard;
  vec3 color = mix(uGlitchColor, uGlitchColor2, uWireMix);
  // The band lights the edges up; it does not fill the faces between them.
  float alpha = uWireOpacity * (0.55 + 0.45 * holoScan(p)) + lit * 0.5;
  if (alpha < 0.004) discard;
  vec3 c = color * (1.0 + lit * (1.0 + uStyleGlow)) + vec3(lit * 0.35 * uStyleGlow);
  gl_FragColor = vec4(c, clamp(alpha, 0.0, 1.0));
}
`;

/** Makes every material under `root` able to glitch; returns the controller. */
export class HoloGlitch {
  readonly uniforms = createUniforms();
  private track: EffectClipTrack | null = null;
  private bones: (THREE.Object3D | null)[] = [];
  private readonly point = new THREE.Vector3();
  private settings: GlitchSettings = DEFAULT_GLITCH_SETTINGS;
  private shimmer: ShimmerSettings | null = null;
  /** Each material's opacity as the file had it, for the shimmer's see-through. */
  private readonly originals = new Map<THREE.Material, { opacity: number; transparent: boolean; depthFunc: THREE.DepthModes }>();
  /** Depth-only twins of the model's meshes, for the see-through (`ensureDepthPass`). */
  private readonly depthPass: { mesh: THREE.Mesh; depth: THREE.Mesh }[] = [];
  /** Wireframe twins (`ensureWireframe`), drawn after the surface. */
  private readonly wires: THREE.Mesh[] = [];
  private wireframe: WireframeSettings | null = null;
  private top = 1.8;
  private bottom = 0;
  /** Per volume, the glitch per frame with the settings applied. */
  private timelines: number[][] | null = null;
  private timelinesLoop = true;
  /** This frame's contacts with the probe (decision 0028), drawn after the track. */
  private contacts: ContactSphere[] = [];

  constructor(private readonly root: THREE.Object3D) {
    // The model's height, for the shimmer's sweep: from above its top to below its feet.
    const box = new THREE.Box3().setFromObject(root);
    if (!box.isEmpty()) {
      this.top = box.max.y;
      this.bottom = box.min.y;
    }
    const patched = new Set<THREE.Material>();
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (!this.originals.has(material)) {
          this.originals.set(material, {
            opacity: material.opacity,
            transparent: material.transparent,
            depthFunc: material.depthFunc,
          });
        }
      }
    });
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (patched.has(material)) continue;
        patched.add(material);
        this.patch(material);
      }
    });
  }

  private patch(material: THREE.Material): void {
    const uniforms = this.uniforms;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${COMMON}`)
        .replace('#include <project_vertex>', VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\n${COMMON}\n${HOLO}\nuniform float uGlitchOpacity;\nuniform float uGlitchBlock;\nuniform float uGlitchDropout;\nuniform float uGlitchScan;\nuniform float uGlitchStyle;\n${RAIN_COMMON}\nuniform float uShimOn;\nuniform float uShimHologram;\nuniform float uShimRim;\nuniform float uShimFlicker;\nuniform float uShimGlitter;\nuniform float uShimGlitterPx;`,
        )
        .replace('#include <dithering_fragment>', FRAGMENT);
    };
    material.customProgramCacheKey = () => 'holo-glitch-12';
    material.needsUpdate = true;
  }

  /** The volumes to draw, or `null` for none. */
  setTrack(track: EffectClipTrack | null): void {
    this.track = track;
    this.bones = (track?.volumes ?? [])
      .slice(0, MAX_VOLUMES)
      .map((volume) => this.root.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(volume.bone)) ?? null);
    this.timelines = null;
    if (!track) this.uniforms.uGlitchCount.value = 0;
  }

  /** The model's settings (`GlitchSettings`), applied exactly as the app applies them. */
  setSettings(settings: GlitchSettings): void {
    this.settings = settings;
    this.timelines = null;
    // Harder glitches jump further.
    this.uniforms.uGlitchJitter.value = param('jitter_m', 0.012) * (0.5 + settings.strength);
    this.uniforms.uGlitchStyle.value = settings.style === 'lines' ? 1 : settings.style === 'mixed' ? 2 : 0;
  }

  /** The shimmer, or `null` for none (decision 0030). */
  setShimmer(shimmer: ShimmerSettings | null): void {
    this.shimmer = shimmer;
    const u = this.uniforms;
    u.uShimOn.value = shimmer ? 1 : 0;
    u.uShimHologram.value = shimmer?.hologram ?? 0;
    u.uShimRim.value = shimmer?.rim ?? 0;
    u.uShimFlicker.value = shimmer?.flicker ?? 0;
    u.uShimGlitter.value = glitterDensity(shimmer?.glitter ?? 0);
    u.uShimGlitterPx.value = shimmer?.glitter_px ?? 1;
    u.uShimSweepH.value = shimmer?.sweep_height_m ?? 0.08;
    u.uShimSweepStrength.value = shimmer?.sweep_strength ?? 0;
    if (!shimmer) u.uShimSweepY.value = -1e5;
    this.applyOpacity(shimmer?.opacity ?? 1);
  }

  /**
   * The model see-through (the shimmer's `opacity`): each material's own
   * opacity times it, blended; back to what the file said at 1.
   */
  private applyOpacity(opacity: number): void {
    const see = opacity < 0.999;
    for (const [material, original] of this.originals) {
      const transparent = original.transparent || see;
      if (material.transparent !== transparent) material.needsUpdate = true;
      material.transparent = transparent;
      material.opacity = original.opacity * opacity;
      // Only the nearest surface, which the depth pass below has laid down.
      material.depthFunc = see ? THREE.LessEqualDepth : original.depthFunc;
    }
    if (see) this.ensureDepthPass();
    for (const { mesh, depth } of this.depthPass) {
      depth.visible = see;
      // After everything opaque, depth first, then the colour over it.
      mesh.renderOrder = see ? 2 : 0;
    }
  }

  /**
   * The model see-through *as a whole* (the owner): nothing of its own inside
   * — no inner faces, no arm behind the torso — only the world behind it.
   * Each mesh gets a twin that writes depth only, drawn just before it; the
   * colour then lands on the nearest surface alone and blends with what is
   * behind the model, never with the model itself.
   */
  private ensureDepthPass(): void {
    if (this.depthPass.length > 0) return;
    const depthOnly = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      // Among the transparent, so the opaque world is already there.
      transparent: true,
      // A hair behind, so the colour pass never loses the depth test to it.
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const meshes: THREE.Mesh[] = [];
    this.root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && mesh.name !== 'holo-depth' && mesh.name !== 'holo-wire') meshes.push(mesh);
    });
    for (const mesh of meshes) {
      let depth: THREE.Mesh;
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
        const skinned = mesh as THREE.SkinnedMesh;
        const twin = new THREE.SkinnedMesh(skinned.geometry, depthOnly);
        twin.bind(skinned.skeleton, skinned.bindMatrix);
        twin.bindMode = skinned.bindMode;
        depth = twin;
      } else {
        depth = new THREE.Mesh(mesh.geometry, depthOnly);
      }
      if (mesh.morphTargetInfluences) depth.morphTargetInfluences = mesh.morphTargetInfluences;
      depth.name = 'holo-depth';
      depth.renderOrder = 1;
      depth.frustumCulled = false;
      depth.visible = false;
      // A child with no transform of its own: where the mesh is, it is.
      mesh.add(depth);
      this.depthPass.push({ mesh, depth });
    }
  }

  /** A twin of `mesh` with `material`, on the same skeleton, moving with it. */
  private twin(mesh: THREE.Mesh, material: THREE.Material): THREE.Mesh {
    let twin: THREE.Mesh;
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      const skinned = mesh as THREE.SkinnedMesh;
      const s = new THREE.SkinnedMesh(skinned.geometry, material);
      s.bind(skinned.skeleton, skinned.bindMatrix);
      s.bindMode = skinned.bindMode;
      twin = s;
    } else {
      twin = new THREE.Mesh(mesh.geometry, material);
    }
    if (mesh.morphTargetInfluences) twin.morphTargetInfluences = mesh.morphTargetInfluences;
    twin.frustumCulled = false;
    mesh.add(twin);
    return twin;
  }

  /** The look of every effect (decision 0033). */
  setStyle(style: StyleSettings): void {
    const u = this.uniforms;
    u.uGlitchColor.value.set(style.color);
    u.uGlitchColor2.value.set(style.color2);
    u.uStyleTint.value = style.tint;
    u.uStyleScan.value = style.scanlines_per_m;
    u.uStyleScanStrength.value = style.scanline_strength;
    u.uStyleGlow.value = style.glow;
    u.uStylePx.value = style.pixel_px;
  }

  /** The wireframe, or `null` for none (decision 0033). */
  setWireframe(wireframe: WireframeSettings | null): void {
    this.wireframe = wireframe;
    const u = this.uniforms;
    if (wireframe) this.ensureWireframe();
    for (const wire of this.wires) wire.visible = Boolean(wireframe);
    u.uWireOpacity.value = wireAlpha(wireframe?.opacity ?? 0);
    u.uWireMix.value = wireframe?.color_mix ?? 0;
    u.uWireSweepH.value = wireframe?.sweep_height_m ?? 0.15;
    u.uWireGlow.value = wireframe?.sweep_glow ?? 0;
    if (!wireframe) u.uWireSweepY.value = -1e5;
  }

  private ensureWireframe(): void {
    if (this.wires.length > 0) return;
    const material = new THREE.MeshBasicMaterial({ wireframe: true, transparent: true, depthWrite: false });
    const uniforms = this.uniforms;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${COMMON}`)
        .replace('#include <project_vertex>', WIRE_VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\n${COMMON}\n${HOLO}\nuniform float uWireOpacity;\nuniform float uWireMix;\nuniform float uWireSweepY;\nuniform float uWireSweepH;\nuniform float uWireGlow;`,
        )
        .replace('#include <dithering_fragment>', WIRE_FRAGMENT);
    };
    material.customProgramCacheKey = () => 'holo-wire-1';
    const meshes: THREE.Mesh[] = [];
    this.root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && mesh.name !== 'holo-depth' && mesh.name !== 'holo-wire') meshes.push(mesh);
    });
    for (const mesh of meshes) {
      const wire = this.twin(mesh, material);
      wire.name = 'holo-wire';
      // After the surface and its see-through passes.
      wire.renderOrder = 3;
      this.wires.push(wire);
    }
  }

  /** The rain, or `null` for none; `signal` 0..1 scales it as the app's signal does. */
  setRain(rain: RainSettings | null, signal = 1): void {
    const u = this.uniforms;
    if (!rain) {
      u.uRainOn.value = 0;
      return;
    }
    const levels = rainLevels(rain, signal);
    u.uRainOn.value = levels.on ? 1 : 0;
    u.uRainFalling.value = levels.falling;
    u.uRainTrickling.value = levels.trickling;
    u.uRainSplashing.value = levels.splashing;
    u.uRainSpeed.value = levels.speed;
    u.uRainTail.value = levels.tail;
    u.uRainPx.value = levels.drop_px;
    u.uRainGap.value = levels.gap_m;
  }

  /** Where the model touches the probe this frame; `[]` for nowhere. */
  setContacts(contacts: ContactSphere[]): void {
    this.contacts = contacts;
  }

  setDebug(on: boolean): void {
    this.uniforms.uGlitchDebug.value = on ? 1 : 0;
  }

  /** Call every frame, after the mixer: clip time drives the intensities. */
  update(clipTime: number, loop: boolean, elapsed: number): void {
    const track = this.track;
    this.uniforms.uGlitchTime.value = elapsed;
    // Where the shimmer's band is now, the same arithmetic as the app's.
    if (this.shimmer) {
      this.uniforms.uShimSweepY.value = sweepAt(elapsed, this.shimmer, this.top, this.bottom) ?? -1e5;
    }
    if (this.wireframe) {
      this.uniforms.uWireSweepY.value = sweepAt(elapsed, this.wireframe, this.top, this.bottom) ?? -1e5;
    }
    if (!track) {
      this.uniforms.uGlitchCount.value = this.drawContacts(0);
      return;
    }
    // Room for the contacts after the track's own.
    const volumes = track.volumes.slice(0, MAX_VOLUMES - Math.min(this.contacts.length, 8));
    if (!this.timelines || this.timelinesLoop !== loop) {
      this.timelines = track.volumes.map((volume) => glitchTimeline(volume, track.fps, this.settings, loop));
      this.timelinesLoop = loop;
    }
    const duration = track.duration_s;
    let t = clipTime;
    if (duration > 0) t = loop ? ((t % duration) + duration) % duration : Math.min(Math.max(t, 0), duration);
    const position = t * track.fps;
    const index = Math.floor(position);
    let count = 0;
    volumes.forEach((volume, v) => {
      const bone = this.bones[v];
      if (!bone) return;
      const line = (this.timelines as number[][])[v] as number[];
      const a = line[Math.min(index, line.length - 1)] ?? 0;
      const b = line[Math.min(index + 1, line.length - 1)] ?? 0;
      this.point.set(...volume.center).applyMatrix4(bone.matrixWorld);
      (this.uniforms.uGlitchSpheres.value[count] as THREE.Vector4).set(
        this.point.x,
        this.point.y,
        this.point.z,
        volume.radius * this.settings.radius_scale,
      );
      this.uniforms.uGlitchIntensity.value[count] = a + (b - a) * (position - index);
      count += 1;
    });
    this.uniforms.uGlitchCount.value = this.drawContacts(count);
  }

  /** Appends this frame's contact spheres after `count` others; returns the new count. */
  private drawContacts(count: number): number {
    let next = count;
    for (const contact of this.contacts) {
      if (next >= MAX_VOLUMES) break;
      (this.uniforms.uGlitchSpheres.value[next] as THREE.Vector4).set(...contact.center, contact.radius * this.settings.radius_scale);
      this.uniforms.uGlitchIntensity.value[next] = contactShown(contact.intensity, this.settings.strength);
      next += 1;
    }
    return next;
  }
}
