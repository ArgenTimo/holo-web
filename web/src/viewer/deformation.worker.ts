/**
 * The deformation analysis off the page's thread (decision 0027): a 180k-vertex
 * model takes seconds per clip, and the viewer must keep playing meanwhile.
 *
 * `model` measures the meshes once; each `clip` then only skins and compares.
 */

import {
  analyzeDeformation,
  prepareDeformation,
  type PreparedDeformation,
  type SkinnedPrimitiveInput,
} from '@holo/shared';

export type WorkerRequest =
  | { type: 'model'; modelKey: string; primitives: SkinnedPrimitiveInput[] }
  | {
      type: 'clip';
      id: number;
      modelKey: string;
      clip: string;
      duration: number;
      fps: number;
      /** Joint names, and per frame one matrix per name (16 numbers each). */
      names: string[];
      matrices: Float64Array;
    };

let current: { key: string; prepared: PreparedDeformation } | null = null;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  if (message.type === 'model') {
    current = { key: message.modelKey, prepared: prepareDeformation(message.primitives) };
    return;
  }
  if (!current || current.key !== message.modelKey) {
    self.postMessage({ id: message.id, error: 'модель ещё не передана' });
    return;
  }
  try {
    const { names, matrices, fps } = message;
    const perFrame = names.length * 16;
    const track = analyzeDeformation(current.prepared, {
      clip: message.clip,
      duration: message.duration,
      fps,
      jointWorld(time) {
        const frame = Math.round(time * fps);
        const out = new Map<string, Float64Array>();
        names.forEach((name, index) => {
          out.set(name, matrices.subarray(frame * perFrame + index * 16, frame * perFrame + index * 16 + 16));
        });
        return out;
      },
    });
    self.postMessage({ id: message.id, track });
  } catch (error) {
    self.postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) });
  }
};
