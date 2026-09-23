/**
 * The three.js scene the operator judges a model in (06 §6.2).
 *
 * Neutral light, a ground grid with a 10 cm step and a 1.7 m reference
 * silhouette, so "is this model the right size" is answerable by looking. A
 * unit error — centimetres exported as metres — is obvious against the
 * silhouette and invisible without it.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export const REFERENCE_HEIGHT_M = 1.7;
export const GRID_STEP_M = 0.1;
const GRID_EXTENT_M = 4;

export interface ViewerScene {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  /** Everything loaded from a GLB hangs here, so it can be replaced wholesale. */
  content: THREE.Group;
  reference: THREE.Object3D;
  resize(width: number, height: number): void;
  dispose(): void;
}

/** A 1.7 m person-shaped outline: a scale cue, not a character. */
function buildReferenceSilhouette(): THREE.Object3D {
  const group = new THREE.Group();
  group.name = 'reference-1.7m';

  const material = new THREE.LineBasicMaterial({ color: 0x5b9dff, transparent: true, opacity: 0.5 });

  const bodyHeight = REFERENCE_HEIGHT_M * 0.82;
  const headRadius = REFERENCE_HEIGHT_M * 0.07;

  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.17, bodyHeight - 0.34, 4, 12),
    new THREE.MeshBasicMaterial({ color: 0x5b9dff, wireframe: true, transparent: true, opacity: 0.18 }),
  );
  body.position.y = bodyHeight / 2;
  group.add(body);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(headRadius, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0x5b9dff, wireframe: true, transparent: true, opacity: 0.18 }),
  );
  head.position.y = bodyHeight + headRadius;
  group.add(head);

  // A line at exactly 1.7 m: the number the operator is checking against.
  const marker = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-0.35, REFERENCE_HEIGHT_M, 0),
    new THREE.Vector3(0.35, REFERENCE_HEIGHT_M, 0),
  ]);
  group.add(new THREE.Line(marker, material));

  group.position.x = 0.75;
  return group;
}

export function createViewerScene(canvas: HTMLCanvasElement): ViewerScene {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    // Needed for a transparent thumbnail (04 §4.8), and harmless otherwise.
    alpha: true,
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x14161a);

  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  camera.position.set(2.2, 1.5, 2.8);

  // Neutral environment light: the model is being judged, not lit.
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 2.2));
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(3, 5, 4);
  scene.add(key);

  const grid = new THREE.GridHelper(
    GRID_EXTENT_M * 2,
    (GRID_EXTENT_M * 2) / GRID_STEP_M,
    0x3a4250,
    0x262c35,
  );
  scene.add(grid);

  const reference = buildReferenceSilhouette();
  scene.add(reference);

  const content = new THREE.Group();
  content.name = 'content';
  scene.add(content);

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.85, 0);
  controls.enableDamping = true;
  controls.update();

  return {
    scene,
    camera,
    renderer,
    controls,
    content,
    reference,
    resize(width, height) {
      renderer.setSize(width, height, false);
      camera.aspect = height === 0 ? 1 : width / height;
      camera.updateProjectionMatrix();
    },
    dispose() {
      controls.dispose();
      renderer.dispose();
    },
  };
}

/** Frees the GPU resources of everything under a subtree before dropping it. */
export function disposeSubtree(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = mesh.material;
    if (Array.isArray(material)) material.forEach((m) => m.dispose());
    else if (material) material.dispose();
  });
  root.clear();
}
