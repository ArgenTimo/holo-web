/**
 * Cloud Functions entry point (02 §2.1).
 *
 * Exports `api`, the HTTP function that Hosting rewrites `/api/**` to.
 */

import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';

import { createApi } from './api/app';
import { createFileHandler } from './api/files';
import { asyncHandler } from './api/errors';
import { catalogEtag, loadCatalog, loadContactPoints, loadEffectTrack } from './lib/catalog-source';
import { getConfig } from './lib/config';
import { extractClips, regenerateOutputs, shareSource } from './callable/conversion';
import { publish, unpublish } from './callable/publish';
import { deleteEntity, saveEntity } from './callable/entities';
import { adoptRig, saveRig } from './callable/rigs';
import { reviewAnimation } from './callable/reviews';
import { setModelEffect } from './callable/effects';
import {
  deleteEffectPreset,
  listEffectPresets,
  saveEffectPreset,
  setEffectPresetsUi,
} from './callable/effect-presets';
import { FirestoreCatalogVersion } from './lib/catalog-version';
import { onDraftObjectFinalized } from './triggers/on-draft-object-finalized';

initializeApp();

const db = getFirestore();

/** Hashes an upload, records it on the draft, and queues its conversion. */
export const onDraftUpload = onDraftObjectFinalized;

// Clients never write conversionJobs directly (07 §7.1): a job names the file
// the worker will run Blender on.
export { extractClips, regenerateOutputs, shareSource };

// 07 §7.1 — publish and unpublish require authentication.
export { publish, unpublish };

// A rig edit is checked against every entity that references it (04 §4.6).
export { adoptRig, saveRig };
export { reviewAnimation };

// Decision 0027: an effect on or off for the app, with the catalog version.
export { setModelEffect };

// Decision 0034: effect presets from the effects studio; the ones in the AR UI
// are in the catalog, with the catalog version.
export { deleteEffectPreset, listEffectPresets, saveEffectPreset, setEffectPresetsUi };

// Capabilities are a closed registry checked on write (03 §3.6), and deletion
// is allowed only for something never published (03 §3.3).
export { deleteEntity, saveEntity };

export const api = onRequest(
  {
    // The phone is on the LAN, not the internet; this is a read-only surface.
    // Rate limiting and App Check are items 3 and 4 of 07 §7.2.
    invoker: 'public',
    // Files are streamed through this function in pre-MVP (02 §2.4 rule 3), so
    // a request can be as long as a 50 MB download over Wi-Fi.
    timeoutSeconds: 120,
    memory: '512MiB',
  },
  createApi({
    catalogVersion: new FirestoreCatalogVersion(db),
    loadCatalog: (version, format) =>
      loadCatalog(db, getConfig().fileUrls, version, format ? { format } : {}),
    catalogEtag,
    loadEffectTrack: (modelId, animationId) => loadEffectTrack(db, modelId, animationId),
    loadContactPoints: (modelId) => loadContactPoints(db, modelId),
    serveFile: asyncHandler(createFileHandler({ db })),
  }),
);
