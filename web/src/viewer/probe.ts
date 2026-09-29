/**
 * An object the operator drags through the model, to see the contact glitch
 * (decision 0028) — standing in for the real table, wall or hand the phone
 * will meet in AR. Arrows move it; while one is dragged the camera stays put.
 */

import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';

import type { ViewerScene } from './scene';

export type ProbeShape = 'sphere' | 'box';

export interface ProbeOptions {
  shape: ProbeShape;
  /** Diameter of the ball, or edge of the cube, metres. */
  size: number;
  /** 0..1; at 1 the probe is solid and hides the model behind it, like a real object. */
  opacity: number;
}

export class Probe {
  private readonly mesh: THREE.Mesh;
  private readonly controls: TransformControls;
  private readonly helper: THREE.Object3D;
  private options: ProbeOptions;
  private readonly inverse = new THREE.Matrix4();
  private readonly local = new THREE.Vector3();

  constructor(private readonly viewer: ViewerScene, options: ProbeOptions) {
    this.options = options;
    this.mesh = new THREE.Mesh(
      this.geometry(options),
      new THREE.MeshStandardMaterial({ color: 0xffb84d, roughness: 0.6, metalness: 0 }),
    );
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(this.mesh.geometry, 20),
      new THREE.LineBasicMaterial({ color: 0xffb84d }),
    );
    edges.name = 'probe-edges';
    this.mesh.add(edges);
    this.mesh.name = 'probe';
    // Beside the model at hip height, to be pushed in.
    this.mesh.position.set(0.45, 0.9, 0.15);
    viewer.scene.add(this.mesh);
    this.applyOpacity(options.opacity);

    this.controls = new TransformControls(viewer.camera, viewer.renderer.domElement);
    this.controls.setSize(0.8);
    this.controls.attach(this.mesh);
    this.controls.addEventListener('dragging-changed', (event) => {
      viewer.controls.enabled = !(event as unknown as { value: boolean }).value;
    });
    this.helper = this.controls.getHelper();
    viewer.scene.add(this.helper);
  }

  private geometry(options: ProbeOptions): THREE.BufferGeometry {
    return options.shape === 'box'
      ? new THREE.BoxGeometry(options.size, options.size, options.size)
      : new THREE.SphereGeometry(options.size / 2, 24, 16);
  }

  private applyOpacity(opacity: number): void {
    const material = this.mesh.material as THREE.MeshStandardMaterial;
    material.opacity = opacity;
    // Solid: it writes depth and hides what is behind it, as a real object would.
    material.transparent = opacity < 0.999;
    material.depthWrite = opacity >= 0.999;
    material.needsUpdate = true;
  }

  setOptions(options: ProbeOptions): void {
    if (options.opacity !== this.options.opacity) this.applyOpacity(options.opacity);
    if (options.shape === this.options.shape && options.size === this.options.size) {
      this.options = options;
      return;
    }
    this.options = options;
    this.mesh.geometry.dispose();
    this.mesh.geometry = this.geometry(options);
    const edges = this.mesh.getObjectByName('probe-edges') as THREE.LineSegments;
    edges.geometry.dispose();
    edges.geometry = new THREE.EdgesGeometry(this.mesh.geometry, 20);
  }

  /** Call once per frame before `distance`: where the probe is now. */
  beginFrame(): void {
    this.mesh.updateMatrixWorld();
    this.inverse.copy(this.mesh.matrixWorld).invert();
  }

  /** Signed distance from a world point to the probe: negative inside. */
  readonly distance = (x: number, y: number, z: number): number => {
    this.local.set(x, y, z).applyMatrix4(this.inverse);
    const half = this.options.size / 2;
    if (this.options.shape === 'sphere') return this.local.length() - half;
    const qx = Math.abs(this.local.x) - half;
    const qy = Math.abs(this.local.y) - half;
    const qz = Math.abs(this.local.z) - half;
    const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
    return outside + Math.min(Math.max(qx, qy, qz), 0);
  };

  /** Where the probe is, world metres. */
  moveTo(x: number, y: number, z: number): void {
    this.mesh.position.set(x, y, z);
  }

  dispose(): void {
    this.controls.detach();
    this.controls.dispose();
    this.viewer.scene.remove(this.helper);
    this.viewer.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.viewer.controls.enabled = true;
  }
}
