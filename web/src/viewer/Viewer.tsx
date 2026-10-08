import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import {
  contactPoints,
  contactPointsInWorld,
  contactSpheres,
  DEFAULT_GLITCH_SETTINGS,
  type ContactPointSet,
  type EffectClipTrack,
  type GlitchSettings,
  type RainSettings,
  type ShimmerSettings,
  DEFAULT_STYLE_SETTINGS,
  type StyleSettings,
  type WireframeSettings,
} from '@holo/shared';

import { EffectReport, type EffectState } from '../components/EffectReport';

import { useShortcuts, type Shortcut } from '../lib/shortcuts';
import { describeBinding, reportClipBinding } from './clip-binding';
import { addBoneBody } from './bone-body';
import { contactPrimitives, DeformationAnalyzer } from './deformation-three';
import { Probe, type ProbeOptions } from './probe';
import { HoloGlitch } from './glitch';
import { retargetClip } from './retarget';
import { REFERENCE_HEIGHT_M, createViewerScene, disposeSubtree, type ViewerScene } from './scene';

export interface ViewerProps {
  /** The canonical GLB to render. Never an output, never the source (11 §11.8). */
  modelUrl: string | null;
  /** An animation GLB whose clips are applied to the model, if any. */
  animationUrl?: string | null;
  onThumbnail?(blob: Blob): void | Promise<void>;
  placeholder?: string;
  /** Effects drawn over the model (decision 0027). */
  effects?: {
    holoGlitch: boolean;
    settings?: GlitchSettings;
    showZones?: boolean;
    rain?: RainSettings | null;
    shimmer?: ShimmerSettings | null;
    /** The look of all of them (decision 0033). */
    style?: StyleSettings;
    wireframe?: WireframeSettings | null;
  };
  /**
   * The glitch's state, for a panel beside the viewer. Without it the viewer
   * reports under itself.
   */
  onEffectState?(state: EffectState): void;
  /** An object to drag through the model, for the contact glitch (decision 0028). */
  probe?: ProbeOptions | null;
}



interface LoadedClip {
  clip: THREE.AnimationClip;
  source: 'model' | 'animation';
  /** Set when moved from another skeleton (retarget.ts): bones matched of all. */
  retargeted?: { mapped: number; total: number };
}

/** Share of a clip's tracks whose node the model has, by name. */
function directCoverage(root: THREE.Object3D, clip: THREE.AnimationClip): number {
  if (clip.tracks.length === 0) return 0;
  const found = clip.tracks.filter((track) => {
    const { nodeName } = THREE.PropertyBinding.parseTrackName(track.name);
    return root.getObjectByName(nodeName) !== undefined;
  }).length;
  return found / clip.tracks.length;
}

const THUMBNAIL_PX = 1024;
const SPEEDS = [0.25, 0.5, 1, 1.5, 2];

// Switching the animation reloads the model file too; a 100k-triangle GLB
// should come from memory, not the network, the second time.
THREE.Cache.enabled = true;

const AUTO_THUMB = new URLSearchParams(window.location.search).get('autothumb') === '1';

export function Viewer({ modelUrl, animationUrl, onThumbnail, placeholder, effects, onEffectState, probe }: ViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<ViewerScene | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const actionRef = useRef<THREE.AnimationAction | null>(null);
  const rootRef = useRef<THREE.Object3D | null>(null);
  const glitchRef = useRef<HoloGlitch | null>(null);
  const analyzerRef = useRef<DeformationAnalyzer | null>(null);
  const probeRef = useRef<Probe | null>(null);
  // The model's contact points (decision 0028) and its bones by name.
  const contactRef = useRef<{ set: ContactPointSet; bones: Map<string, THREE.Object3D> } | null>(null);
  const contactOnRef = useRef<{ on: boolean; margin: number }>({ on: false, margin: 0.01 });
  const loopRef = useRef(true);
  // Per clip key: the analysis is the costly part, the drawing is not.
  const tracksRef = useRef(new Map<string, EffectClipTrack>());
  const tracksModelRef = useRef<string | null>(null);
  const animationUrlRef = useRef<string | null | undefined>(null);
  animationUrlRef.current = animationUrl;
  const [effectTrack, setEffectTrack] = useState<EffectClipTrack | null | 'computing'>(null);
  const [effectProgress, setEffectProgress] = useState(0);
  const [ownShowZones, setOwnShowZones] = useState(false);

  const [clips, setClips] = useState<LoadedClip[]>([]);
  /** the model file currently shown, once fully loaded (the automatic thumbnail waits for it) */
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  // A clip's key, not its name: a model's own `Walk_InPlace` and the separate
  // animation being checked on it are both called that (2026-09-28), and by
  // name the check silently played the model's copy.
  const [selected, setSelected] = useState<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showReference, setShowReference] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [boneBody, setBoneBody] = useState(false);

  // --- scene lifetime -----------------------------------------------------
  useEffect(() => {
    if (!canvasRef.current) return;
    const viewer = createViewerScene(canvasRef.current);
    sceneRef.current = viewer;
    analyzerRef.current = new DeformationAnalyzer();

    const parent = canvasRef.current.parentElement;
    const resize = () => {
      if (parent) viewer.resize(parent.clientWidth, parent.clientHeight);
    };
    resize();
    const observer = new ResizeObserver(resize);
    if (parent) observer.observe(parent);

    const clock = new THREE.Clock();
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      mixerRef.current?.update(clock.getDelta());
      if (actionRef.current) setTime(actionRef.current.time);
      if (glitchRef.current && rootRef.current) {
        rootRef.current.updateMatrixWorld(true);
        // The contact glitch is live: where the model is inside, or at the
        // edge of, the probe this very frame — what the phone does with the
        // real world (decision 0028).
        const contact = contactRef.current;
        const probeNow = probeRef.current;
        if (contact && probeNow && contactOnRef.current.on) {
          probeNow.beginFrame();
          const world = contactPointsInWorld(contact.set, (bone) => contact.bones.get(bone)?.matrixWorld.elements);
          glitchRef.current.setContacts(contactSpheres(world, probeNow.distance, { margin: contactOnRef.current.margin }));
        } else {
          glitchRef.current.setContacts([]);
        }
        glitchRef.current.update(actionRef.current?.time ?? 0, loopRef.current, clock.elapsedTime);
      }
      viewer.controls.update();
      viewer.renderer.render(viewer.scene, viewer.camera);
    };
    tick();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      disposeSubtree(viewer.content);
      viewer.dispose();
      sceneRef.current = null;
      analyzerRef.current?.dispose();
      analyzerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (sceneRef.current) sceneRef.current.reference.visible = showReference;
  }, [showReference]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      const material = mesh.material as THREE.MeshStandardMaterial | undefined;
      if (!material) return;
      for (const one of Array.isArray(material) ? material : [material]) {
        (one as THREE.MeshStandardMaterial).wireframe = wireframe;
      }
    });
  }, [wireframe, clips]);

  // --- loading ------------------------------------------------------------
  useEffect(() => {
    const viewer = sceneRef.current;
    if (!viewer || !modelUrl) {
      setClips([]);
      setSelected(null);
      return;
    }

    let cancelled = false;
    setProgress(0);
    setError(null);

    const loader = new GLTFLoader();
    const onProgress = (event: ProgressEvent) => {
      if (!cancelled && event.lengthComputable) setProgress(event.loaded / event.total);
    };

    loader
      .loadAsync(modelUrl, onProgress)
      .then(async (gltf) => {
        if (cancelled) return;

        disposeSubtree(viewer.content);
        mixerRef.current = null;
        actionRef.current = null;

        viewer.content.add(gltf.scene);
        rootRef.current = gltf.scene;
        glitchRef.current = new HoloGlitch(gltf.scene);
        // Analyses of this model survive switching animations: going back to
        // one already seen shows its glitch at once.
        if (tracksModelRef.current !== modelUrl) {
          tracksRef.current = new Map();
          tracksModelRef.current = modelUrl;
        }
        // Contact points: the same the service sends the phone for this model.
        const bones = new Map<string, THREE.Object3D>();
        gltf.scene.traverse((node) => {
          if ((node as THREE.Bone).isBone) bones.set(node.name, node);
        });
        const points = contactPoints(modelUrl, contactPrimitives(gltf.scene));
        // `''` is the model itself (a static mesh), the others its bones.
        bones.set('', gltf.scene);
        contactRef.current = {
          set: points,
          bones: new Map(
            points.bones
              .map((bone) => [bone, bones.get(THREE.PropertyBinding.sanitizeNodeName(bone)) ?? bones.get(bone)] as const)
              .filter((entry): entry is [string, THREE.Object3D] => entry[1] !== undefined),
          ),
        };
        // Keyed by the file: switching animations reloads the same model,
        // which need not be measured again.
        analyzerRef.current?.setModel(gltf.scene, modelUrl);
        // An animation file on its own: its skeleton is the body.
        setBoneBody(addBoneBody(gltf.scene));

        const loaded: LoadedClip[] = gltf.animations.map((clip) => ({ clip, source: 'model' }));

        if (animationUrl) {
          const animationGltf = await loader.loadAsync(animationUrl);
          if (cancelled) return;
          for (const clip of animationGltf.animations) {
            // Made on this skeleton: played as it is. Made on another: moved
            // across by humanoid role — a preview; the phone never does this.
            if (directCoverage(gltf.scene, clip) >= 0.5) {
              loaded.push({ clip, source: 'animation' });
              continue;
            }
            const moved = retargetClip(clip, animationGltf.scene, gltf.scene);
            loaded.push({
              clip: moved.clip,
              source: 'animation',
              retargeted: { mapped: moved.mapped, total: moved.total },
            });
          }
        }

        mixerRef.current = new THREE.AnimationMixer(gltf.scene);
        setClips(loaded);
        // An animation being previewed is what the operator came to see.
        setSelected(
          clipKey(loaded.find((c) => c.source === 'animation') ?? loaded[0]),
        );
        setProgress(null);
        setLoadedUrl(modelUrl);
      })
      .catch((caught) => {
        if (cancelled) return;
        setProgress(null);
        setError(caught instanceof Error ? caught.message : String(caught));
      });

    return () => {
      cancelled = true;
    };
  }, [modelUrl, animationUrl]);

  // --- the selected clip --------------------------------------------------
  useEffect(() => {
    const mixer = mixerRef.current;
    const root = rootRef.current;
    if (!mixer || !root) return;

    actionRef.current?.stop();
    actionRef.current = null;
    setWarning(null);
    setDuration(0);

    const entry = clips.find((c) => clipKey(c) === selected);
    if (!entry) return;

    // 06 §6.2 — say it out loud before playing, because the failure itself is
    // silent: the timeline advances and nothing moves.
    setWarning(describeBinding(reportClipBinding(root, entry.clip)));

    const action = mixer.clipAction(entry.clip);
    action.reset();
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    action.clampWhenFinished = true;
    action.timeScale = speed;
    action.paused = !playing;
    action.play();

    actionRef.current = action;
    setDuration(entry.clip.duration);
    // `playing` and `speed` are applied by their own effects; re-running this
    // on every pause would restart the clip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips, selected, loop]);

  useEffect(() => {
    if (actionRef.current) actionRef.current.paused = !playing;
  }, [playing]);

  useEffect(() => {
    loopRef.current = loop;
  }, [loop]);

  // --- the holo glitch (decision 0027) ------------------------------------
  const holoGlitch = effects?.holoGlitch ?? false;
  const glitchSettings = effects?.settings ?? DEFAULT_GLITCH_SETTINGS;
  const showVolumes = effects?.showZones ?? ownShowZones;
  contactOnRef.current = { on: holoGlitch && glitchSettings.contact, margin: glitchSettings.contact_margin_m };

  // The probe: made when asked for, reshaped in place, gone when not.
  const probeShape = probe?.shape;
  const probeSize = probe?.size;
  const probeOpacity = probe?.opacity ?? 0.3;
  useEffect(() => {
    const viewer = sceneRef.current;
    if (!viewer || !probeShape || !probeSize) {
      probeRef.current?.dispose();
      probeRef.current = null;
      return;
    }
    const options = { shape: probeShape, size: probeSize, opacity: probeOpacity };
    if (probeRef.current) probeRef.current.setOptions(options);
    else probeRef.current = new Probe(viewer, options);
    // For checking the contact glitch from the console.
    if (import.meta.env.DEV) Object.assign(window, { __probe: probeRef.current });
  }, [probeShape, probeSize, probeOpacity]);
  useEffect(
    () => () => {
      probeRef.current?.dispose();
      probeRef.current = null;
    },
    [],
  );
  useEffect(() => {
    glitchRef.current?.setSettings(glitchSettings);
  }, [glitchSettings, clips]);

  // The rain (decision 0029): live, nothing to compute first.
  const rain = effects?.rain ?? null;
  useEffect(() => {
    glitchRef.current?.setRain(rain);
  }, [rain, clips]);

  // The shimmer (decision 0030): live too.
  const shimmer = effects?.shimmer ?? null;
  useEffect(() => {
    glitchRef.current?.setShimmer(shimmer);
  }, [shimmer, clips]);

  // The style and the wireframe (decision 0033).
  const style = effects?.style ?? DEFAULT_STYLE_SETTINGS;
  useEffect(() => {
    glitchRef.current?.setStyle(style);
  }, [style, clips]);
  const holoWire = effects?.wireframe ?? null;
  useEffect(() => {
    glitchRef.current?.setWireframe(holoWire);
  }, [holoWire, clips]);
  useEffect(() => {
    const glitch = glitchRef.current;
    const root = rootRef.current;
    const entry = clips.find((c) => clipKey(c) === selected);
    if (!glitch || !root || !holoGlitch || !entry) {
      glitch?.setTrack(null);
      setEffectTrack(null);
      return;
    }
    // The clip's file too: two animations can both have a clip called `Idle`.
    const key = `${entry.source === 'animation' ? (animationUrlRef.current ?? '') : ''}|${clipKey(entry) as string}`;
    const cached = tracksRef.current.get(key);
    if (cached) {
      glitch.setTrack(cached);
      setEffectTrack(cached);
      return;
    }
    const analyzer = analyzerRef.current;
    if (!analyzer) return;
    setEffectTrack('computing');
    setEffectProgress(0);
    let current = true;
    analyzer
      .analyze(root, entry.clip, (fraction) => {
        if (current) setEffectProgress(fraction);
      })
      .then((track) => {
        tracksRef.current.set(key, track);
        // For tuning the thresholds from the console on real models.
        if (import.meta.env.DEV) Object.assign(window, { __holo: { root, clip: entry.clip, track } });
        if (!current) return;
        glitch.setTrack(track);
        setEffectTrack(track);
      })
      .catch((error: unknown) => {
        if (!current) return;
        setEffectTrack(null);
        console.error('[glitch]', error);
      });
    // Sampling moved the bones; let the playing clip put them back.
    mixerRef.current?.update(0);
    return () => {
      current = false;
    };
  }, [clips, selected, holoGlitch]);

  useEffect(() => {
    glitchRef.current?.setDebug(showVolumes);
  }, [showVolumes, effectTrack]);

  const effectState: EffectState = !holoGlitch
    ? { status: 'off', progress: 0, track: null }
    : !selected
      ? { status: 'no-clip', progress: 0, track: null }
      : effectTrack === 'computing'
        ? { status: 'computing', progress: effectProgress, track: null }
        : effectTrack
          ? { status: 'ready', progress: 1, track: effectTrack }
          : { status: 'computing', progress: 0, track: null };
  const stateKey = `${effectState.status}|${Math.round(effectState.progress * 20)}|${effectState.track ? effectState.track.clip : ''}`;
  useEffect(() => {
    onEffectState?.(effectState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateKey, effectTrack]);

  useEffect(() => {
    if (actionRef.current) actionRef.current.timeScale = speed;
  }, [speed]);

  const scrub = useCallback((next: number) => {
    if (!actionRef.current) return;
    actionRef.current.time = next;
    mixerRef.current?.update(0);
    setTime(next);
  }, []);

  const resetCamera = useCallback(() => {
    const viewer = sceneRef.current;
    if (!viewer) return;
    viewer.camera.position.set(2.2, 1.5, 2.8);
    viewer.controls.target.set(0, 0.85, 0);
    viewer.controls.update();
  }, []);

  const toggleFullscreen = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void container.requestFullscreen().catch(() => undefined);
  }, []);

  // --- thumbnail (04 §4.8) ------------------------------------------------
  const capture = useCallback(async () => {
    const viewer = sceneRef.current;
    if (!viewer || !onThumbnail) return;

    setCapturing(true);
    const previousBackground = viewer.scene.background;
    const referenceWasVisible = viewer.reference.visible;
    const size = new THREE.Vector2();
    viewer.renderer.getSize(size);

    try {
      // Fixed framing and a transparent background, so thumbnails are
      // comparable between models rather than however the camera was left.
      viewer.scene.background = null;
      viewer.reference.visible = false;
      viewer.renderer.setSize(THUMBNAIL_PX, THUMBNAIL_PX, false);

      const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
      camera.position.set(1.6, 1.15, 2.4);
      camera.lookAt(0, 0.85, 0);
      viewer.renderer.render(viewer.scene, camera);

      const blob = await new Promise<Blob | null>((resolve) =>
        viewer.renderer.domElement.toBlob(resolve, 'image/png'),
      );
      if (blob) await onThumbnail(blob);
    } finally {
      viewer.scene.background = previousBackground;
      viewer.reference.visible = referenceWasVisible;
      viewer.renderer.setSize(size.x, size.y, false);
      setCapturing(false);
    }
  }, [onThumbnail]);

  // Automatic thumbnail (`?autothumb=1`, opened by the platform API's headless browser — platform/, decision 0037):
  // the same capture as the button, once the model is in; the result is left on window for the browser's driver.
  const captureRef = useRef(capture);
  captureRef.current = capture;
  useEffect(() => {
    // not on `capture`: the page passes a new onThumbnail on every render — the timer must survive those
    if (!AUTO_THUMB || !onThumbnail || !modelUrl || loadedUrl !== modelUrl) return;
    const w = window as unknown as { __autothumb?: string };
    if (w.__autothumb) return;
    w.__autothumb = 'capturing';
    setTimeout(() => {
      captureRef.current().then(() => { w.__autothumb = 'done'; }, (e: unknown) => { w.__autothumb = `error: ${String(e)}`; });
    }, 1500);
  }, [loadedUrl, modelUrl, onThumbnail]);

  const hasClips = clips.length > 0;

  const shortcuts = useMemo<Shortcut[]>(
    () => [
      { key: ' ', description: 'играть / пауза', run: () => setPlaying((p) => !p) },
      { key: 'r', description: 'вернуть камеру', run: resetCamera },
      { key: 'f', description: 'во весь экран', run: toggleFullscreen },
      { key: 'w', description: 'каркас', run: () => setWireframe((w) => !w) },
      { key: 'g', description: 'силуэт 1.7 м', run: () => setShowReference((s) => !s) },
    ],
    [resetCamera, toggleFullscreen],
  );

  useShortcuts(shortcuts, modelUrl !== null);

  const clipOptions = useMemo(
    () =>
      clips.map((c) => ({
        key: clipKey(c) as string,
        name: c.clip.name,
        source: c.source,
        label: `${c.clip.name}${c.source === 'animation' ? (c.retargeted ? ' · перенос' : ' · анимация') : ''} · ${c.clip.duration.toFixed(2)} с`,
      })),
    [clips],
  );

  return (
    <div className="viewer">
      <div className="viewer-canvas" ref={containerRef}>
        <canvas ref={canvasRef} />

        {!modelUrl && (
          <div className="viewer-placeholder">{placeholder ?? 'Нет файла для просмотра'}</div>
        )}

        {progress !== null && (
          <div className="viewer-placeholder">
            <div className="viewer-loading">
              <div className="progress" style={{ width: 180 }}>
                <div className="progress-bar" style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
              <span className="muted small">Загрузка модели…</span>
            </div>
          </div>
        )}

        {holoGlitch && effectState.status === 'computing' && progress === null && (
          <div className="effect-progress" role="progressbar" aria-valuenow={Math.round(effectState.progress * 100)}>
            <span>Голо-глитч: анализ анимации</span>
            <div className="progress">
              <div className="progress-bar" style={{ width: `${Math.max(4, Math.round(effectState.progress * 100))}%` }} />
            </div>
            <span className="mono">{Math.round(effectState.progress * 100)}%</span>
          </div>
        )}

        {modelUrl && progress === null && !error && (
          <div className="viewer-overlay">
            <button type="button" className="ghost" onClick={resetCamera} title="Вернуть камеру (R)">
              камера
            </button>
            <button
              type="button"
              className={wireframe ? 'ghost on' : 'ghost'}
              onClick={() => setWireframe(!wireframe)}
              title="Каркас (W)"
            >
              каркас
            </button>
            <button
              type="button"
              className={showReference ? 'ghost on' : 'ghost'}
              onClick={() => setShowReference(!showReference)}
              title={`Силуэт ${REFERENCE_HEIGHT_M} м (G)`}
            >
              {REFERENCE_HEIGHT_M} м
            </button>
            <button type="button" className="ghost" onClick={toggleFullscreen} title="Во весь экран (F)">
              ⛶
            </button>
          </div>
        )}
      </div>

      {error && (
        <p className="error" role="alert">
          Не удалось открыть GLB: {error}
        </p>
      )}

      {warning && (
        <p className="warning" role="alert">
          {warning}
        </p>
      )}

      {boneBody && (
        <p className="muted small">
          В файле анимации нет тела — показан её скелет. Выберите модель выше, чтобы увидеть анимацию на
          персонаже.
        </p>
      )}

      {(() => {
        const moved = clips.find((c) => clipKey(c) === selected)?.retargeted;
        if (!moved) return null;
        return (
          <p className="muted small">
            Анимация сделана на другом скелете и перенесена на этот по ролям костей: сопоставлено{' '}
            {moved.mapped} из {moved.total}. Это только предпросмотр — в приложении анимация играет на
            модели с тем же ригом.
            {moved.mapped === 0 ? ' У этой модели нет скелета — анимировать нечего.' : ''}
          </p>
        );
      })()}

      {holoGlitch && !onEffectState && (
        <EffectReport
          state={effectState}
          settings={glitchSettings}
          showZones={ownShowZones}
          onShowZones={setOwnShowZones}
        />
      )}

      {hasClips && (
        <>
          {/* Every clip in the file, in plain sight: the select below alone was
              missed — "Idle plays, where are the others?" (2026-09-28). */}
          {clipOptions.filter((o) => o.source === 'model').length > 1 && (
            <div className="clip-chips" role="group" aria-label="Анимации в файле">
              <span className="muted small">
                Анимации в файле · {clipOptions.filter((o) => o.source === 'model').length}:
              </span>
              {clipOptions
                .filter((option) => option.source === 'model')
                .map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className={option.key === selected ? 'ghost on' : 'ghost'}
                  onClick={() => {
                    setSelected(option.key);
                    setPlaying(true);
                  }}
                  title={option.label}
                >
                  {option.name}
                </button>
              ))}
            </div>
          )}

          <div className="row wrap viewer-controls">
            <button
              type="button"
              className="secondary play"
              onClick={() => setPlaying(!playing)}
              title="Пробел"
            >
              {playing ? '⏸' : '▶'}
            </button>

            <select
              value={selected ?? ''}
              onChange={(e) => setSelected(e.target.value)}
              aria-label="Клип"
            >
              {clipOptions.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>

            <label className="choice">
              <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} />
              по кругу
            </label>

            <div className="speeds" role="group" aria-label="Скорость">
              {SPEEDS.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={speed === value ? 'ghost on' : 'ghost'}
                  onClick={() => setSpeed(value)}
                >
                  {value}×
                </button>
              ))}
            </div>
          </div>

          {duration > 0 && (
            <div className="row scrubber">
              <input
                type="range"
                min={0}
                max={duration}
                step={Math.max(duration / 200, 0.001)}
                value={Math.min(time, duration)}
                onChange={(e) => scrub(Number(e.target.value))}
                aria-label="Позиция в клипе"
              />
              <span className="muted small mono">
                {time.toFixed(2)} / {duration.toFixed(2)} с
              </span>
            </div>
          )}
        </>
      )}

      {onThumbnail && (
        <div className="row">
          <button
            type="button"
            className="secondary"
            onClick={() => void capture()}
            disabled={!modelUrl || capturing || progress !== null}
          >
            {capturing ? 'Снимаю…' : 'Снять превью'}
          </button>
          <span className="muted small">
            Фиксированный ракурс, прозрачный фон, 1024×1024 — чтобы превью были сравнимы между собой.
          </span>
        </div>
      )}
    </div>
  );
}

/** `model:Idle`, `animation:Idle` — unique where names are not. */
function clipKey(entry: LoadedClip | undefined): string | null {
  return entry ? `${entry.source}:${entry.clip.name}` : null;
}
