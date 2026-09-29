/**
 * The deformation analysis off the page's thread (decision 0027): a 180k-vertex
 * model takes seconds per clip, and the viewer must keep playing meanwhile.
 *
 * `model` measures the meshes once; each `clip` then only skins and compares,
 * a few frames at a time, reporting its progress for the viewer's bar. A
 * newer `clip` replaces the one in progress between two batches of frames —
 * no waiting for it, and the measured model is kept.
 */

import {
  analyzeDeformationSteps,
  prepareDeformation,
  type EffectClipTrack,
  type PreparedDeformation,
  type SkinnedPrimitiveInput,
} from '@holo/shared';

export type WorkerRequest =
  | { type: 'model'; modelKey: string; primitives: SkinnedPrimitiveInput[] }
  | { type: 'cancel' }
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

export type WorkerReply =
  | { id: number; progress: number }
  | { id: number; track: EffectClipTrack }
  | { id: number; error: string };

let current: { key: string; prepared: PreparedDeformation } | null = null;
/** The request being worked on; a newer one replaces it between frames. */
let job: { id: number; steps: Generator<number, EffectClipTrack, void>; total: number; reported: number } | null = null;

/** A few frames, then back to the message queue. */
function pump(): void {
  const running = job;
  if (!running) return;
  const until = performance.now() + 40;
  try {
    while (performance.now() < until) {
      const step = running.steps.next();
      if (step.done) {
        job = null;
        self.postMessage({ id: running.id, track: step.value } satisfies WorkerReply);
        return;
      }
      const percent = Math.floor(((step.value + 1) / running.total) * 100);
      if (percent >= running.reported + 5) {
        running.reported = percent;
        self.postMessage({ id: running.id, progress: (step.value + 1) / running.total } satisfies WorkerReply);
      }
    }
  } catch (error) {
    job = null;
    self.postMessage({ id: running.id, error: error instanceof Error ? error.message : String(error) } satisfies WorkerReply);
    return;
  }
  setTimeout(pump, 0);
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  if (message.type === 'model') {
    job = null;
    current = { key: message.modelKey, prepared: prepareDeformation(message.primitives) };
    return;
  }
  if (message.type === 'cancel') {
    job = null;
    return;
  }
  if (!current || current.key !== message.modelKey) {
    self.postMessage({ id: message.id, error: 'модель ещё не передана' } satisfies WorkerReply);
    return;
  }
  const { names, matrices, fps } = message;
  const perFrame = names.length * 16;
  const idle = job === null;
  job = {
    id: message.id,
    total: Math.max(2, Math.floor(message.duration * fps + 1e-6) + 1),
    reported: -5,
    steps: analyzeDeformationSteps(current.prepared, {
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
    }),
  };
  // Already pumping for an older one: the running loop picks this one up.
  if (idle) pump();
};
