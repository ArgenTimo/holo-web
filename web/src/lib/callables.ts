/**
 * The operator's callable endpoints (07 §7.1).
 *
 * Clients cannot write `conversionJobs` — a job names the file the worker will
 * run Blender on — so queueing work goes through these.
 */

import { getFunctions, httpsCallable } from 'firebase/functions';

import { EMULATOR_PORTS, type EntityKind } from '@holo/shared';
import { connectFunctionsEmulator } from 'firebase/functions';

import { app } from './firebase';

const functions = getFunctions(app);
connectFunctionsEmulator(functions, window.location.hostname, EMULATOR_PORTS.functions);

export interface ExtractClipRequest {
  clipName: string;
  command: string;
  name?: string;
}

export interface ExtractClipsResult {
  created: { animationId: string; clipName: string; command: string }[];
}

export const extractClips = httpsCallable<
  { modelId: string; clips: ExtractClipRequest[] },
  ExtractClipsResult
>(functions, 'extractClips');

export interface RegenerateResult {
  queued: number;
  skipped: { id: string; reason: string }[];
  formats: string[];
}

export const regenerateOutputs = httpsCallable<
  { kind?: EntityKind; entityId?: string; reconvert?: boolean },
  RegenerateResult
>(functions, 'regenerateOutputs');


export interface PublishResult {
  version: number;
  contentChanged: boolean;
  catalogVersion: number;
  files: number;
}

export const publish = httpsCallable<{ kind: EntityKind; entityId: string }, PublishResult>(
  functions,
  'publish',
);

export const unpublish = httpsCallable<
  { kind: EntityKind; entityId: string },
  { catalogVersion: number }
>(functions, 'unpublish');

export interface SaveRigResult {
  rigId: string;
  boneCount: number;
  breaks: { kind: string; id: string; name: string; bones: string[] }[];
  warns: { kind: string; id: string; name: string; bones: string[] }[];
}

export const saveRig = httpsCallable<
  { rigId?: string; name: string; description?: string; boneNames: string[]; rootBone: string },
  SaveRigResult
>(functions, 'saveRig');

export const saveEntity = httpsCallable<
  {
    kind: EntityKind;
    entityId: string;
    name?: string;
    rigId?: string | null;
    minAppVersion?: string;
    capabilities?: string[];
    defaultAnimationId?: string | null;
    tags?: string[];
    command?: string;
    category?: string;
    loop?: boolean;
    targetHeightM?: number | null;
    keepFileScale?: boolean;
    autoRig?: boolean;
    favorite?: boolean;
  },
  { saved: string[] }
>(functions, 'saveEntity');

export const deleteEntity = httpsCallable<
  { kind: EntityKind; entityId: string },
  { deleted: string; linkedAnimations?: number }
>(functions, 'deleteEntity');

export interface AdoptRigResult {
  rigId: string;
  rigName: string;
  created: boolean;
  boneCount: number;
  movedAnimations: number;
}

/** «Определить риг по скелету» (04 §4.6). */
export const adoptRig = httpsCallable<{ kind: EntityKind; entityId: string }, AdoptRigResult>(
  functions,
  'adoptRig',
);

/** One archive, several records: copy the uploaded archive under each (11 §11.2). */
export const shareSource = httpsCallable<
  {
    from: { kind: EntityKind; entityId: string };
    to: { kind: EntityKind; entityId: string }[];
    extension: string;
  },
  { copied: string[] }
>(functions, 'shareSource');

/** «Подходит» / «Не подходит» for an animation on a model; `null` withdraws (decision 0026). */
export const reviewAnimation = httpsCallable<
  { modelId: string; animationId: string; verdict: 'approved' | 'rejected' | null },
  { verdict: 'approved' | 'rejected' | null; catalogVersion: number; catalogChanged: boolean }
>(functions, 'reviewAnimation');

/** An effect on or off for the app, per model (decision 0027). */
export const setModelEffect = httpsCallable<
  {
    modelId: string;
    effectId: string;
    enabled?: boolean;
    settings?: Partial<import('@holo/shared').GlitchSettings> | Partial<import('@holo/shared').RainSettings>;
  },
  { enabledEffects: string[]; catalogVersion: number; catalogChanged: boolean }
>(functions, 'setModelEffect');
