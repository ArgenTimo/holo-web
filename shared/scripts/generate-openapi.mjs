#!/usr/bin/env node
/**
 * Generates web/public/api-docs/openapi.json — the OpenAPI description of the
 * public REST API (05), read by the Swagger UI page beside it.
 *
 * The response bodies come from the TypeScript types in `src/api.ts` and
 * `src/catalog.ts`, through the same generator as catalog.schema.json, so the
 * description cannot drift from what the API returns. Only the paths — six
 * routes whose shape is fixed by 05 §5.1 — are written here. `--check` fails
 * instead of writing, which is what the freshness test uses.
 *
 * `servers` is the relative `/api/v1`: the page is served by the same Hosting
 * as the API, so "Try it out" works on the LAN address, a tunnel, or anything
 * else PUBLIC_BASE_URL happens to be.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGenerator } from 'ts-json-schema-generator';

const here = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(here, '..');
export const OPENAPI_PATH = resolve(PACKAGE_ROOT, '../web/public/api-docs/openapi.json');

/** Every type a path below refers to, from `src/api.ts`. */
const RESPONSE_TYPES = [
  'HealthResponse',
  'CatalogResponse',
  'ModelResponse',
  'AnimationsResponse',
  'RigsResponse',
  'EffectTrackResponse',
  'ContactPointsResponse',
  'ApiErrorResponse',
];

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema, description) => ({
  description,
  content: { 'application/json': { schema } },
});

const ERRORS = {
  400: json(ref('ApiErrorResponse'), '`BAD_REQUEST` — e.g. an unknown `format`.'),
  500: json(ref('ApiErrorResponse'), '`INTERNAL`.'),
};
const NOT_FOUND = json(
  ref('ApiErrorResponse'),
  '`NOT_FOUND` — does not exist, or is not published. The API does not say which.',
);

const FORMAT = {
  name: 'format',
  in: 'query',
  required: false,
  description:
    'Only this format: every `files` list is narrowed to it, and entries without it are left out. ' +
    '`obj` exists for models only (OBJ has no skeleton or animation), so `?format=obj` returns no animations. ' +
    'Anything else is `BAD_REQUEST`.',
  schema: ref('RuntimeFormat'),
};

function paths() {
  return {
    '/health': {
      get: {
        summary: 'Is the service up',
        operationId: 'health',
        responses: { 200: json(ref('HealthResponse'), 'Up, with the current catalog version.') },
      },
    },
    '/catalog': {
      get: {
        summary: 'Everything published: rigs, models, animations',
        description:
          'Send the last `ETag` back as `If-None-Match`; `304` means nothing changed. ' +
          'Every `url` in the response is absolute and points at `/files/...`.',
        operationId: 'getCatalog',
        parameters: [
          FORMAT,
          {
            name: 'If-None-Match',
            in: 'header',
            required: false,
            description: 'The `ETag` of a catalog you already have, e.g. `"c17"`.',
            schema: { type: 'string' },
          },
        ],
        responses: {
          200: {
            ...json(ref('CatalogResponse'), 'The catalog.'),
            headers: {
              ETag: {
                description: '`"c{catalog_version}"`, or `"c{catalog_version}.{format}"` with `?format=`.',
                schema: { type: 'string' },
              },
            },
          },
          304: { description: 'Unchanged since the `If-None-Match` given. Empty body.' },
          ...ERRORS,
        },
      },
    },
    '/models/{id}': {
      get: {
        summary: 'One published model — the same object as in the catalog',
        operationId: 'getModel',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'mdl_01J8...' },
          FORMAT,
        ],
        responses: { 200: json(ref('ModelResponse'), 'The model.'), 404: NOT_FOUND, ...ERRORS },
      },
    },
    '/animations': {
      get: {
        summary: 'Published animations: all, for one rig, or approved for one model',
        description:
          'An animation plays on a model only when their `rig_id` match. With `model_id`, only the ' +
          'animations an operator watched on that model and approved, in the order approved — the same ' +
          'list as the model\'s `approved_animations`.',
        operationId: 'listAnimations',
        parameters: [
          { name: 'rig_id', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'model_id', in: 'query', required: false, schema: { type: 'string' } },
          FORMAT,
        ],
        responses: { 200: json(ref('AnimationsResponse'), 'The animations.'), 404: NOT_FOUND, ...ERRORS },
      },
    },
    '/rigs': {
      get: {
        summary: 'Rigs used by published content',
        operationId: 'listRigs',
        parameters: [FORMAT],
        responses: { 200: json(ref('RigsResponse'), 'The rigs.'), ...ERRORS },
      },
    },
    '/effect-tracks/{modelId}/{animationId}': {
      get: {
        summary: 'Where an effect goes for one animation on one model',
        description:
          'Linked from a model\'s `effects[].tracks[].url` — only a track listed there is served. ' +
          'Each clip of the animation has `volumes`: spheres pinned to bones (`world = boneWorld × center`), ' +
          'with an intensity 0..1 per frame at `fps`. Draw the effect inside them; outside, the model as is. ' +
          'Cache by `content_hash` from the catalog, or revalidate with `If-None-Match`.',
        operationId: 'getEffectTrack',
        parameters: [
          { name: 'modelId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'animationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: json(ref('EffectTrackResponse'), 'The track.'),
          304: { description: 'Unchanged since the `If-None-Match` given. Empty body.' },
          404: NOT_FOUND,
          ...ERRORS,
        },
      },
    },
    '/contact-points/{modelId}': {
      get: {
        summary: "The model's contact points, for the live contact glitch",
        description:
          'Linked from a model\'s `effects[].contact_points.url`. ~1500 points over the surface, 7 numbers each: ' +
          'bone index into `bones`, position and normal in that bone\'s space at bind (`world = boneWorld × point`; ' +
          'bone `""` is the model itself). Each frame, the points inside or within `contact_margin_m` of a real object ' +
          'become glitch spheres — see MOBILE-INTEGRATION §9.',
        operationId: 'getContactPoints',
        parameters: [{ name: 'modelId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: json(ref('ContactPointsResponse'), 'The points.'),
          304: { description: 'Unchanged since the `If-None-Match` given. Empty body.' },
          404: NOT_FOUND,
          ...ERRORS,
        },
      },
    },
    '/effects/{effectId}/reference': {
      get: {
        summary: "Worked examples of an effect's arithmetic",
        description:
          'Inputs and the outputs the service computes for them — for checking an app\'s implementation of the ' +
          'glitch (visible strength, the per-frame timeline, contact spheres) to 4 decimals.',
        operationId: 'getEffectReference',
        parameters: [{ name: 'effectId', in: 'path', required: true, schema: { type: 'string', example: 'holo_glitch' } }],
        responses: {
          200: json({ type: 'object', additionalProperties: true }, 'The examples.'),
          404: NOT_FOUND,
          ...ERRORS,
        },
      },
    },
    '/files/{kind}/{id}/v{version}/{filename}': {
      get: {
        summary: 'A published file',
        description:
          'Take these URLs from the catalog rather than building them. Published bytes never change: ' +
          'the `ETag` is the file\'s `content_hash`, and it may be cached forever.',
        operationId: 'getFile',
        parameters: [
          { name: 'kind', in: 'path', required: true, schema: { type: 'string', enum: ['models', 'animations'] } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'version', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
          {
            name: 'filename',
            in: 'path',
            required: true,
            schema: { type: 'string' },
            examples: {
              glb: { value: 'model.glb' },
              usdz: { value: 'model.usdz' },
              fbx: { value: 'model.fbx' },
              obj: { value: 'model.obj.zip' },
              animation: { value: 'animation.fbx' },
            },
          },
        ],
        responses: {
          200: {
            description: 'The bytes.',
            headers: {
              ETag: { description: 'The `content_hash`.', schema: { type: 'string' } },
              'Cache-Control': { schema: { type: 'string', example: 'public, max-age=31536000, immutable' } },
            },
            content: {
              'model/gltf-binary': { schema: { type: 'string', format: 'binary' } },
              'model/vnd.usdz+zip': { schema: { type: 'string', format: 'binary' } },
              'application/octet-stream': {
                description: '`.fbx` — binary FBX, textures embedded, one take per clip.',
                schema: { type: 'string', format: 'binary' },
              },
              'application/zip': {
                description: '`model.obj.zip` — `model.obj`, `model.mtl` and the textures, side by side.',
                schema: { type: 'string', format: 'binary' },
              },
              'image/png': { schema: { type: 'string', format: 'binary' } },
            },
          },
          304: { description: 'Unchanged since the `If-None-Match` given.' },
          404: NOT_FOUND,
          ...ERRORS,
        },
      },
    },
  };
}

/** @returns the document, serialised exactly as it is committed. */
export function generateOpenApi() {
  const generator = createGenerator({
    path: resolve(PACKAGE_ROOT, 'src/api.ts'),
    tsconfig: resolve(PACKAGE_ROOT, 'tsconfig.json'),
    expose: 'export',
    topRef: true,
    jsDoc: 'extended',
    skipTypeCheck: false,
    // Open, as in catalog.schema.json: fields may be added, and a client must
    // ignore the ones it does not know.
    additionalProperties: true,
  });

  const definitions = {};
  for (const type of RESPONSE_TYPES) {
    Object.assign(definitions, generator.createSchema(type).definitions);
  }
  const sorted = Object.fromEntries(Object.entries(definitions).sort(([a], [b]) => a.localeCompare(b)));
  const schemas = JSON.parse(
    JSON.stringify(sorted).replaceAll('#/definitions/', '#/components/schemas/'),
  );

  const document = {
    openapi: '3.1.0',
    info: {
      title: 'holo-web catalog API',
      version: '1',
      description:
        'Read-only. Serves published 3D character models, their rigs, their animations and the effects ' +
        'drawn over them. All requests are GET, no authentication; responses are JSON except `/files`.\n\n' +
        '**Start with the guide: [guide.html](./guide.html)** — quick start, data model, sync, effects; ' +
        'shaders and AR recipes: [mobile.html](./mobile.html).\n\n' +
        'Generated from shared/src/api.ts — do not edit by hand. Contract: docs/05-api.md.',
    },
    servers: [{ url: '/api/v1', description: 'This server' }],
    paths: paths(),
    components: { schemas },
  };

  return JSON.stringify(document, null, 2) + '\n';
}

export function readCommittedOpenApi() {
  return existsSync(OPENAPI_PATH) ? readFileSync(OPENAPI_PATH, 'utf8') : null;
}

function main() {
  const generated = generateOpenApi();
  if (generated === readCommittedOpenApi()) {
    console.log(`unchanged: ${OPENAPI_PATH}`);
    return;
  }
  if (process.argv.includes('--check')) {
    console.error('openapi.json is out of date. Run `npm run schema` and commit the result.');
    process.exit(1);
  }
  mkdirSync(dirname(OPENAPI_PATH), { recursive: true });
  writeFileSync(OPENAPI_PATH, generated);
  console.log(`updated: ${OPENAPI_PATH}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
