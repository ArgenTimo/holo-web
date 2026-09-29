/**
 * Response envelopes for the endpoints other than `/catalog` (05 §5.1, §5.4).
 *
 * The entry types themselves live in `catalog.ts` and are reused verbatim, so
 * an entry looks the same whether it arrived inside the catalog or on its own.
 */

import type { Catalog, CatalogAnimation, CatalogModel, CatalogRig } from './catalog';
import type { EffectTrack } from './effects';
import type { ContactPointSet } from './contact';

/** `GET /api/v1/health` */
export interface HealthResponse {
  ok: true;
  catalog_version: number;
}

/** `GET /api/v1/models/{id}` — a single published entry, unwrapped. */
export type ModelResponse = CatalogModel;

/** `GET /api/v1/animations?rig_id={id}` */
export interface AnimationsResponse {
  animations: CatalogAnimation[];
}

/** `GET /api/v1/rigs` — rigs referenced by published content. */
export interface RigsResponse {
  rigs: CatalogRig[];
}

/** `GET /api/v1/catalog` */
export type CatalogResponse = Catalog;

/**
 * The closed set of error codes. The app switches on `code`, never on
 * `message` (05 §5.4). A draft or unpublished entity yields `NOT_FOUND`: the
 * API does not reveal that it exists.
 */
export type ApiErrorCode = 'NOT_FOUND' | 'BAD_REQUEST' | 'INTERNAL';

export interface ApiErrorResponse {
  error: {
    code: ApiErrorCode;
    message: string;
  };
}

/**
 * `GET /effect-tracks/{modelId}/{animationId}` (decision 0027): where the
 * effect goes while that animation plays on that model — spheres pinned to
 * bones, an intensity per frame.
 */
export type EffectTrackResponse = EffectTrack;

/**
 * `GET /contact-points/{modelId}` (decision 0028): points over the model's
 * surface, each pinned to a bone, for the live glitch where it touches a
 * real object.
 */
export type ContactPointsResponse = ContactPointSet;
