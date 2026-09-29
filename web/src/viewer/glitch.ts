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
  contactShown,
  type ContactSphere,
  type EffectClipTrack,
  type GlitchSettings,
  type RainSettings,
} from '@holo/shared';

const MAX_VOLUMES = 24;

const PARAMS = effectById(HOLO_GLITCH)?.params ?? {};
const RAIN_PARAMS = effectById(HOLO_RAIN)?.params ?? {};
const rainParam = (name: string, fallback: number) => {
  const value = RAIN_PARAMS[name];
  return typeof value === 'number' ? value : fallback;
};
const RAIN_DENSITY = rainParam('density', 0.04);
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
  /** The rain (decision 0029): density 0 — none. */
  uRain: { value: number };
  uRainPx: { value: number };
  uRainRate: { value: number };
  uRainLife: { value: number };
  uRainUpFrom: { value: number };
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
    uRain: { value: 0 },
    uRainPx: { value: 1 },
    uRainRate: { value: rainParam('rate_hz', 5) },
    uRainLife: { value: rainParam('drop_life_s', 0.18) },
    uRainUpFrom: { value: rainParam('up_from', 0.15) },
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
varying vec3 vGlitchWorld;

float glitchHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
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
  return mask;
}
`;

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
  // The rain (decision 0029): on what faces up, now and then a single
  // pixel flashes in a hologram colour and fades — drops, not water.
  if (uRain > 0.0001) {
    vec3 facet = normalize(cross(dFdx(vGlitchWorld), dFdy(vGlitchWorld)));
    float up = smoothstep(uRainUpFrom, 0.75, facet.y);
    if (up > 0.0) {
      vec2 cell = floor(gl_FragCoord.xy / uRainPx);
      // Each pixel on its own clock, so drops do not fall in step.
      float t = uGlitchTime * uRainRate + glitchHash(cell * 0.37) * 17.0;
      float slot = floor(t);
      float age = fract(t) / max(uRainRate * uRainLife, 0.001);
      if (age < 1.0 && glitchHash(cell + slot * 1.7) < uRain * up) {
        float fade = (1.0 - age) * (1.0 - age);
        float kind = glitchHash(cell * 3.1 + slot);
        if (kind < 0.2 && fade > 0.4) discard;
        vec3 drop = kind < 0.6 ? uGlitchColor : uGlitchColor2;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, drop * 1.4, fade * 0.95);
      }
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
  /** Per volume, the glitch per frame with the settings applied. */
  private timelines: number[][] | null = null;
  private timelinesLoop = true;
  /** This frame's contacts with the probe (decision 0028), drawn after the track. */
  private contacts: ContactSphere[] = [];

  constructor(private readonly root: THREE.Object3D) {
    const patched = new Set<THREE.Material>();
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
          `#include <common>\n${COMMON}\nuniform vec3 uGlitchColor;\nuniform vec3 uGlitchColor2;\nuniform float uGlitchOpacity;\nuniform float uGlitchBlock;\nuniform float uGlitchDropout;\nuniform float uGlitchScan;\nuniform float uGlitchStyle;\nuniform float uRain;\nuniform float uRainPx;\nuniform float uRainRate;\nuniform float uRainLife;\nuniform float uRainUpFrom;`,
        )
        .replace('#include <dithering_fragment>', FRAGMENT);
    };
    material.customProgramCacheKey = () => 'holo-glitch-7';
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

  /** The rain, or `null` for none; `signal` 0..1 scales it as the app's signal does. */
  setRain(rain: RainSettings | null, signal = 1): void {
    this.uniforms.uRain.value = rain ? rain.intensity * signal * RAIN_DENSITY : 0;
    this.uniforms.uRainPx.value = rain?.drop_px ?? 1;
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
