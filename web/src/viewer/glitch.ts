/**
 * The holo glitch, drawn (decision 0027).
 *
 * Inside each volume of an effect track — a sphere pinned to a bone — the
 * surface breaks up like a failing hologram: its own colours, bit-crushed
 * and noisy, channels pulled apart band by band, fine pixels dropping out
 * and torn blocks now and then, bugged cyan and magenta pixels mixed in,
 * slices of it jumping sideways. Outside, the model is
 * untouched. Translucency is by dropped blocks, not by alpha blending, so the
 * material stays opaque and nothing about draw order changes.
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
  rainLevels,
  sweepAt,
  glitterDensity,
  type RainSettings,
  type ShimmerSettings,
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
}

function createUniforms(): GlitchUniforms {
  return {
    uGlitchCount: { value: 0 },
    uGlitchSpheres: { value: Array.from({ length: MAX_VOLUMES }, () => new THREE.Vector4()) },
    uGlitchIntensity: { value: new Array<number>(MAX_VOLUMES).fill(0) },
    uGlitchTime: { value: 0 },
    uGlitchColor: { value: new THREE.Color(String(PARAMS['color'] ?? '#63e6ff')) },
    uGlitchColor2: { value: new THREE.Color(String(PARAMS['color2'] ?? '#ff4fd8')) },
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
  glitterRate: shimParam('glitter_rate_hz', 2.5),
  glitterLife: shimParam('glitter_life_s', 0.3),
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
{
  float gm = glitchMask(vGlitchWorld);
  if (gm > 0.001) {
    // The look is full from half strength on: a bug is covered, not hinted at.
    float look = smoothstep(0.0, 0.35, gm);
    float tick = floor(uGlitchTime * uGlitchFlicker);
    // Pixels: fine squares. Lines: long horizontal segments, each band
    // slid sideways — a torn signal. Mixed: some bands one, some the other.
    float band = floor(gl_FragCoord.y / (uGlitchBlock * 1.5));
    float lines = uGlitchStyle > 1.5 ? step(0.5, glitchHash(vec2(band, floor(tick * 0.5)))) : uGlitchStyle;
    vec2 square = floor(gl_FragCoord.xy / uGlitchBlock);
    vec2 segment = vec2(floor(gl_FragCoord.x / (uGlitchBlock * 18.0) + glitchHash(vec2(band, tick)) * 9.0), band);
    vec2 px = mix(square, segment, lines);
    vec2 tear = floor(gl_FragCoord.xy / (uGlitchBlock * 4.0));

    // See-through: fine pixels drop out, now and then a torn block.
    float dropped = look * max(uGlitchDropout, 1.0 - uGlitchOpacity);
    if (glitchHash(px + tick * 7.3) < dropped * 0.3) discard;
    if (glitchHash(tear + tick * 1.9) < dropped * 0.12) discard;

    // The surface's own colours, bit-crushed, noisy, channels pulled apart
    // band by band like a broken signal.
    vec3 base = gl_FragColor.rgb;
    vec3 crushed = floor(base * 4.0 + 0.5) / 4.0;
    float shift = (glitchHash(vec2(band, tick)) - 0.5) * (1.4 + 1.2 * lines) * look;
    crushed = vec3(crushed.r * (1.0 + shift), crushed.g * (1.0 - 0.3 * shift), crushed.b * (1.0 - shift));
    crushed *= 0.5 + glitchHash(px * 1.31 + tick);
    float scan = 0.7 + 0.3 * sin(vGlitchWorld.y * uGlitchScan * 6.2831 - uGlitchTime * 12.0);
    crushed *= scan;

    // Bugged hologram pixels mixed in: more of them the harder it glitches.
    vec3 holo = glitchHash(px * 2.17 + tick * 5.1) < 0.5 ? uGlitchColor : uGlitchColor2;
    // Mostly the surface's own colours; the hologram is an admixture.
    float share = 0.12 + 0.18 * look;
    // Holo pixels keep a trace of the surface under them: bugged, not pasted on.
    vec3 result = glitchHash(px * 0.73 + tick * 2.3) < share ? mix(crushed, holo * (0.9 + 0.7 * scan), 0.75) : crushed;
    // A faint sheen over all of it.
    result = mix(result, uGlitchColor, 0.15 * look);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, result, look);
  }
}
{
  // The shimmer (decision 0030): that this is a hologram, quietly — tint,
  // climbing scanlines, a glow along the silhouette, a flicker — and
  // glitter: micro pixels sparkling, most where the surface turns away.
  if (uShimOn > 0.5) {
    vec3 p = vGlitchWorld;
    vec3 n = normalize(cross(dFdx(p), dFdy(p)));
    vec3 toEye = normalize(cameraPosition - p);
    float fresnel = pow(1.0 - abs(dot(n, toEye)), 3.0);
    vec3 c = gl_FragColor.rgb;
    c = mix(c, c * vec3(0.85, 1.05, 1.15) + uGlitchColor * 0.06, uShimHologram * 0.6);
    float scan = 0.5 + 0.5 * sin((p.y + uGlitchTime * ${SHIM.scanSpeed.toFixed(3)}) * ${SHIM.scanlines.toFixed(1)} * 6.2831);
    c *= 1.0 - uShimHologram * 0.18 * (1.0 - scan);
    float flutter = glitchHash(vec2(floor(uGlitchTime * 24.0), 3.3));
    float dip = step(0.97, glitchHash(vec2(floor(uGlitchTime * 6.0), 9.1)));
    c *= 1.0 - uShimFlicker * (0.06 * flutter + 0.25 * dip);
    vec3 rimColor = mix(uGlitchColor, uGlitchColor2, 0.5 + 0.5 * sin(p.y * 3.0 + uGlitchTime * 0.7));
    c += rimColor * uShimRim * fresnel * 0.7;
    vec2 cell = floor(gl_FragCoord.xy / uShimGlitterPx);
    float t = uGlitchTime * ${SHIM.glitterRate.toFixed(2)} + glitchHash(cell * 0.53) * 23.0;
    float slot = floor(t);
    float age = fract(t) / ${(SHIM.glitterRate * SHIM.glitterLife).toFixed(3)};
    if (age < 1.0 && rareHash(cell * 1.3 + slot * 2.1) < uShimGlitter * (0.5 + 1.5 * fresnel)) {
      float twinkle = sin(age * 3.14159);
      float pick = glitchHash(cell + slot);
      vec3 spark = pick < 0.5 ? vec3(1.0) : (pick < 0.75 ? uGlitchColor : uGlitchColor2);
      c = mix(c, spark * 1.5, twinkle * 0.9);
    }
    gl_FragColor.rgb = c;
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
          `#include <common>\n${COMMON}\nuniform vec3 uGlitchColor;\nuniform vec3 uGlitchColor2;\nuniform float uGlitchOpacity;\nuniform float uGlitchBlock;\nuniform float uGlitchDropout;\nuniform float uGlitchScan;\nuniform float uGlitchStyle;\n${RAIN_COMMON}\nuniform float uShimOn;\nuniform float uShimHologram;\nuniform float uShimRim;\nuniform float uShimFlicker;\nuniform float uShimGlitter;\nuniform float uShimGlitterPx;`,
        )
        .replace('#include <dithering_fragment>', FRAGMENT);
    };
    material.customProgramCacheKey = () => 'holo-glitch-11';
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
      if (mesh.isMesh && mesh.name !== 'holo-depth') meshes.push(mesh);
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
