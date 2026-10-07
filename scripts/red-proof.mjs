#!/usr/bin/env node
/**
 * Proves that every guarantee the suite claims can actually fail.
 *
 * The project rule is that a check is accepted only once it has been red on
 * deliberately broken data; a test that has never failed is unverified. Doing
 * that by hand is not repeatable, so each guarantee is paired here with a
 * mutation that breaks it, and this script asserts that the named tests — and
 * only tests — go red when the mutation is applied.
 *
 *   node scripts/red-proof.mjs            run every mutation
 *   node scripts/red-proof.mjs <id> ...   run only the named ones
 *   node scripts/red-proof.mjs --list     list them
 *   node scripts/red-proof.mjs --restore  undo a mutation an interrupted run left
 *   node scripts/red-proof.mjs --check    exit non-zero while a mutation is applied
 *
 * A mutation that leaves the suite green is itself a failure: it means the
 * guarantee is not covered.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const BUILDER = 'functions/src/lib/catalog-builder.ts';
const URL_STRATEGY = 'functions/src/lib/file-url-strategy.ts';
const CONTRACT_TYPES = 'shared/src/catalog.ts';
const API_APP = 'functions/src/api/app.ts';
const API_ERRORS = 'functions/src/api/errors.ts';
const CONFIG = 'functions/src/lib/config.ts';
const CAPABILITIES = 'shared/src/capabilities.ts';
const OUTPUT_FORMATS = 'shared/src/output-formats.ts';
const SHARED_VALIDATION = 'shared/src/validation.ts';
const FIRESTORE_RULES = 'firestore.rules';
const INTAKE = 'functions/src/lib/upload-intake.ts';
const WORKSPACE = 'workers/converter/src/workspace.ts';
const QUEUE = 'workers/converter/src/queue.ts';
const BLENDER = 'workers/converter/src/blender.ts';
const NORMALIZE_PY = 'workers/converter/blender/normalize.py';
const USDZ_PY = 'workers/converter/blender/export_usdz.py';
const CLIP_BINDING = 'web/src/viewer/clip-binding.ts';
const PUBLISH_PLAN = 'shared/src/publish-plan.ts';
const PUBLISH_DIFF = 'shared/src/publish-diff.ts';
const WEB_ERRORS = 'web/src/lib/errors.ts';
const API_FILES = 'functions/src/api/files.ts';
const CATALOG_SOURCE = 'functions/src/lib/catalog-source.ts';
const INTAKE_STORE = 'functions/src/lib/intake-store.ts';
const DRAFT_PATHS = 'functions/src/lib/draft-paths.ts';
const VALIDATION = 'shared/src/validation-rules.ts';
const GLTF_METADATA = 'workers/converter/src/gltf-metadata.ts';
const SHARED_DOMAIN = 'shared/src/domain.ts';
const COMMON_PY = 'workers/converter/blender/_common.py';
const FIREBASE_JSON = 'firebase.json';
const SNAPSHOT = 'scripts/emulator-snapshot.mjs';
const CONVERTER_CONFIG = 'workers/converter/src/config.ts';
const HUMAN_STATUS = 'web/src/lib/human-status.ts';
const UPLOAD_CHECKS = 'web/src/lib/upload-checks.ts';
const STATUS_LABELS = 'web/src/lib/status-labels.ts';
const EFFECT_PRESETS = 'shared/src/effect-presets.ts';
const PRESET_STORE = 'functions/src/lib/effect-presets-store.ts';

/**
 * @typedef {object} Mutation
 * @property {string} id
 * @property {string} guarantee   what is supposed to be impossible
 * @property {string} workspace   npm workspace whose suite is run
 * @property {string} file
 * @property {string} find        exact source text to replace (must be unique)
 * @property {string} replace
 * @property {string[]} expectFail substrings of the test names that must fail
 * @property {'emulator'} [requires] skipped, loudly, when the emulators are down
 * @property {string} [filter] vitest file filter, so a mutation runs only the
 *                             suites it can break
 * @property {Record<string, string>} [env] extra environment for the suite —
 *                             the format matrix runs only with HOLO_MATRIX=1
 */

/** The rules tests skip without a Firestore emulator, so their mutations would
 *  wrongly look like uncovered guarantees. */
async function emulatorRunning() {
  try {
    const response = await fetch('http://127.0.0.1:8080/', {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok || response.status < 500;
  } catch {
    return false;
  }
}

/** @type {Mutation[]} */
const MUTATIONS = [
  {
    id: 'serves-drafts',
    guarantee: 'only published entities reach the phone (05 intro)',
    workspace: '@holo/functions',
    file: BUILDER,
    find: "  return doc.status === 'published';",
    replace: "  return doc.status !== 'nonexistent-status';",
    expectFail: ['serves only published entities', 'serves only published animations'],
  },
  {
    id: 'unreferenced-rigs',
    guarantee: 'only rigs referenced by published content are listed',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '  const rigs = input.rigs.filter((rig) => referenced.has(rig.id)).map(buildRig);',
    replace: '  const rigs = input.rigs.map(buildRig);',
    expectFail: ['includes only rigs that published content references'],
  },
  {
    id: 'drops-unlocked-by',
    guarantee: 'unlocked_by is always emitted (01 §1.5)',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '    unlocked_by: [],',
    replace: '',
    expectFail: [
      'always emits unlocked_by',
      'maps a model to snake_case',
      'accepts a fully populated catalog',
    ],
  },
  {
    id: 'serves-draft-fields',
    guarantee: 'editing a draft does not change what the phone is served (03 §3.3)',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '    name: snapshot.name,\n    rig_id: snapshot.rigId,',
    replace: '    name: doc.name,\n    rig_id: doc.rigId as string,',
    expectFail: ['serves the published name and rig while the draft is being edited'],
  },
  {
    id: 'raw-storage-urls',
    guarantee: 'every URL comes from the FileUrlStrategy (00 rule 3)',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '      url: fileUrls.urlForPublishedFile(ref.path),\n      content_hash: ref.contentHash,\n      size_bytes: ref.sizeBytes,\n    });',
    replace: '      url: `http://localhost:9199/v0/b/demo-holo-web.appspot.com/o/${ref.path}`,\n      content_hash: ref.contentHash,\n      size_bytes: ref.sizeBytes,\n    });',
    expectFail: ['never emits a localhost or Storage URL', 'maps a model to snake_case'],
  },
  {
    id: 'thumbnail-optional',
    guarantee: 'a published model without a thumbnail is dropped (03 §3.5)',
    workspace: '@holo/functions',
    file: BUILDER,
    find: "  if (!files.thumbnail) return { error: 'published model has no thumbnail' };",
    replace: '',
    expectFail: ['drops a published model that has no thumbnail'],
  },
  {
    id: 'silent-skip',
    guarantee: 'a dropped entry is reported, never dropped silently',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '  return {\n    catalog: {',
    replace: '  skipped.length = 0;\n  return {\n    catalog: {',
    expectFail: [
      'drops a published model missing',
      'drops a published animation that has no output files',
      'keeps serving the healthy entries alongside a broken one',
    ],
  },
  {
    id: 'unstable-order',
    guarantee: 'two builds of the same data are byte-identical',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '  models.sort(byId);\n  animations.sort(byId);\n  rigs.sort(byId);',
    replace: '  rigs.sort(byId);',
    expectFail: ['orders entries by id regardless of input order'],
  },
  {
    id: 'millisecond-timestamps',
    guarantee: 'timestamps match the documented second precision (05 §5.2)',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '  return `${date.toISOString().slice(0, 19)}Z`;',
    replace: '  return date.toISOString();',
    expectFail: ['drops milliseconds and keeps the Z suffix', 'maps a model to snake_case'],
  },
  {
    id: 'localhost-base-url-accepted',
    guarantee: 'a base URL the phone cannot resolve is refused at startup (00 rule 3)',
    workspace: '@holo/functions',
    file: URL_STRATEGY,
    find: "  if (UNREACHABLE_HOSTS.has(parsed.hostname)) {\n    throw new InvalidPublicBaseUrlError(baseUrl, 'the phone cannot resolve this host');\n  }",
    replace: '',
    expectFail: ['refuses the unreachable base URL'],
  },
  {
    id: 'draft-path-gets-a-url',
    guarantee: 'a draft file can never be given a catalog URL',
    workspace: '@holo/functions',
    file: URL_STRATEGY,
    find: '    if (!location) throw new InvalidPublishedPathError(path);',
    replace: '    if (!location) return `${this.base}/api/v1/files/${path}`;',
    expectFail: ['refuses to build a URL for a draft path'],
  },
  {
    id: 'html-error-pages',
    guarantee: 'an error is the JSON envelope, never HTML (05 §5.4)',
    workspace: '@holo/functions',
    file: API_APP,
    find: '  app.use(notFoundHandler);',
    replace: '',
    expectFail: [
      'returns the JSON envelope for an unknown path',
      'returns the JSON envelope for a path outside the API',
      'uses only the closed set of error codes',
    ],
  },
  {
    id: 'leaks-internal-detail',
    guarantee: 'an internal failure does not leak its reason to the phone',
    workspace: '@holo/functions',
    file: API_ERRORS,
    find: "  sendError(res, new ApiError('INTERNAL', 'Internal error'));",
    replace: "  sendError(res, new ApiError('INTERNAL', String(error)));",
    expectFail: ['turns an unexpected failure into INTERNAL'],
  },
  {
    id: 'health-is-cached',
    guarantee: 'everything but the catalog and files is no-cache (05 §5.3)',
    workspace: '@holo/functions',
    file: API_APP,
    // The same line appears on three routes now, so the match has to carry
    // the one this mutation is about.
    find: "      const body: HealthResponse = {\n        ok: true,\n        catalog_version: await deps.catalogVersion.currentVersion(),\n      };\n      res.set('Cache-Control', NO_CACHE).json(body);",
    replace: "      const body: HealthResponse = {\n        ok: true,\n        catalog_version: await deps.catalogVersion.currentVersion(),\n      };\n      res.json(body);",
    expectFail: ['is JSON and not cached'],
  },
  {
    id: 'config-defaults-to-localhost',
    guarantee: 'the service will not start without a reachable PUBLIC_BASE_URL',
    workspace: '@holo/functions',
    file: CONFIG,
    find: "  if (!publicBaseUrl) throw new MissingConfigError('PUBLIC_BASE_URL');",
    replace: "  if (!publicBaseUrl) return { publicBaseUrl: 'http://localhost:5000', fileUrls: new ProxyFileUrlStrategy('http://192.168.1.20:5000') };",
    expectFail: ['refuses to start without it'],
  },
  {
    id: 'source-in-files',
    guarantee: 'the source file is never served, whatever its format (11 §11.3)',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '    const ref: FileRef | undefined = files.outputs[format];',
    replace: '    const ref: FileRef | undefined = files.outputs[format] ?? files.source;',
    expectFail: ['never exposes the source file'],
  },
  {
    id: 'format-filter-keeps-everything',
    guarantee: '?format= excludes entries without that format (05 §5.2)',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '  return files.length === 0 ? null : { ...entry, files };',
    replace: '  return { ...entry, files };',
    expectFail: ['keeps only entries that have a USDZ', 'recomputes rigs over what is left'],
  },
  {
    id: 'format-filter-does-not-narrow',
    guarantee: '?format= leaves only that format in files',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '  const files = entry.files.filter((file) => file.format === format);',
    replace: '  const files = entry.files;',
    expectFail: ['leaves only the USDZ in files'],
  },
  {
    id: 'unknown-capability-accepted',
    guarantee: 'an unknown capability is rejected on write (03 §3.6)',
    workspace: '@holo/shared',
    file: CAPABILITIES,
    find: '  if (unknown.length > 0) throw new UnknownCapabilityError(unknown);',
    replace: '',
    expectFail: ['rejects an unknown id', 'names every unknown id at once'],
  },
  {
    id: 'bad-output-format-accepted',
    guarantee: 'a typo in OUTPUT_FORMATS fails instead of silently changing what publish requires',
    workspace: '@holo/shared',
    file: OUTPUT_FORMATS,
    find: '  const unknown = parts.filter((part) => !isRuntimeFormat(part));',
    replace: '  const unknown = [];',
    expectFail: ['refuses gltf', 'refuses fbx', 'names the offending value'],
  },
  {
    id: 'missing-output-not-reported',
    guarantee: 'a record missing a required output format is detected (04 §4.5)',
    workspace: '@holo/shared',
    file: OUTPUT_FORMATS,
    find: '  return required.filter((format) => present[format] === undefined);',
    replace: '  return [];',
    expectFail: [
      'reports the format a record predating a widened set is missing',
      'reports everything for a record with no outputs at all',
    ],
  },
  {
    id: 'invalid-command-from-clip',
    guarantee: 'a clip name never becomes a command the pattern rejects (11 §11.7)',
    workspace: '@holo/shared',
    file: SHARED_VALIDATION,
    find: '  return COMMAND_PATTERN.test(candidate) ? candidate : null;',
    replace: '  return candidate;',
    expectFail: ['gives up on', 'gives up rather than emitting a one-character command'],
  },
  {
    id: 'rules-allow-anonymous',
    guarantee: 'Firestore is closed to an unauthenticated client (07 §7.1)',
    workspace: '@holo/functions',
    requires: 'emulator',
    file: FIRESTORE_RULES,
    find: '    function signedIn() {\n      return request.auth != null;\n    }',
    replace: '    function signedIn() {\n      return true;\n    }',
    expectFail: ['cannot write to', 'cannot read', 'cannot read the catalog counter'],
  },
  {
    id: 'rules-hide-conversion-jobs',
    guarantee: 'the console can read conversion jobs, to show their state (06 §6.4)',
    workspace: '@holo/functions',
    requires: 'emulator',
    file: FIRESTORE_RULES,
    find: '    match /conversionJobs/{jobId} {\n      allow read: if signedIn();',
    replace: '    match /conversionJobs/{jobId} {\n      allow read: if false;',
    expectFail: ['can read conversion jobs'],
  },
  {
    id: 'rules-client-bumps-catalog',
    guarantee: 'only the publish transaction may change the catalog counter (03 §3.1)',
    workspace: '@holo/functions',
    requires: 'emulator',
    file: FIRESTORE_RULES,
    find: '    match /meta/{docId} {\n      allow read: if signedIn();\n      allow write: if false;\n    }',
    replace: '    match /meta/{docId} {\n      allow read: if signedIn();\n      allow write: if signedIn();\n    }',
    expectFail: ['cannot write the catalog counter'],
  },
  {
    id: 'rules-client-writes-audit',
    guarantee: 'the audit trail is written server-side only (03 §3.1)',
    workspace: '@holo/functions',
    requires: 'emulator',
    file: FIRESTORE_RULES,
    find: '    match /audit/{entryId} {\n      allow read: if signedIn();\n      allow write: if false;\n    }',
    replace: '    match /audit/{entryId} {\n      allow read: if signedIn();\n      allow write: if signedIn();\n    }',
    expectFail: ['cannot write the audit trail'],
  },
  {
    id: 'intake-ignores-staleness',
    guarantee: 'a superseded upload cannot overwrite newer draft metadata (03 §3.4)',
    workspace: '@holo/functions',
    requires: 'emulator',
    file: INTAKE_STORE,
    find: "  return data?.['currentUploadId'] === uploadId;",
    replace: '  return true;',
    expectFail: [
      'writes nothing for an upload that is no longer current',
      'does not queue a second job for a superseded upload',
      'applies a thumbnail only for the current upload',
    ],
  },
  {
    id: 'intake-accepts-any-format',
    guarantee: 'an unsupported upload format is refused before a job is queued',
    workspace: '@holo/functions',
    // Since T1 the gate is uploadRejection; isSourceFormat behind it only
    // narrows the type. Mutating that one left the suite green (night run).
    file: SHARED_DOMAIN,
    find: "  return `Формат «.${normalised || '—'}» не поддерживается. Принимаются: ${UPLOAD_FORMATS.join(', ')}.`;",
    replace: '  return null;',
    expectFail: ['rejects .max', 'rejects .exe'],
  },
  {
    id: 'intake-skips-size-check',
    guarantee: 'the size limit is re-checked server-side, not only in storage.rules',
    workspace: '@holo/functions',
    file: INTAKE,
    find: '  if (sizeBytes > FILE_SIZE_LIMITS.source) {',
    replace: '  if (false) {',
    expectFail: ['rejects a source over 200 MB'],
  },
  {
    id: 'glb-skips-normalisation',
    guarantee: 'even a GLB upload goes through the converter (11 §11.3)',
    workspace: '@holo/functions',
    file: INTAKE,
    find: "  const extension = sourceExtension(location.filename);\n  if (extension === null) {",
    replace: "  const extension = sourceExtension(location.filename);\n  if (extension === 'glb') return { action: 'ignore', reason: 'already a GLB' };\n  if (extension === null) {",
    expectFail: ['does not shortcut a GLB past the converter', 'queues a conversion for .glb'],
  },
  {
    id: 'model-bone-check-reversed',
    guarantee: 'a model must carry every bone the rig declares (04 §4.6)',
    workspace: '@holo/shared',
    file: VALIDATION,
    find: '    const absentFromModel = rig.boneNames.filter((bone) => !fileBoneSet.has(bone));',
    replace: '    const absentFromModel = fileBones.filter((bone) => !rigBones.has(bone));',
    // Not 'accompanies BONES_MISSING when a bone was renamed': under this
    // mutation both codes fire on the same condition, so that test still
    // passes. It proves the pairing, not the direction.
    expectFail: ['fires when the model lacks a rig bone', 'fires when a bone was renamed'],
  },
  {
    id: 'bones-extra-blocks',
    guarantee: 'extra bones beyond the rig are tolerated, not refused (04 §4.4)',
    workspace: '@holo/shared',
    file: VALIDATION,
    find: "          'BONES_EXTRA',\n          'warn',",
    replace: "          'BONES_EXTRA',\n          'error',",
    expectFail: ['warns, and does not block'],
  },
  {
    id: 'no-skin-unchecked',
    guarantee: 'a model without a skinned mesh is refused (04 §4.4)',
    workspace: '@holo/shared',
    file: VALIDATION,
    find: "  if (kind === 'models' && !glb.hasSkin) {",
    replace: '  if (false) {',
    expectFail: ['fires on a model with no skinned mesh'],
  },
  {
    id: 'textures-missing-as-parse-failure',
    filter: 'gltf-metadata',
    guarantee: 'an unpacked texture is named, not reported as a broken file (11 §11.6)',
    workspace: '@holo/converter',
    file: GLTF_METADATA,
    find: '  const externalTextures = unembeddedImages(bytes);',
    replace: '  const externalTextures: string[] = [];',
    // The validation-rule test moved to @holo/shared and no longer goes
    // through the parser, so only the inspection tests can see this.
    expectFail: [
      'names the texture file a GLB points at but does not carry',
      'reports an image with neither a URI nor a buffer view',
    ],
  },
  {
    id: 'durations-keep-float-noise',
    filter: 'gltf-metadata',
    guarantee: 'clip durations and heights do not carry float32 noise onto the wire',
    workspace: '@holo/converter',
    file: GLTF_METADATA,
    find: '  return Math.round(value * 1000) / 1000;',
    replace: '  return value;',
    expectFail: [
      'rounds a duration to milliseconds',
      'reads clip names and durations',
      'rounds the height rather than exposing float noise',
    ],
  },
  {
    id: 'publish-ignores-validation-errors',
    guarantee: 'publishing is refused while validation is in error (04 §4.5)',
    workspace: '@holo/shared',
    file: VALIDATION,
    find: "  if (input.validation.status === 'error') {",
    replace: '  if (false) {',
    expectFail: ['blocks on an error'],
  },
  {
    id: 'publish-blockers-first-only',
    guarantee: 'every unmet requirement is reported at once (06 §6.3)',
    workspace: '@holo/shared',
    file: VALIDATION,
    find: '  return blockers;\n}\n\nexport function canPublish',
    replace: '  return blockers.slice(0, 1);\n}\n\nexport function canPublish',
    expectFail: ['reports every unmet requirement together', 'names every missing format'],
  },
  {
    id: 'command-uniqueness-unchecked',
    guarantee: 'no two published animations on a rig share a command (03 §3.5)',
    workspace: '@holo/shared',
    file: VALIDATION,
    find: '      if (holder !== undefined && holder !== input.entityId) {',
    replace: '      if (false) {',
    expectFail: ['blocks when another published animation on the rig holds the command'],
  },
  {
    id: 'zip-slip-allowed',
    filter: 'workspace',
    guarantee: 'an archive entry cannot escape the extraction directory',
    workspace: '@holo/converter',
    file: WORKSPACE,
    find: '  return !normalised.startsWith(\'..\') && !normalised.split(sep).includes(\'..\');',
    replace: '  return true;',
    expectFail: ['refuses the entry', 'does not write outside the extraction directory'],
  },
  {
    id: 'zip-many-models-accepted',
    filter: 'workspace',
    guarantee: 'a .zip must contain exactly one model (11 §11.2)',
    workspace: '@holo/converter',
    file: WORKSPACE,
    find: '  if (candidates.length > 1) {',
    replace: '  if (false) {',
    expectFail: ['refuses an archive with more than one model'],
  },
  {
    id: 'macosx-junk-counted',
    filter: 'workspace',
    guarantee: 'archiver droppings are not mistaken for models',
    workspace: '@holo/converter',
    file: WORKSPACE,
    find: "    if (name.split('/').some((part) => part === '__MACOSX' || part.startsWith('._'))) continue;",
    replace: '',
    expectFail: ['ignores __MACOSX and dot-underscore droppings'],
  },
  {
    id: 'leases-never-expire',
    filter: 'queue',
    guarantee: 'a job held by a dead worker returns to the queue (11 §11.5)',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: QUEUE,
    find: '      if (job.leaseExpiresAt && job.leaseExpiresAt.toMillis() >= now.toMillis()) return;',
    replace: '      return;',
    expectFail: [
      'returns the job to the queue so another worker can take it',
      'fails a job whose attempts are spent',
    ],
  },
  {
    id: 'claim-outside-transaction',
    filter: 'queue',
    guarantee: 'one job is never handed to two workers (11 §11.5)',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: QUEUE,
    find: "      if (!job || job.status !== 'queued') return null;",
    replace: '      if (!job) return null;',
    // Not 'does not claim a job that is already running': the outer query
    // filters on status, so a running job is never even a candidate. Only the
    // concurrent race reaches this guard.
    expectFail: ['does not hand one job to two workers'],
  },
  {
    id: 'retries-forever',
    filter: 'queue',
    guarantee: 'a job is retried at most once (11 §11.5)',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: QUEUE,
    find: '  const shouldRetry = details.retryable && job.attempt < maxAttempts;',
    replace: '  const shouldRetry = details.retryable;',
    expectFail: ['requeues a retryable failure once, then fails it'],
  },
  {
    id: 'retries-the-unretryable',
    filter: 'queue',
    guarantee: 'a deterministic failure is not retried',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: QUEUE,
    find: '  const shouldRetry = details.retryable && job.attempt < maxAttempts;',
    replace: '  const shouldRetry = job.attempt < maxAttempts;',
    expectFail: ['does not retry a failure that cannot come out differently'],
  },
  {
    id: 'missing-blender-result-is-success',
    filter: 'blender-integration',
    guarantee: 'a Blender run that left no result is a failure, not a success',
    workspace: '@holo/converter',
    file: BLENDER,
    find: "      ok: result?.['ok'] === true && !run.timedOut,",
    replace: '      ok: !run.timedOut,',
    expectFail: ['reports a clip that is not in the file'],
  },
  {
    id: 'unresolved-textures-not-detected',
    filter: 'blender-integration',
    guarantee: 'a texture Blender could not resolve is named (11 §11.6)',
    workspace: '@holo/converter',
    file: NORMALIZE_PY,
    find: '        result["missing_images"] = sorted(set(pack_images()))',
    replace: '        result["missing_images"] = []',
    expectFail: ['names a texture it could not resolve'],
  },
  {
    id: 'archive-drops-the-textures',
    filter: 'workspace',
    guarantee: "a .zip's textures land beside the model, so its relative paths resolve",
    workspace: '@holo/converter',
    file: WORKSPACE,
    find: '    await writeFile(target, bytes);',
    replace: "    if (isSourceFormat(extensionOf(name))) await writeFile(target, bytes);",
    expectFail: ['writes every file, so relative texture paths resolve'],
  },
  {
    id: 'actions-not-exported-as-clips',
    filter: 'blender-integration',
    guarantee: 'every Blender action becomes its own named clip (11 §11.7)',
    workspace: '@holo/converter',
    file: NORMALIZE_PY,
    find: '    export_animation_mode="ACTIONS",',
    replace: '    export_animation_mode="ACTIVE_ACTIONS",',
    expectFail: ['turns a GLB into a canonical GLB, keeping bones and clips'],
  },
  {
    id: 'animation-mode-keeps-meshes',
    filter: 'blender-integration',
    guarantee: 'an animation GLB carries no meshes (04 §4.7)',
    workspace: '@holo/converter',
    file: NORMALIZE_PY,
    find: '            delete_objects(meshes())',
    replace: '            pass',
    expectFail: ['drops the meshes in animation mode'],
  },
  {
    id: 'usdz-without-animation',
    filter: 'blender-integration',
    guarantee: 'the USDZ export carries its animation (11 §11.10)',
    workspace: '@holo/converter',
    file: USDZ_PY,
    find: '    export_animation=True,',
    replace: '    export_animation=False,',
    expectFail: ['produces a package whose contents survive a round trip'],
  },
  {
    id: 'silent-clip-not-warned',
    filter: 'clip-binding',
    guarantee: 'a clip that moves nothing is called out (06 §6.2)',
    workspace: '@holo/web',
    file: CLIP_BINDING,
    find: '  if (report.boundTracks === 0) {',
    replace: '  if (false) {',
    expectFail: ['names the bones that found nothing when the clip is inert'],
  },
  {
    id: 'root-fallback-counted-as-bound',
    filter: 'clip-binding',
    guarantee: 'a track that resolved to nothing is not counted as bound',
    workspace: '@holo/web',
    file: CLIP_BINDING,
    find: '    const matched = !!node && (node.name === nodeName || node.uuid === nodeName);',
    replace: '    const matched = !!node;',
    expectFail: ['does not count a track whose node name resolves to the root'],
  },
  {
    id: 'unbound-bones-not-named',
    filter: 'clip-binding',
    guarantee: 'the warning names the bones, not just the fact',
    workspace: '@holo/web',
    file: CLIP_BINDING,
    find: "      `Не найдены: ${report.unboundTargets.slice(0, 6).join(', ')}` +",
    replace: "      'Не найдены: …' +",
    expectFail: ['names the bones that found nothing when the clip is inert'],
  },
  {
    id: 'warning-prints-every-bone',
    filter: 'clip-binding',
    guarantee: 'the warning stays readable on a 58-bone rig',
    workspace: '@holo/web',
    file: CLIP_BINDING,
    find: "      `Не найдены: ${report.unboundTargets.slice(0, 6).join(', ')}` +",
    replace: "      `Не найдены: ${report.unboundTargets.join(', ')}` +",
    expectFail: ['does not print sixty bone names into the warning'],
  },
  {
    id: 'version-always-increments',
    filter: 'publish-plan',
    guarantee: 'the version increments only on a content change (03 §3.3)',
    workspace: '@holo/shared',
    file: PUBLISH_PLAN,
    find: '  const version = contentChanged ? input.version + 1 : Math.max(input.version, 1);',
    replace: '  const version = input.version + 1;',
    expectFail: ['keeps the version when nothing changed'],
  },
  {
    id: 'catalog-counter-always-moves',
    filter: 'publish-plan',
    guarantee: 'the catalog counter moves only when the catalog changes (03 §3.5)',
    workspace: '@holo/shared',
    file: PUBLISH_PLAN,
    find: '  const catalogChanged =\n    input.status !== \'published\' ||',
    replace: '  const catalogChanged =\n    true ||',
    expectFail: ['does not touch the catalog when nothing changed'],
  },
  {
    id: 'rename-does-not-reach-the-phone',
    filter: 'publish-plan',
    guarantee: 'a rename reaches the phone even without a new version',
    workspace: '@holo/shared',
    file: PUBLISH_PLAN,
    find: '    snapshotsDiffer(input.nextSnapshot, input.publishedSnapshot);',
    replace: '    false;',
    expectFail: ['changes the catalog without a new version when only the name changed'],
  },
  {
    id: 'source-copied-to-published',
    filter: 'publish-plan',
    guarantee: 'no source file is ever copied to published/ (00 rule 1)',
    workspace: '@holo/shared',
    file: PUBLISH_PLAN,
    find: "  add(input.draftFiles.canonical, 'canonical');",
    replace: "  add(input.draftFiles.source, 'canonical');\n  add(input.draftFiles.canonical, 'canonical');",
    expectFail: ['never copies the source'],
  },
  {
    id: 'old-versions-stop-downloading',
    filter: 'api-files',
    guarantee: 'a published URL keeps working after a republish (00 rule 2)',
    workspace: '@holo/functions',
    file: API_FILES,
    find: '  for (const files of Object.values(doc.publishedVersions ?? {})) {',
    replace: '  for (const files of []) {',
    expectFail: ['finds a file of a PREVIOUS published version', 'keeps serving an unpublished'],
  },
  {
    id: 'file-path-taken-from-the-url',
    filter: 'api-files',
    guarantee: 'a request can only reach bytes the record names',
    workspace: '@holo/functions',
    file: API_FILES,
    find: '    if (candidate && candidate.path === path) return candidate;',
    replace: '    if (candidate) return { ...candidate, path };',
    expectFail: ['refuses'],
  },
  {
    id: 'catalog-etag-ignores-format',
    filter: 'api-catalog',
    guarantee: 'the catalog ETag distinguishes formats (decisions/0012)',
    workspace: '@holo/functions',
    file: CATALOG_SOURCE,
    find: '  return format ? `"c${catalogVersion}.${format}"` : `"c${catalogVersion}"`;',
    replace: '  return `"c${catalogVersion}"`;',
    expectFail: ['puts the format in the ETag', 'does not answer 304 to the unfiltered ETag'],
  },
  {
    id: 'catalog-ignores-if-none-match',
    filter: 'api-catalog',
    guarantee: 'a 304 costs no query and no catalog build (05 §5.3, §5.5)',
    workspace: '@holo/functions',
    file: API_APP,
    find: "        if (req.headers['if-none-match'] === etag) {\n          res.status(304).end();\n          return;\n        }",
    replace: '',
    // Express answers 304 by itself at send time, so only the cost is
    // observable — which is the reason the early return exists.
    expectFail: ['does not build the catalog at all for a 304'],
  },
  {
    id: 'unknown-format-ignored',
    filter: 'api-catalog',
    guarantee: 'an unknown ?format= is BAD_REQUEST, not ignored (05 §5.4)',
    workspace: '@holo/functions',
    file: API_APP,
    find: '    if (typeof raw !== \'string\' || !isRuntimeFormat(raw)) {',
    replace: '    if (false) {',
    expectFail: ['rejects format='],
  },
  {
    id: 'draft-revealed-by-id',
    filter: 'api-catalog',
    guarantee: 'the API does not reveal that a draft exists (05 §5.4)',
    workspace: '@holo/functions',
    file: API_APP,
    find: "        if (!model) throw notFound('Model not found or not published');",
    replace: '        if (!model) { res.status(200).json({ id: req.params[\'id\'], status: \'draft\' }); return; }',
    expectFail: ['answers NOT_FOUND for an id that is not published'],
  },
  {
    id: 'workspace-disposed-too-early',
    filter: 'workspace',
    guarantee: 'the job workspace outlives the work that reads it',
    workspace: '@holo/converter',
    file: WORKSPACE,
    find: '    return await work(workspace.dir);',
    replace: '    return work(workspace.dir);',
    expectFail: ['does not remove the directory while the work is still running'],
  },
  {
    id: 'hidden-objects-exported',
    filter: 'blender-integration',
    guarantee: 'nothing hidden in the .blend reaches the canonical GLB (11 §11.3)',
    workspace: '@holo/converter',
    file: NORMALIZE_PY,
    find: '        result["dropped_objects"] = drop_non_runtime_objects()',
    replace: '        result["dropped_objects"] = []',
    expectFail: ['leaves the hidden high-poly and the rig widgets out'],
  },
  {
    id: 'publish-diff-hides-changes',
    filter: 'publish-diff',
    guarantee: 'the publish confirmation names the files that change (06 §6.3)',
    workspace: '@holo/shared',
    file: PUBLISH_DIFF,
    find: '    else if (from && to && from.hash !== to.hash) change = \'replaced\';',
    replace: "    else if (false) change = 'replaced';",
    expectFail: ['names the file whose hash moved', 'reports a thumbnail recaptured on its own'],
  },
  {
    id: 'publish-diff-mentions-source',
    filter: 'publish-diff',
    guarantee: 'the source is never part of what a publish changes (11 §11.3)',
    workspace: '@holo/shared',
    file: PUBLISH_DIFF,
    find: "  if (files.canonical) {",
    replace: "  if (files.source) roles.set('source', { hash: files.source.contentHash, size: files.source.sizeBytes });\n  if (files.canonical) {",
    expectFail: ['is never mentioned, however it changed'],
  },
  {
    id: 'error-handler-throws',
    filter: 'error-messages',
    guarantee: 'the error handler never throws instead of reporting',
    workspace: '@holo/web',
    file: WEB_ERRORS,
    find: "  const { code, message } =\n    typeof error === 'object' && error !== null\n      ? (error as { code?: string; message?: string })\n      : {};",
    replace: '  const { code, message } = error as { code?: string; message?: string };',
    expectFail: ['survives something that is not an error at all'],
  },
  {
    id: 'error-codes-shown-to-operator',
    filter: 'error-messages',
    guarantee: 'a bare error code is never shown as the message',
    workspace: '@holo/web',
    file: WEB_ERRORS,
    find: '  if (!looksLikeACode) return bare;',
    replace: '  return bare;',
    expectFail: ['turns functions/unauthenticated into something actionable', 'falls back rather than showing a code'],
  },
  {
    id: 'stale-schema',
    guarantee: 'the committed JSON Schema cannot drift from the types',
    workspace: '@holo/shared',
    file: CONTRACT_TYPES,
    find: '  published_at: string;\n}\n\nexport interface CatalogClip {',
    replace:
      '  published_at: string;\n  /** Mutation probe. */\n  probe_field: string;\n}\n\nexport interface CatalogClip {',
    expectFail: ['matches what the current types generate'],
  },
  {
    id: 'blend-becomes-a-runtime-format',
    guarantee: 'the contract offers no way to describe a .blend file',
    workspace: '@holo/shared',
    file: CONTRACT_TYPES,
    find: "export type RuntimeFormat = 'glb' | 'usdz';",
    replace: "export type RuntimeFormat = 'glb' | 'usdz' | 'blend';",
    expectFail: ['offers no way to describe a .blend file', 'matches what the current types generate'],
  },
  // --- T1 (night 2026-09-22): no status may claim something that is not true.
  {
    id: 'intake-accepts-dead-ends',
    guarantee: '.obj and a bare .gltf are refused at intake, not queued into a dead end (11 §11.2)',
    workspace: '@holo/functions',
    file: INTAKE,
    find: '  const rejection = uploadRejection(extension);',
    replace: '  const rejection = null;',
    expectFail: ['rejects .obj with a reason', 'rejects a bare .gltf'],
  },
  {
    id: 'browser-accepts-dead-ends',
    guarantee: 'the browser refuses .obj and a bare .gltf before a draft exists (11 §11.2)',
    workspace: '@holo/web',
    file: UPLOAD_CHECKS,
    find: '  if (rejection) return rejection;',
    replace: '',
    expectFail: ['refuses .obj because a model needs a skeleton', 'refuses a bare .gltf'],
  },
  {
    id: 'picker-offers-dead-ends',
    guarantee: 'the file picker does not offer .obj or .gltf (11 §11.2)',
    workspace: '@holo/web',
    file: SHARED_DOMAIN,
    find: "export const UPLOAD_FORMATS = ['blend', 'fbx', 'glb', 'usdz', 'zip'] as const;",
    replace: "export const UPLOAD_FORMATS = ['blend', 'fbx', 'glb', 'gltf', 'obj', 'usdz', 'zip'] as const;",
    expectFail: ['does not offer .obj or .gltf in the file picker'],
  },
  {
    id: 'obj-through-a-zip',
    filter: 'workspace',
    guarantee: 'an .obj cannot get in by being zipped (11 §11.2)',
    workspace: '@holo/converter',
    file: WORKSPACE,
    find: "  if (only.extension === 'obj') {",
    replace: '  if (false) {',
    expectFail: ['refuses an .obj inside as unsupported'],
  },
  {
    id: 'failed-job-leaves-pending',
    filter: 'queue',
    guarantee: 'a conversion that failed for good marks the record error, not pending (rule 7)',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: QUEUE,
    find: '    const target = shouldRetry ? null : await failureTarget(tx, db, job);',
    replace: '    const target = shouldRetry ? null : (await failureTarget(tx, db, job), null);',
    expectFail: ['turns «pending» into an error', 'keeps the issues an earlier check found'],
  },
  {
    id: 'dead-worker-leaves-pending',
    filter: 'queue',
    guarantee: 'a job failed by lease expiry marks the record error too',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: QUEUE,
    find: '        const target = await failureTarget(tx, db, job);',
    replace: '        const target = null;',
    expectFail: ['marks the record when a dead worker spends the last attempt'],
  },
  {
    id: 'retry-marked-as-error',
    filter: 'queue',
    guarantee: 'a job that will be retried leaves the record pending — it is still coming',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: QUEUE,
    find: '    const target = shouldRetry ? null : await failureTarget(tx, db, job);',
    replace: '    const target = await failureTarget(tx, db, job);',
    expectFail: ['leaves the record pending while a retry is still coming'],
  },
  {
    id: 'failure-overwrites-newer-upload',
    filter: 'queue',
    guarantee: 'a failed job writes nothing onto a record a newer upload took over (03 §3.4)',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: QUEUE,
    find: "  if (!snapshot.exists || snapshot.get('currentUploadId') !== job.uploadId) return null;",
    replace: '  if (!snapshot.exists) return null;',
    expectFail: ['writes nothing onto a record that a newer upload has taken over'],
  },
  {
    id: 'failure-drops-earlier-issues',
    filter: 'queue',
    guarantee: 'a failed regeneration keeps what the earlier check found',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: QUEUE,
    find: '  const kept: ValidationIssue[] = (previous?.issues ?? []).filter((issue) => issue.code !== error.code);',
    replace: '  const kept: ValidationIssue[] = [];',
    expectFail: ['keeps the issues an earlier check found'],
  },
  {
    id: 'pending-without-a-file',
    guarantee: '«ожидает проверки» is never shown for a draft whose file never arrived',
    workspace: '@holo/web',
    file: STATUS_LABELS,
    find: "  if (validation.status === 'pending' && !hasSource) return 'файл не загружен';",
    replace: '',
    expectFail: ['does not say «ожидает» for a draft whose file never arrived'],
  },
  // --- T2 (night 2026-09-22): what an FBX round trip adds, and what it loses.
  {
    id: 'fbx-end-bones-kept',
    filter: 'blender-integration',
    guarantee: 'the leaf *_end bone an FBX export adds is dropped (04 §4.4)',
    workspace: '@holo/converter',
    file: NORMALIZE_PY,
    find: '        result["dropped_bones"] = drop_end_bones()',
    replace: '        result["dropped_bones"] = []',
    expectFail: ['drops the leaf bone FBX adds to every chain', 'reports the dropped bone beside'],
  },
  {
    id: 'weighted-end-bone-dropped',
    filter: 'blender-integration',
    guarantee: 'a bone named *_end that deforms the mesh is kept',
    workspace: '@holo/converter',
    file: COMMON_PY,
    find: '            and bone.name not in weighted\n',
    replace: '\n',
    expectFail: ['keeps a leaf bone named *_end that actually deforms the mesh'],
  },
  {
    id: 'fbx-clip-prefixes-kept',
    filter: 'blender-integration',
    guarantee: 'clip names reach the catalog without Rig|Rig| prefixes (11 §11.7)',
    workspace: '@holo/converter',
    file: NORMALIZE_PY,
    find: '        result["renamed_actions"] = normalise_action_names()',
    replace: '        result["renamed_actions"] = []',
    expectFail: ['names clips without the armature prefixes FBX adds'],
  },
  {
    id: 'fbx-textures-not-relinked',
    filter: 'blender-integration',
    guarantee: 'an FBX texture that travelled in the .zip is found by file name (11 §11.6)',
    workspace: '@holo/converter',
    file: NORMALIZE_PY,
    find: '        result["relinked_images"] = relink_images(params.get("search_root"))',
    replace: '        result["relinked_images"] = []',
    expectFail: ['finds a texture that travelled in the .zip'],
  },
  {
    id: 'no-textures-silent',
    filter: 'blender-integration',
    guarantee: 'a model with no texture at all is flagged TEXTURES_NONE, not passed silently',
    workspace: '@holo/converter',
    file: VALIDATION,
    find: '    if (glb.textureCount === 0) {',
    replace: '    if (false) {',
    expectFail: ['warns TEXTURES_NONE when the FBX uses no texture at all'],
  },
  // --- T3 (night 2026-09-22): the triangle budget does not depend on the input format.
  {
    id: 'detached-meshes-kept',
    filter: 'blender-integration',
    guarantee: 'an export that made the hidden high-poly visible does not bring it back (11 §11.3)',
    workspace: '@holo/converter',
    file: NORMALIZE_PY,
    find: '        result["dropped_objects"] += drop_detached_meshes()',
    replace: '',
    expectFail: ['counts the same 74 triangles from .glb', 'drops the high-poly an export of .fbx'],
  },
  {
    id: 'bone-attached-mesh-dropped',
    filter: 'blender-integration',
    guarantee: 'a mesh attached to the skeleton (a hat on the head bone) is kept',
    workspace: '@holo/converter',
    file: COMMON_PY,
    find: '        if _root(obj).name in character_roots:\n            continue\n',
    replace: '',
    expectFail: ['counts the same 74 triangles from .blend', 'counts the same 74 triangles from .usdz'],
  },
  // --- T4 (night 2026-09-22): the format matrix, through the live service.
  // Each run converts nine uploads (~1 min). The pipeline runs in the test's
  // own process, so a converter mutation reaches it; the storage trigger runs
  // in the Functions emulator from its build, so intake mutations cannot.
  {
    id: 'matrix-fbx-zip-textures-lost',
    filter: 'format-matrix',
    env: { HOLO_MATRIX: '1' },
    guarantee: 'the matrix sees an FBX in a .zip arrive white',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: NORMALIZE_PY,
    find: '        result["relinked_images"] = relink_images(params.get("search_root"))',
    replace: '        result["relinked_images"] = []',
    expectFail: ["'zip(fbx + textures/)' has the texture"],
  },
  {
    id: 'matrix-hidden-geometry-back',
    filter: 'format-matrix',
    env: { HOLO_MATRIX: '1' },
    guarantee: 'the matrix sees the triangle budget change with the input format',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: NORMALIZE_PY,
    find: '        result["dropped_objects"] += drop_detached_meshes()',
    replace: '',
    expectFail: ["'glb' has 74 triangles", "'fbx' has 74 triangles"],
  },
  {
    id: 'matrix-cannot-see-other-worker',
    filter: 'format-matrix',
    env: { HOLO_MATRIX: '1' },
    guarantee: 'the matrix knows its own worker did the work, not a stale one',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: QUEUE,
    find: '        lastWorkerId: options.workerId,',
    replace: '',
    expectFail: ['was converted by this run’s worker'],
  },
  {
    id: 'job-forgets-its-worker',
    filter: 'queue',
    guarantee: 'a finished job still says which worker claimed it',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: QUEUE,
    find: '        lastWorkerId: options.workerId,',
    replace: '',
    expectFail: ['remembers which worker claimed it'],
  },
  // --- T5 (night 2026-09-22): the local stand.
  {
    id: 'emulator-panel-on-network',
    filter: 'stand-config',
    guarantee: 'the password-less emulator panel listens on this laptop only',
    workspace: '@holo/functions',
    file: FIREBASE_JSON,
    find: '"host": "127.0.0.1",',
    replace: '"host": "0.0.0.0",',
    expectFail: ['serves the emulator panel to this laptop only'],
  },
  {
    id: 'snapshot-swaps-in-garbage',
    filter: 'stand-config',
    guarantee: 'an incomplete export never replaces the data',
    workspace: '@holo/functions',
    file: SNAPSHOT,
    find: '  if (!isCompleteExport(next)) {',
    replace: '  if (false) {',
    expectFail: ['refuses to swap in an export without its metadata'],
  },
  {
    id: 'snapshot-loses-data-on-failure',
    filter: 'stand-config',
    guarantee: 'a failed snapshot keeps the last good one',
    workspace: '@holo/functions',
    file: SNAPSHOT,
    find: '  await runExport(next);\n  swapIn(next, dataDir);',
    replace: '  rmSync(dataDir, { recursive: true, force: true });\n  await runExport(next);\n  swapIn(next, dataDir);',
    expectFail: ['keeps the old data when the export fails'],
  },
  {
    id: 'snapshot-no-recovery',
    filter: 'stand-config',
    guarantee: 'a kill between the two renames does not lose the data',
    workspace: '@holo/functions',
    file: SNAPSHOT,
    find: '  if (isCompleteExport(prev)) {',
    replace: '  if (false) {',
    expectFail: ['restores the previous snapshot after an interrupted swap'],
  },
  // --- `npm run share` (2026-09-28): the tunnel's address wins over .env.
  {
    id: 'share-url-overwritten-by-env',
    filter: 'stand-config',
    guarantee: 'npm run share serves the tunnel address, not the stale one in .env',
    workspace: '@holo/functions',
    file: 'scripts/lib.sh',
    find: '  [ -n "$cli_base_url" ] && PUBLIC_BASE_URL="$cli_base_url"',
    replace: '  :',
    expectFail: ['keeps a PUBLIC_BASE_URL and WEB_PORT given on the command line, and the rest of .env'],
  },
  {
    id: 'share-second-copy-runs',
    filter: 'stand-config',
    guarantee: 'a second npm run share does not overwrite the running one',
    workspace: '@holo/functions',
    file: 'scripts/share.sh',
    find: 'if [ -f "$SHARE_DIR/pid" ] && kill -0 "$(cat "$SHARE_DIR/pid")" 2>/dev/null; then',
    replace: 'if false; then',
    expectFail: ['refuses while another copy runs, and leaves its address alone'],
  },
  // --- Swagger UI (2026-09-28): the OpenAPI description cannot drift.
  {
    id: 'openapi-stale',
    filter: 'openapi-freshness',
    guarantee: 'the committed openapi.json is what the generator produces',
    workspace: '@holo/shared',
    file: 'shared/scripts/generate-openapi.mjs',
    find: "    '/rigs': {",
    replace: "    '/rig': {",
    expectFail: ['matches what the current types generate'],
  },
  {
    id: 'openapi-misses-a-route',
    filter: 'api-openapi',
    guarantee: 'every served route is in the OpenAPI description',
    workspace: '@holo/functions',
    file: 'functions/src/api/app.ts',
    find: "      '/rigs',",
    replace: "      '/rigs-and-more',",
    expectFail: ['describes exactly the routes that are served'],
  },
  // --- 2026-09-28: a rigged file's skeleton and clips are used, not re-entered.
  {
    id: 'rig-matched-by-subset',
    filter: 'rig-match',
    guarantee: 'a model gets the rig that is its skeleton, not one that is part of it',
    workspace: '@holo/shared',
    file: 'shared/src/rig-match.ts',
    find: '        (rig) => rig.boneNames.length === file.size && rig.boneNames.every((bone) => file.has(bone)),',
    replace: '        (rig) => rig.boneNames.every((bone) => file.has(bone)),',
    expectFail: ['does not settle for a rig that is only part of its skeleton'],
  },
  {
    id: 'root-is-first-top-level-joint',
    filter: 'gltf-metadata',
    guarantee: 'a rig made from a file is rooted at the joint its skeleton hangs from',
    workspace: '@holo/converter',
    file: 'workers/converter/src/gltf-metadata.ts',
    find: '      .sort((a, b) => b.size - a.size);',
    replace: '      ;',
    expectFail: ['takes the top-level joint most joints hang from, when none is named like a root'],
  },
  {
    id: 'root-ignores-its-name',
    filter: 'gltf-metadata',
    guarantee: 'a top-level joint named like a root is the root, whatever hangs from the others',
    workspace: '@holo/converter',
    file: 'workers/converter/src/gltf-metadata.ts',
    find: '      rootBone: named ?? roots[0]?.joint.getName() ?? null,',
    replace: '      rootBone: roots[0]?.joint.getName() ?? named ?? null,',
    expectFail: ['takes the top-level joint named like a root, even when it is not the biggest'],
  },
  {
    id: 'clips-duplicated-per-upload',
    filter: 'adopt',
    guarantee: 'a new upload of a model re-extracts its clips into the same animations',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: 'workers/converter/src/adopt.ts',
    find: '    const existing = byClip.get(clip);',
    replace: '    const existing = undefined as ReturnType<typeof byClip.get>;',
    expectFail: ["re-extracts into the same records on the next upload, keeping the operator's edits"],
  },
  // --- 2026-09-28, decision 0025: the owner's second batch.
  {
    id: 'hidden-armature-dropped',
    filter: 'normalize-fixes',
    guarantee: 'an armature hidden in the viewport is kept, with the parts on its bones',
    workspace: '@holo/converter',
    file: 'workers/converter/blender/_common.py',
    find: '        if obj.type == "ARMATURE":\n            return True',
    replace: '        if False:\n            return True',
    expectFail: ['keeps a hidden armature that deforms a mesh it is not the parent of'],
  },
  {
    id: 'alpha-from-colour-kept',
    filter: 'normalize-fixes',
    guarantee: 'opacity wired from a texture colour is cut, not exported',
    workspace: '@holo/converter',
    file: 'workers/converter/blender/_common.py',
    find: '            has_alpha = _has_real_alpha(image)\n            tree.links.remove(link)',
    replace: '            has_alpha = _has_real_alpha(image)\n            continue',
    expectFail: ["makes a material opaque when its opacity was wired from a texture's colour"],
  },
  {
    id: 'model-left-below-floor',
    filter: 'normalize-fixes',
    guarantee: 'a model stands on the floor',
    workspace: '@holo/converter',
    file: 'workers/converter/blender/_common.py',
    find: '            obj.location.z -= low',
    replace: '            pass',
    expectFail: ['stands a model on the floor'],
  },
  // --- 2026-09-28: a worker rebuilt under itself stops taking jobs.
  {
    id: 'stale-code-unnoticed',
    filter: 'code-watch',
    guarantee: 'a worker notices its code changed on disk after it started',
    workspace: '@holo/converter',
    file: 'workers/converter/src/code-watch.ts',
    find: '    this.stale = true;\n    return STALE_CODE_MESSAGE;',
    replace: '    return null;',
    expectFail: ['is stale once the code on disk differs from what it started with'],
  },
  {
    id: 'stale-worker-claims-jobs',
    filter: 'worker-loop',
    guarantee: 'a stale worker leaves the queue for a restarted one',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: 'workers/converter/src/worker-loop.ts',
    find: '      if (staleReason !== null) {\n        await new Promise((resolve) => setTimeout(resolve, config.pollIntervalMs));\n        continue;\n      }\n',
    replace: '',
    expectFail: ['leaves a queued job alone while its code is stale, and says why'],
  },
  {
    id: 'exact-rig-before-standard',
    filter: 'adopt',
    guarantee: 'a standard skeleton is one rig, even where an older exact rig of its bones exists',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: 'workers/converter/src/adopt.ts',
    find: '  const standard = standardSkeletonFor(kind, inspection.boneNames);\n  if (standard) {',
    replace: '  const standard = standardSkeletonFor(kind, inspection.boneNames);\n  if (standard && !findRigFor(kind, inspection.boneNames, rigs)) {',
    expectFail: ['prefers the standard rig to an older exact rig of the same bones'],
  },
  {
    id: 'heartbeat-only-between-jobs',
    filter: 'worker-loop',
    guarantee: 'a worker busy with a long job is not reported as not running',
    workspace: '@holo/converter',
    requires: 'emulator',
    file: 'workers/converter/src/worker-loop.ts',
    find: '        void beat(reportedStale).catch(() => undefined);',
    replace: '        void 0;',
    expectFail: ['keeps beating while a turn of the loop takes long'],
  },
  // --- 2026-09-28: a record's bones against the rig it has now.
  {
    id: 'bones-not-rechecked',
    filter: 'validation-rules',
    guarantee: 'choosing or editing a rig re-checks the file\'s bones against it (04 §4.6)',
    workspace: '@holo/shared',
    file: 'shared/src/validation-rules.ts',
    find: '  const issues = rig ? [...kept, ...boneIssues(kind, rig, [...fileBones])] : kept;',
    replace: '  const issues = validation.issues;',
    expectFail: [
      'catches a rig chosen after conversion whose bones the file does not have',
      'clears the bone error when the rig is changed to one that matches',
    ],
  },
  // --- Delivery formats (2026-09-28, decision 0023): fbx and obj join glb
  // and usdz; obj is for models only.
  {
    id: 'animation-required-as-obj',
    filter: 'publish-blockers',
    guarantee: 'an animation is never required, queued or offered as obj',
    workspace: '@holo/shared',
    file: OUTPUT_FORMATS,
    find: "  animations: ['glb', 'usdz', 'fbx'],",
    replace: "  animations: ['glb', 'usdz', 'fbx', 'obj'],",
    expectFail: ['does not ask an animation for obj, even when OUTPUT_FORMATS lists it'],
  },
  {
    id: 'fbx-carries-bone-shape-mesh',
    filter: 'delivery-formats',
    guarantee: 'an .fbx carries the character only, not the importer\'s hidden bone shapes',
    workspace: '@holo/converter',
    file: 'workers/converter/blender/export_format.py',
    find: '        drop_non_runtime_objects()\n',
    replace: '',
    expectFail: ['carries an animation with no mesh at all'],
  },
  {
    id: 'fbx-take-names-suffixed',
    filter: 'delivery-formats',
    guarantee: 'each FBX take is named exactly as its clip',
    workspace: '@holo/converter',
    file: 'workers/converter/blender/export_format.py',
    find: '            data.nla_tracks.remove(track)',
    replace: '            pass',
    expectFail: ['names each take exactly as the clip, with no armature prefix'],
  },
  {
    id: 'obj-texture-path-relative',
    filter: 'delivery-formats',
    guarantee: 'the .mtl in an OBJ delivery names its texture so it resolves once unpacked',
    workspace: '@holo/converter',
    file: 'workers/converter/blender/export_format.py',
    find: '    path_mode="STRIP",',
    replace: '    path_mode="RELATIVE",',
    expectFail: ['packs model.obj, model.mtl and the texture, and the .mtl finds it'],
  },
  {
    id: 'worker-ignores-functions-formats',
    filter: 'config',
    guarantee: 'the worker will not start with OUTPUT_FORMATS other than the functions got',
    workspace: '@holo/converter',
    file: CONVERTER_CONFIG,
    find: '  if (sameOutputFormats(theirs, config.outputFormats)) return null;',
    replace: '  return null;',
    expectFail: ['refuses to start when the functions were given another set'],
  },
  {
    id: 'worker-runs-mismatched-job',
    filter: 'config',
    guarantee: 'a job queued under other formats is refused, not half-served',
    workspace: '@holo/converter',
    file: CONVERTER_CONFIG,
    find: '  if (sameOutputFormats(targetFormats, expected)) return null;',
    replace: '  return null;',
    expectFail: ['refuses a job queued under a set the worker was not started with'],
  },
  // --- T6 (night 2026-09-22): the main screen speaks in words.
  {
    id: 'status-shows-codes',
    guarantee: 'no validation code reaches the status a screen leads with',
    workspace: '@holo/web',
    file: HUMAN_STATUS,
    find: '      return firstSentences(issue.message, 3);',
    replace: '      return `${issue.code}: ${firstSentences(issue.message, 3)}`;',
    expectFail: ['textures missing: no validation code'],
  },
  {
    id: 'status-shows-blender-output',
    guarantee: 'no Blender output or stack trace reaches the main screen',
    workspace: '@holo/web',
    file: HUMAN_STATUS,
    find: "        : 'Blender не смог обработать файл. Экспортируйте его заново — надёжнее всего в .glb, или в .zip вместе с текстурами.';",
    replace: '        : issue.message;',
    expectFail: ['conversion failed: no tool output or stack trace'],
  },
  {
    id: 'status-waits-after-failure',
    guarantee: 'the status says «wait» only while a job is queued or running',
    workspace: '@holo/web',
    file: HUMAN_STATUS,
    find: "  if (job && (job.status === 'queued' || job.status === 'running')) {",
    replace: "  if (job && job.status !== 'done') {",
    expectFail: ['waits only while a job is queued or running'],
  },

  // --- 2026-09-28, decision 0026: an animation approved for a model.
  {
    id: 'rejected-served-as-approved',
    filter: 'catalog-builder',
    guarantee: 'only an approved animation is listed on the model',
    workspace: '@holo/functions',
    file: 'shared/src/animation-review.ts',
    find: "review.modelId === modelId && review.verdict === 'approved' &&",
    replace: 'review.modelId === modelId && review.verdict !== null &&',
    expectFail: ['leaves out what was rejected or withdrawn'],
  },
  {
    id: 'rejected-not-last',
    filter: 'animation-review',
    guarantee: 'rejected animations sink to the bottom of the model page',
    workspace: '@holo/shared',
    file: 'shared/src/animation-review.ts',
    find: "  if (verdict === 'rejected') return 3;",
    replace: "  if (verdict === 'rejected') return 1;",
    expectFail: ['puts approved first, then the own rig, then other rigs, and rejected last'],
  },
  {
    id: 'model-id-ignored',
    filter: 'api-catalog',
    guarantee: '/animations?model_id= serves only what was approved for the model',
    workspace: '@holo/functions',
    file: API_APP,
    find: '        if (modelId) {',
    replace: '        if (false) {',
    expectFail: ['returns the animations approved for that model, and only those'],
  },
  {
    id: 'reviews-writable',
    filter: 'firestore-rules',
    requires: 'emulator',
    guarantee: 'a client cannot approve an animation around the catalog version',
    workspace: '@holo/functions',
    file: FIRESTORE_RULES,
    find: '    match /animationReviews/{reviewId} {\n      allow read: if signedIn();\n      allow write: if false;',
    replace: '    match /animationReviews/{reviewId} {\n      allow read: if signedIn();\n      allow write: if signedIn();',
    expectFail: ['cannot write animation reviews'],
  },

  // --- 2026-09-28, decision 0027: the holo glitch.
  {
    id: 'sliver-glitches',
    filter: 'deformation',
    guarantee: 'one tiny broken triangle does not glitch; broken surface does',
    workspace: '@holo/shared',
    file: 'shared/src/deformation.ts',
    find: '      const surfaceScore = surface > 0 ? (area / surface) * ramp(area, minArea, minArea * thresholds.fullAreaFactor) : 0;',
    replace: '      const surfaceScore = surface > 0 ? area / surface : 0;',
    expectFail: ['ignores one tiny broken triangle: noise, not a visible bug'],
  },
  {
    id: 'stale-effect-track-listed',
    filter: 'catalog-builder',
    guarantee: 'a track computed from files since replaced is not in the catalog',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '              track.modelHash !== modelHash ||',
    replace: '',
    expectFail: ['leaves out a track computed from other files, or that failed'],
  },
  {
    id: 'effect-track-hash-unchecked',
    filter: 'api-catalog',
    guarantee: '/effect-tracks serves only the track whose hash the catalog gave',
    workspace: '@holo/functions',
    file: API_APP,
    find: '        if (!found || found.contentHash !== ref.content_hash) {',
    replace: '        if (!found) {',
    expectFail: ['answers NOT_FOUND when the stored track is not the one the catalog lists'],
  },
  {
    id: 'effect-tracks-writable',
    filter: 'firestore-rules',
    requires: 'emulator',
    guarantee: 'only the converter writes an effect track',
    workspace: '@holo/functions',
    file: FIRESTORE_RULES,
    find: '    match /effectTracks/{trackId} {\n      allow read: if signedIn();\n      allow write: if false;',
    replace: '    match /effectTracks/{trackId} {\n      allow read: if signedIn();\n      allow write: if signedIn();',
    expectFail: ['cannot write effect tracks'],
  },
  {
    id: 'intensity-ignored',
    filter: 'deformation',
    guarantee: 'the model\'s intensity decides from what score the glitch shows',
    workspace: '@holo/shared',
    file: 'shared/src/effects.ts',
    find: '  const threshold = 0.6 * (1 - level);',
    replace: '  const threshold = 0;',
    expectFail: ['shows more, and from lower scores, as intensity rises'],
  },
  {
    id: 'intersect-any-neighbour',
    filter: 'deformation',
    guarantee: 'a hand close to a thigh is not "through" it: the nearest point decides the side',
    workspace: '@holo/shared',
    file: 'shared/src/deformation.ts',
    find: '            if (d2 >= nearest) continue;',
    replace: '',
    expectFail: ['does not glitch a hand that only comes close'],
  },
  {
    id: 'intersect-missed',
    filter: 'deformation',
    guarantee: 'a hand inside a thigh glitches, pinned to the hand',
    workspace: '@holo/shared',
    file: 'shared/src/deformation.ts',
    find: '    if (severity > 0.05) out.push({ primitive: pi, vertex: vi, severity });',
    replace: '',
    expectFail: ['glitches the hand where it is inside the thigh, and only there'],
  },
  {
    id: 'intersect-scored-by-area',
    filter: 'deformation',
    guarantee: 'fingers sunk into a thigh glitch though they cover a few cm²',
    workspace: '@holo/shared',
    file: 'shared/src/deformation.ts',
    find: '      raw.push(Math.max(surfaceScore, inside));',
    replace: '      raw.push(surfaceScore + inside * 0);',
    expectFail: ['glitches a finger sunk a centimetre into the thigh, at the default intensity'],
  },
  {
    id: 'body-parts-ignored',
    filter: 'deformation',
    guarantee: 'a fingertip in its own palm, inner thighs pressed together are not "through"',
    workspace: '@holo/shared',
    file: 'shared/src/deformation.ts',
    find: '    apart[i * partCount + j] = 0;\n    apart[j * partCount + i] = 0;',
    replace: '',
    expectFail: ['glitches a hand in a thigh, but not a fingertip in its own palm'],
  },
  {
    id: 'min-duration-ignored',
    filter: 'deformation',
    guarantee: 'a bug shorter than the model\'s minimum duration is left alone',
    workspace: '@holo/shared',
    file: 'shared/src/effects.ts',
    find: '      if (run.length >= minFrames) for (const f of run) keep[f] = true;',
    replace: '      for (const f of run) keep[f] = true;',
    expectFail: ['leaves out a bug shorter than the minimum duration'],
  },
  {
    id: 'contact-zone-whole-hand',
    filter: 'deformation',
    guarantee: 'a part inside another glitches the contact, not the whole part',
    workspace: '@holo/shared',
    file: 'shared/src/deformation.ts',
    find: '        ? Math.min(thresholds.intersectMaxRadius, Math.max(0.025, p90 * 1.1 + 0.01))',
    replace: '        ? Math.min(0.3, Math.max(0.15, p90 * 1.1 + 0.01))',
    expectFail: ['glitches the hand where it is inside the thigh, and only there'],
  },
  {
    id: 'contact-margin-ignored',
    filter: 'contact',
    guarantee: 'a real object glitches the model only within the contact margin',
    workspace: '@holo/shared',
    file: 'shared/src/contact.ts',
    find: '    if (d >= margin) continue;',
    replace: '    if (d >= margin + 0.05) continue;',
    expectFail: ['does nothing while the ball is away, and starts within the margin'],
  },
  {
    id: 'contact-points-unpinned',
    filter: 'contact',
    guarantee: 'contact points move with their bone',
    workspace: '@holo/shared',
    file: 'shared/src/contact.ts',
    find: '    const [wx, wy, wz] = matrix ? transformPoint(matrix, x, y, z) : [x, y, z];',
    replace: '    const [wx, wy, wz] = [x, y, z];',
    expectFail: ['moves the points with their bone'],
  },
  {
    id: 'contact-points-writable',
    filter: 'firestore-rules',
    requires: 'emulator',
    guarantee: 'only the converter writes contact points',
    workspace: '@holo/functions',
    file: FIRESTORE_RULES,
    find: '    match /contactPoints/{modelId} {\n      allow read: if signedIn();\n      allow write: if false;',
    replace: '    match /contactPoints/{modelId} {\n      allow read: if signedIn();\n      allow write: if signedIn();',
    expectFail: ['cannot write contact points'],
  },
  {
    id: 'sweep-cut-short',
    filter: 'contact',
    guarantee: 'the shimmer\'s band always crosses the whole model',
    workspace: '@holo/shared',
    file: 'shared/src/effects.ts',
    find: '  const period = Math.max(every, crossing * 1.05);',
    replace: '  const period = every;',
    expectFail: ['crosses the whole model even when it is slower than its period'],
  },
  {
    id: 'channels-bound-by-index',
    filter: 'effect-analysis',
    guarantee: 'an animation file is bound to the model by node name, as the app binds it',
    workspace: '@holo/converter',
    file: 'workers/converter/src/effect-analysis.ts',
    find: '        const node = byName.get(target.getName()) ?? bySanitized.get(sanitized(target.getName()));',
    replace: '        const node = model.getRoot().listNodes()[animation.getRoot().listNodes().indexOf(target)];',
    expectFail: ['finds the knee a sharp bend breaks, in the shin bone’s space'],
  },

  // --- 2026-10-07, decision 0034: effect presets from the effects studio.
  {
    id: 'preset-layer-types-whitelisted',
    filter: 'effect-presets',
    guarantee: 'the service accepts a layer type it does not know: the app skips it, the studio adds kinds freely',
    workspace: '@holo/shared',
    file: EFFECT_PRESETS,
    find: "  if (typeof type !== 'string' || !EFFECT_LAYER_TYPE.test(type)) return `${at}.type: /^[a-z0-9_]{1,32}$/`;",
    replace: "  if (typeof type !== 'string' || !['scan_band', 'glow', 'materialize', 'a'].includes(type)) return `${at}.type: unknown`;",
    expectFail: ['a layer type the service has never heard of'],
  },
  {
    id: 'preset-nonfinite-accepted',
    filter: 'effect-presets',
    guarantee: 'a preset param is never NaN or Infinity',
    workspace: '@holo/shared',
    file: EFFECT_PRESETS,
    find: "  if (typeof value === 'number') return Number.isFinite(value) ? null : 'numbers must be finite';",
    replace: "  if (typeof value === 'number') return null;",
    expectFail: ['non-finite numbers, wherever they are'],
  },
  {
    id: 'preset-size-unlimited',
    filter: 'effect-presets',
    guarantee: 'a preset definition is at most 16 KB as JSON',
    workspace: '@holo/shared',
    file: EFFECT_PRESETS,
    find: '  if (byteLength(JSON.stringify(raw)) > EFFECT_PRESET_LIMITS.maxDefinitionBytes) {',
    replace: '  if (byteLength(JSON.stringify(raw)) < 0) {',
    expectFail: ['a definition over 16 KB as JSON'],
  },
  {
    id: 'hidden-presets-served',
    filter: 'catalog-builder',
    guarantee: 'only presets the operator put in the AR UI reach the app',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '    if (doc.inUi !== true) continue;\n',
    replace: '',
    expectFail: ['serves only the presets in the app UI', 'always emits effect_presets, empty when none are in the UI'],
  },
  {
    id: 'presets-unordered',
    filter: 'catalog-builder',
    guarantee: 'effect_presets is in UI order, then name — the same bytes every build',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '  effectPresets.sort(byOrderThenName);\n',
    replace: '',
    expectFail: ['orders them by order, then name'],
  },
  {
    id: 'effect-presets-omitted-when-empty',
    filter: 'catalog-',
    guarantee: 'effect_presets is always present, empty when none (00 rule 4)',
    workspace: '@holo/functions',
    file: BUILDER,
    find: '      effect_presets: effectPresets,\n',
    replace: '      ...(effectPresets.length ? { effect_presets: effectPresets } : {}),\n',
    expectFail: ['always emits effect_presets, empty when none are in the UI', 'accepts an empty catalog'],
  },
  {
    id: 'shape-not-bumped-for-presets',
    filter: 'api-catalog',
    guarantee: 'a client holding a shape-3 ETag gets the catalog with effect_presets, not a 304',
    workspace: '@holo/functions',
    file: CATALOG_SOURCE,
    find: 'export const CATALOG_SHAPE = 4;',
    replace: 'export const CATALOG_SHAPE = 3;',
    expectFail: ['answers 200 to an ETag from before effect_presets'],
  },
  {
    id: 'preset-callables-open',
    filter: 'effect-presets',
    guarantee: 'the effect-preset callables refuse a caller who is not signed in',
    workspace: '@holo/functions',
    file: PRESET_STORE,
    find: "  if (!uid) throw new HttpsError('unauthenticated', 'Требуется вход оператора.');",
    replace: '',
    expectFail: ['refuse a caller who is not signed in'],
  },
  {
    id: 'preset-version-not-incremented',
    filter: 'effect-presets',
    requires: 'emulator',
    guarantee: "every save of a preset moves its version, so an app's cached copy is replaced",
    workspace: '@holo/functions',
    file: PRESET_STORE,
    find: '    const version = (before.version ?? 0) + 1;',
    replace: '    const version = before.version ?? 1;',
    expectFail: ['counts every save in the version'],
  },
  {
    id: 'preset-save-no-bump',
    filter: 'effect-presets',
    requires: 'emulator',
    guarantee: 'saving a preset that is in the UI moves catalog_version (03 §3.5)',
    workspace: '@holo/functions',
    file: PRESET_STORE,
    find: '    if (before.inUi === true) bumpCatalog(tx, meta, metaSnap);',
    replace: '',
    expectFail: ['counts every save in the version'],
  },
  {
    id: 'preset-ui-change-no-bump',
    filter: 'effect-presets',
    requires: 'emulator',
    guarantee: 'changing which presets are in the UI, or their order, moves catalog_version',
    workspace: '@holo/functions',
    file: PRESET_STORE,
    find: '    if (catalogChanged) bumpCatalog(tx, meta, metaSnap);',
    replace: '',
    expectFail: ['moves the catalog when the shown set or its order changes'],
  },
  {
    id: 'hidden-preset-reorder-bumps',
    filter: 'effect-presets',
    requires: 'emulator',
    guarantee: 'reordering a preset that is not shown does not move catalog_version',
    workspace: '@holo/functions',
    file: PRESET_STORE,
    find: '(item.in_ui && oldOrder !== item.order)',
    replace: '(oldOrder !== item.order)',
    expectFail: ['moves the catalog when the shown set or its order changes, and only then'],
  },
  {
    id: 'effect-presets-writable',
    filter: 'firestore-rules',
    requires: 'emulator',
    guarantee: 'only the callables write an effect preset',
    workspace: '@holo/functions',
    file: FIRESTORE_RULES,
    find: '    match /effectPresets/{presetId} {\n      allow read: if signedIn();\n      allow write: if false;',
    replace: '    match /effectPresets/{presetId} {\n      allow read: if signedIn();\n      allow write: if signedIn();',
    expectFail: ['cannot write effect presets'],
  },
];

function runSuite(workspace, filter, env) {
  try {
    const stdout = execFileSync(
      'npm',
      [
        'run',
        '--silent',
        'test',
        '--workspace',
        workspace,
        '--',
        '--reporter=json',
        ...(filter ? [filter] : []),
      ],
      {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, ...(env ?? {}) },
      },
    );
    return parseReport(stdout);
  } catch (error) {
    if (error.stdout) return parseReport(error.stdout);
    throw error;
  }
}

/**
 * The suites a mutation can go red in.
 *
 * Running everything for every mutation is honest and, once Blender is in the
 * loop, unusably slow: the converter's integration tests start Blender nine
 * times. Naming the file keeps a mutation's run proportional to what it can
 * possibly break — and the baseline is checked with the same filter, so a
 * mutation cannot pass by being run against a suite that was already red.
 */
function filterFor(mutation) {
  return mutation.filter ?? null;
}

function parseReport(stdout) {
  const start = stdout.indexOf('{');
  const end = stdout.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error(`Could not find a JSON report in vitest output:\n${stdout.slice(0, 4000)}`);
  }
  const report = JSON.parse(stdout.slice(start, end + 1));
  const failed = [];
  const passed = [];
  for (const suite of report.testResults ?? []) {
    for (const assertion of suite.assertionResults ?? []) {
      const name = assertion.fullName ?? assertion.title;
      (assertion.status === 'failed' ? failed : passed).push(name);
    }
  }
  return { failed, passed, total: failed.length + passed.length };
}

/**
 * Where an in-flight mutation is recorded, so that the working tree is never
 * left broken and never *read* while it is broken.
 *
 * `finally` restores the file on any normal exit and a signal handler covers
 * Ctrl-C, but neither survives SIGKILL — a timed-out run once left a mutation
 * behind, and the only symptom was the next run failing its baseline in a file
 * nobody had touched.
 *
 * Worse happened later: a run was still going when something else committed,
 * and the commit captured a mutated file. The suite was green, the tree looked
 * fine, and the bug rode into history — missing textures silently stopped being
 * detected. Hence the pid: while the writing process is alive, this file means
 * "the tree is not the tree", and `--check` says so to anything that asks.
 */
const JOURNAL = resolve(ROOT, '.red-proof-inflight.json');

function readJournal() {
  if (!existsSync(JOURNAL)) return null;
  try {
    return JSON.parse(readFileSync(JOURNAL, 'utf8'));
  } catch {
    return null;
  }
}

/** True when the process that wrote the journal is still running. */
function journalIsLive(entry) {
  if (!entry?.pid || entry.pid === process.pid) return false;
  try {
    // Signal 0 tests for existence without delivering anything.
    process.kill(entry.pid, 0);
    return true;
  } catch {
    return false;
  }
}

function restoreFromJournal() {
  const entry = readJournal();
  if (!entry) return false;

  if (journalIsLive(entry)) {
    console.error(
      `Another red-proof run (pid ${entry.pid}) is mutating ${entry.file} right now.\n` +
        'Two runs would restore each other\'s files. Wait for it, or kill it and run again.',
    );
    process.exit(1);
  }

  writeFileSync(resolve(ROOT, entry.file), entry.original);
  rmSync(JOURNAL, { force: true });
  console.log(`Restored ${entry.file}, left mutated by an interrupted run (${entry.id}).\n`);
  return true;
}

/**
 * `--check`: exit non-zero while a mutation is applied.
 *
 * Meant for a pre-commit hook. A commit taken mid-run captures broken code
 * that no test will complain about afterwards, because the file is restored a
 * second later.
 */
function checkNotMutating() {
  const entry = readJournal();
  if (!entry) return 0;

  if (journalIsLive(entry)) {
    console.error(
      `red-proof is running (pid ${entry.pid}) and ${entry.file} is currently mutated.\n` +
        'Committing now would capture broken code. Wait for it to finish.',
    );
    return 1;
  }

  console.error(
    `A previous red-proof run left ${entry.file} mutated.\n` +
      'Run `npm run red-proof -- --restore` first.',
  );
  return 1;
}

let inFlight = null;

function restoreInFlight() {
  if (!inFlight) return;
  writeFileSync(resolve(ROOT, inFlight.file), inFlight.original);
  rmSync(JOURNAL, { force: true });
  inFlight = null;
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    restoreInFlight();
    process.exit(130);
  });
}

function withMutation(mutation, fn) {
  const path = resolve(ROOT, mutation.file);
  const original = readFileSync(path, 'utf8');
  const occurrences = original.split(mutation.find).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `[${mutation.id}] the target text appears ${occurrences} times in ${mutation.file}; it must appear exactly once.`,
    );
  }

  inFlight = { id: mutation.id, file: mutation.file, original, pid: process.pid };
  writeFileSync(JOURNAL, JSON.stringify(inFlight));
  writeFileSync(path, original.replace(mutation.find, mutation.replace));

  try {
    return fn();
  } finally {
    restoreInFlight();
  }
}

async function main() {
  const args = process.argv.slice(2);

  // Answers for a hook, before anything is touched.
  if (args.includes('--check')) process.exit(checkNotMutating());

  // Before anything else: a previous run may have been killed mid-mutation.
  restoreFromJournal();

  if (args.includes('--restore')) return;

  if (args.includes('--list')) {
    for (const m of MUTATIONS) console.log(`${m.id.padEnd(32)} ${m.guarantee}`);
    return;
  }

  let selected = args.length > 0 ? MUTATIONS.filter((m) => args.includes(m.id)) : MUTATIONS;

  if (selected.some((m) => m.requires === 'emulator') && !(await emulatorRunning())) {
    const skipped = selected.filter((m) => m.requires === 'emulator');
    selected = selected.filter((m) => m.requires !== 'emulator');
    console.log('Firestore emulator is not running; skipping rules mutations:');
    for (const m of skipped) console.log(`  skip ${m.id}`);
    console.log("Start it with 'npm run dev' to prove these too.\n");
  }
  if (selected.length === 0) {
    console.error(`No mutation matched ${args.join(', ')}. Try --list.`);
    process.exit(1);
  }

  // A mutation proves nothing if the suite was not green to begin with.
  const baselines = new Map();
  for (const mutation of selected) {
    const key = `${mutation.workspace}::${filterFor(mutation) ?? ''}`;
    if (baselines.has(key)) continue;
    const baseline = runSuite(mutation.workspace, filterFor(mutation), mutation.env);
    if (baseline.failed.length > 0) {
      console.error(`${key} is not green before mutating:`);
      for (const name of baseline.failed) console.error(`  - ${name}`);
      process.exit(1);
    }
    baselines.set(key, baseline);
    console.log(`baseline ${key}: ${baseline.total} tests green`);
  }
  console.log('');

  const problems = [];

  for (const mutation of selected) {
    const result = withMutation(mutation, () =>
      runSuite(mutation.workspace, filterFor(mutation), mutation.env),
    );

    const unmatched = mutation.expectFail.filter(
      (needle) => !result.failed.some((name) => name.includes(needle)),
    );

    if (result.failed.length === 0) {
      problems.push(`${mutation.id}: the suite stayed green — this guarantee is not covered.`);
      console.log(`  FAIL ${mutation.id.padEnd(32)} suite stayed green`);
    } else if (unmatched.length > 0) {
      problems.push(
        `${mutation.id}: expected these tests to fail but they did not:\n    ${unmatched.join('\n    ')}\n  actually failed:\n    ${result.failed.join('\n    ')}`,
      );
      console.log(`  FAIL ${mutation.id.padEnd(32)} wrong tests went red`);
    } else {
      console.log(
        `  ok   ${mutation.id.padEnd(32)} ${result.failed.length} red — ${mutation.guarantee}`,
      );
    }
  }

  console.log('');
  if (problems.length > 0) {
    console.error('Red-proof failed:\n');
    for (const problem of problems) console.error(`  ${problem}\n`);
    process.exit(1);
  }
  console.log(`All ${selected.length} guarantees were shown red on broken input.`);
}

await main();
