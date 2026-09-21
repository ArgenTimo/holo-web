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
 *
 * A mutation that leaves the suite green is itself a failure: it means the
 * guarantee is not covered.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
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
const INTAKE_STORE = 'functions/src/lib/intake-store.ts';
const DRAFT_PATHS = 'functions/src/lib/draft-paths.ts';
const VALIDATION = 'functions/src/lib/validation.ts';
const GLTF_METADATA = 'functions/src/lib/gltf-metadata.ts';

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
    find: "      res.set('Cache-Control', NO_CACHE).json(body);",
    replace: '      res.json(body);',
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
    file: DRAFT_PATHS,
    find: '  return isSourceFormat(extension);',
    replace: '  return true;',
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
    workspace: '@holo/functions',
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
    workspace: '@holo/functions',
    file: VALIDATION,
    find: "          'BONES_EXTRA',\n          'warn',",
    replace: "          'BONES_EXTRA',\n          'error',",
    expectFail: ['warns, and does not block'],
  },
  {
    id: 'no-skin-unchecked',
    guarantee: 'a model without a skinned mesh is refused (04 §4.4)',
    workspace: '@holo/functions',
    file: VALIDATION,
    find: "  if (kind === 'models' && !glb.hasSkin) {",
    replace: '  if (false) {',
    expectFail: ['fires on a model with no skinned mesh'],
  },
  {
    id: 'textures-missing-as-parse-failure',
    guarantee: 'an unpacked texture is named, not reported as a broken file (11 §11.6)',
    workspace: '@holo/functions',
    file: GLTF_METADATA,
    find: '  const externalTextures = unembeddedImages(bytes);',
    replace: '  const externalTextures: string[] = [];',
    expectFail: [
      'names the texture file a GLB points at but does not carry',
      'fires when the GLB points at a texture file it does not carry',
    ],
  },
  {
    id: 'durations-keep-float-noise',
    guarantee: 'a clip duration does not carry float32 noise onto the wire',
    workspace: '@holo/functions',
    file: GLTF_METADATA,
    find: '  return Math.round(seconds * 1000) / 1000;',
    replace: '  return seconds;',
    expectFail: ['rounds a duration to milliseconds', 'reads clip names and durations'],
  },
  {
    id: 'publish-ignores-validation-errors',
    guarantee: 'publishing is refused while validation is in error (04 §4.5)',
    workspace: '@holo/functions',
    file: VALIDATION,
    find: "  if (input.validation.status === 'error') {",
    replace: '  if (false) {',
    expectFail: ['blocks on an error'],
  },
  {
    id: 'publish-blockers-first-only',
    guarantee: 'every unmet requirement is reported at once (06 §6.3)',
    workspace: '@holo/functions',
    file: VALIDATION,
    find: '  return blockers;\n}\n\nexport function canPublish',
    replace: '  return blockers.slice(0, 1);\n}\n\nexport function canPublish',
    expectFail: ['reports every unmet requirement together', 'names every missing format'],
  },
  {
    id: 'command-uniqueness-unchecked',
    guarantee: 'no two published animations on a rig share a command (03 §3.5)',
    workspace: '@holo/functions',
    file: VALIDATION,
    find: '      if (holder !== undefined && holder !== input.entityId) {',
    replace: '      if (false) {',
    expectFail: ['blocks when another published animation on the rig holds the command'],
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
];

function runSuite(workspace) {
  try {
    const stdout = execFileSync(
      'npm',
      ['run', '--silent', 'test', '--workspace', workspace, '--', '--reporter=json'],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 },
    );
    return parseReport(stdout);
  } catch (error) {
    if (error.stdout) return parseReport(error.stdout);
    throw error;
  }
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

function withMutation(mutation, fn) {
  const path = resolve(ROOT, mutation.file);
  const original = readFileSync(path, 'utf8');
  const occurrences = original.split(mutation.find).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `[${mutation.id}] the target text appears ${occurrences} times in ${mutation.file}; it must appear exactly once.`,
    );
  }
  writeFileSync(path, original.replace(mutation.find, mutation.replace));
  try {
    return fn();
  } finally {
    writeFileSync(path, original);
  }
}

async function main() {
  const args = process.argv.slice(2);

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
  const workspaces = [...new Set(selected.map((m) => m.workspace))];
  for (const workspace of workspaces) {
    const baseline = runSuite(workspace);
    if (baseline.failed.length > 0) {
      console.error(`${workspace} is not green before mutating:`);
      for (const name of baseline.failed) console.error(`  - ${name}`);
      process.exit(1);
    }
    console.log(`baseline ${workspace}: ${baseline.total} tests green`);
  }
  console.log('');

  const problems = [];

  for (const mutation of selected) {
    const result = withMutation(mutation, () => runSuite(mutation.workspace));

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
