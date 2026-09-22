import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { describeBinding, reportClipBinding } from './clip-binding';
import { REFERENCE_HEIGHT_M, createViewerScene, disposeSubtree, type ViewerScene } from './scene';

export interface ViewerProps {
  /** The canonical GLB to render. Never an output, never the source (11 §11.8). */
  modelUrl: string | null;
  /** An animation GLB whose clips are applied to the model, if any. */
  animationUrl?: string | null;
  onThumbnail?(blob: Blob): void | Promise<void>;
  /** Shown instead of the canvas when there is nothing to render yet. */
  placeholder?: string;
}

interface LoadedClip {
  clip: THREE.AnimationClip;
  /** Where it came from: the model's own GLB, or the animation's. */
  source: 'model' | 'animation';
}

const THUMBNAIL_PX = 1024;

export function Viewer({ modelUrl, animationUrl, onThumbnail, placeholder }: ViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<ViewerScene | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const actionRef = useRef<THREE.AnimationAction | null>(null);
  const rootRef = useRef<THREE.Object3D | null>(null);

  const [clips, setClips] = useState<LoadedClip[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showReference, setShowReference] = useState(true);
  const [loading, setLoading] = useState(false);

  // --- scene lifetime -----------------------------------------------------
  useEffect(() => {
    if (!canvasRef.current) return;
    const viewer = createViewerScene(canvasRef.current);
    sceneRef.current = viewer;

    const parent = canvasRef.current.parentElement;
    const resize = () => {
      if (!parent) return;
      viewer.resize(parent.clientWidth, parent.clientHeight);
    };
    resize();
    const observer = new ResizeObserver(resize);
    if (parent) observer.observe(parent);

    const clock = new THREE.Clock();
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const delta = clock.getDelta();
      mixerRef.current?.update(delta);
      if (actionRef.current) setTime(actionRef.current.time);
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
    };
  }, []);

  useEffect(() => {
    if (sceneRef.current) sceneRef.current.reference.visible = showReference;
  }, [showReference]);

  // --- loading ------------------------------------------------------------
  useEffect(() => {
    const viewer = sceneRef.current;
    if (!viewer || !modelUrl) return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    const loader = new GLTFLoader();
    loader
      .loadAsync(modelUrl)
      .then(async (gltf) => {
        if (cancelled) return;

        disposeSubtree(viewer.content);
        mixerRef.current = null;
        actionRef.current = null;

        viewer.content.add(gltf.scene);
        rootRef.current = gltf.scene;

        const loaded: LoadedClip[] = gltf.animations.map((clip) => ({ clip, source: 'model' }));

        if (animationUrl) {
          const animationGltf = await loader.loadAsync(animationUrl);
          if (cancelled) return;
          for (const clip of animationGltf.animations) {
            loaded.push({ clip, source: 'animation' });
          }
        }

        mixerRef.current = new THREE.AnimationMixer(gltf.scene);
        setClips(loaded);
        setSelected(loaded[0]?.clip.name ?? null);
        setLoading(false);
      })
      .catch((caught) => {
        if (cancelled) return;
        setLoading(false);
        setError(
          `Не удалось открыть GLB: ${caught instanceof Error ? caught.message : String(caught)}`,
        );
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

    const entry = clips.find((c) => c.clip.name === selected);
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
  }, [clips, selected, loop]);

  useEffect(() => {
    if (actionRef.current) actionRef.current.paused = !playing;
  }, [playing]);

  useEffect(() => {
    if (actionRef.current) actionRef.current.timeScale = speed;
  }, [speed]);

  const scrub = useCallback((next: number) => {
    if (!actionRef.current) return;
    actionRef.current.time = next;
    mixerRef.current?.update(0);
    setTime(next);
  }, []);

  // --- thumbnail (04 §4.8) ------------------------------------------------
  const capture = useCallback(async () => {
    const viewer = sceneRef.current;
    if (!viewer || !onThumbnail) return;

    const previousBackground = viewer.scene.background;
    const referenceWasVisible = viewer.reference.visible;
    const size = new THREE.Vector2();
    viewer.renderer.getSize(size);

    try {
      // Fixed framing and a transparent background, so thumbnails are
      // comparable between models rather than however the operator left the
      // camera.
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
    }
  }, [onThumbnail]);

  const clipOptions = useMemo(
    () =>
      clips.map((c) => ({
        name: c.clip.name,
        label: `${c.clip.name}${c.source === 'animation' ? ' (анимация)' : ''} · ${c.clip.duration.toFixed(2)} с`,
      })),
    [clips],
  );

  return (
    <div className="viewer">
      <div className="viewer-canvas">
        <canvas ref={canvasRef} />
        {!modelUrl && <div className="viewer-placeholder">{placeholder ?? 'Нет файла для просмотра'}</div>}
        {loading && <div className="viewer-placeholder">Загрузка модели…</div>}
      </div>

      {error && <p className="error">{error}</p>}

      {warning && (
        <p className="warning" role="alert">
          {warning}
        </p>
      )}

      <div className="row wrap viewer-controls">
        <label className="choice">
          <input
            type="checkbox"
            checked={showReference}
            onChange={(e) => setShowReference(e.target.checked)}
          />
          Рост {REFERENCE_HEIGHT_M} м
        </label>

        {clipOptions.length > 0 && (
          <>
            <select value={selected ?? ''} onChange={(e) => setSelected(e.target.value)}>
              {clipOptions.map((option) => (
                <option key={option.name} value={option.name}>
                  {option.label}
                </option>
              ))}
            </select>

            <button type="button" className="secondary" onClick={() => setPlaying(!playing)}>
              {playing ? 'Пауза' : 'Играть'}
            </button>

            <label className="choice">
              <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} />
              Зациклить
            </label>

            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
              {[0.25, 0.5, 1, 1.5, 2].map((value) => (
                <option key={value} value={value}>
                  {value}×
                </option>
              ))}
            </select>
          </>
        )}

        {onThumbnail && (
          <button type="button" className="secondary" onClick={() => void capture()} disabled={!modelUrl}>
            Снять превью
          </button>
        )}
      </div>

      {duration > 0 && (
        <div className="row">
          <input
            type="range"
            min={0}
            max={duration}
            step={Math.max(duration / 200, 0.001)}
            value={Math.min(time, duration)}
            onChange={(e) => scrub(Number(e.target.value))}
            aria-label="Позиция в клипе"
          />
          <span className="muted small">
            {time.toFixed(2)} / {duration.toFixed(2)} с
          </span>
        </div>
      )}
    </div>
  );
}
