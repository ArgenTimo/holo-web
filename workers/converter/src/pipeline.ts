/**
 * What the worker does with a claimed job (11 §11.3, §11.4, §11.7).
 *
 * The shape is the same for all three modes: produce a canonical GLB, derive
 * every output format from it, read metadata from it, validate, and write the
 * draft record — but only if this upload is still the current one (03 §3.4).
 */

import { execFile } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { Timestamp, type Firestore } from 'firebase-admin/firestore';

import {
  TIER_PX,
  outputFilename,
  recheckBones,
  tierFilename,
  validateContent,
  type AnimationDoc,
  type ConversionJobDoc,
  type EntityKind,
  type FileRef,
  type JobStageId,
  type ModelDoc,
  type QualityTier,
  type RigDoc,
  type RuntimeFormat,
  type Validation,
  type ValidationCode,
} from '@holo/shared';

import { chooseRig, extractEmbeddedClips, type RigChoice } from './adopt';

import { describeBlenderFailure, runBlender, type BlenderRun } from './blender';
import { mergeDuplicateClip } from './clip-dedup';
import { clipHashesOfGlb } from './clip-hash';
import type { ConverterConfig } from './config';
import { inspectGlb, toAnimationMetadata, toModelMetadata } from './gltf-metadata';
import { CONTENT_TYPES, downloadToFile, readStoredBytes, uploadFile } from './storage';
import { ZipContentError, extractArchive, withWorkspace, zipDirectory } from './workspace';

export interface JobFailure {
  code: ValidationCode;
  message: string;
  retryable: boolean;
}

export interface JobSuccess {
  blenderVersion: string | null;
  log: { stdout: string; stderr: string } | null;
  /** Hidden objects left out of the canonical GLB (11 §11.3). */
  droppedObjects?: { name: string; type: string; reason: string }[] | null;
}

export type JobResult = { ok: true; details: JobSuccess } | { ok: false; failure: JobFailure; details: JobSuccess };

function collectionFor(kind: EntityKind): string {
  return kind === 'models' ? 'models' : 'animations';
}

function canonicalFilename(kind: EntityKind): string {
  return kind === 'models' ? 'model.glb' : 'animation.glb';
}


function draftPath(job: ConversionJobDoc, filename: string): string {
  return `drafts/${job.entityType}/${job.entityId}/${job.uploadId}/${filename}`;
}

function toFileRef(uploaded: { path: string; sizeBytes: number; contentHash: string }, now: Timestamp): FileRef {
  return { ...uploaded, uploadedAt: now };
}

function logOf(run: BlenderRun): { stdout: string; stderr: string } {
  // The Python traceback says which call failed. Without it the job log has
  // Blender's one-line message and nothing to locate it by.
  const traceback = run.result?.['traceback'];
  const stderr =
    typeof traceback === 'string' && traceback !== ''
      ? `${run.stderr}\n--- python traceback ---\n${traceback}`
      : run.stderr;
  return { stdout: run.stdout, stderr };
}

export interface PipelineDeps {
  db: Firestore;
  config: ConverterConfig;
  /** Told as the job enters each stage, for the console's progress bars. */
  stage?: (id: JobStageId) => Promise<void>;
}

async function enter(deps: PipelineDeps, id: JobStageId): Promise<void> {
  // A progress write that fails must not fail the job.
  await deps.stage?.(id).catch((error: unknown) => console.warn(`[converter] прогресс не записан (${id})`, error));
}

/**
 * Produces every requested output format from a canonical GLB.
 *
 * `glb` is not re-exported: the canonical *is* the `glb` output, one path and
 * one hash with two roles (11 §11.3).
 */
async function produceOutputs(
  deps: PipelineDeps,
  job: ConversionJobDoc,
  canonicalLocal: string,
  canonicalRef: FileRef,
  workDir: string,
  now: Timestamp,
): Promise<{ outputs: Record<string, FileRef>; run: BlenderRun | null; failure?: JobFailure }> {
  const outputs: Record<string, FileRef> = {};
  let lastRun: BlenderRun | null = null;

  for (const format of job.targetFormats) {
    if (format === 'glb') {
      outputs['glb'] = canonicalRef;
      continue;
    }

    // Every output is derived from the canonical GLB, so its absence here is a
    // bug in this file, not bad input. Say so with the directory listing
    // rather than letting Blender report "Please select a file".
    try {
      await stat(canonicalLocal);
    } catch {
      const listing = await readdir(workDir).catch(() => ['<unreadable>']);
      throw new Error(
        `canonical GLB missing before producing ${format}: ${canonicalLocal}; ` +
          `${workDir} contains [${listing.join(', ')}]`,
      );
    }

    await enter(deps, `format:${format}`);
    const localPath = join(workDir, outputFilename(job.entityType, format));
    // obj is written into a directory — the .obj, its .mtl and the textures —
    // and packed into `localPath` below; the others are one file each.
    const exportPath = format === 'obj' ? join(workDir, 'obj-export') : localPath;
    const run = await runBlender({
      blenderBin: deps.config.blenderBin,
      scriptsDir: deps.config.blenderScriptsDir,
      script: format === 'usdz' ? 'export_usdz.py' : 'export_format.py',
      params: { input_path: canonicalLocal, output_path: exportPath, format },
      timeoutS: deps.config.timeoutS,
    });
    lastRun = run;

    if (!run.ok) {
      return {
        outputs,
        run,
        failure: {
          code: 'CONVERSION_FAILED',
          message: `Не удалось получить формат ${format}: ${describeBlenderFailure(run)}`,
          retryable: run.timedOut || run.result === null,
        },
      };
    }

    if (format === 'obj') await zipDirectory(exportPath, localPath);

    const uploaded = await uploadFile(
      localPath,
      draftPath(job, outputFilename(job.entityType, format)),
      CONTENT_TYPES[format] ?? 'application/octet-stream',
    );
    outputs[format] = toFileRef(uploaded, now);
  }

  return { outputs, run: lastRun };
}

/**
 * Quality tiers of a model (decision 0038): the canonical GLB with its textures downscaled — only the images change
 * (python/texture_tiers.py). Tiers larger than the original are not made. A failure here does not fail the job: the
 * model stays publishable in its original quality, and the reason is logged.
 */
async function produceTiers(
  deps: PipelineDeps,
  job: ConversionJobDoc,
  canonicalLocal: string,
  workDir: string,
  now: Timestamp,
): Promise<{ tiers: Partial<Record<QualityTier, FileRef>>; maxPx: number | null }> {
  const wanted = deps.config.qualityTiers;
  if (job.entityType !== 'models' || wanted.length === 0) return { tiers: {}, maxPx: null };
  await enter(deps, 'tiers');
  const outDir = join(workDir, 'tiers');
  const res = await new Promise<{ ok: boolean; max_px?: number; tiers?: { px: number; path: string }[]; error?: string }>((done) => {
    execFile(
      deps.config.pythonBin,
      [join(deps.config.pythonScriptsDir, 'texture_tiers.py'), canonicalLocal, outDir, ...wanted.map((t) => String(TIER_PX[t]))],
      { timeout: deps.config.timeoutS * 1000, maxBuffer: 1 << 20 },
      (error, stdout) => {
        try { done(JSON.parse(String(stdout).trim().split('\n').pop() ?? '{}')); }
        catch { done({ ok: false, error: error ? String(error.message) : 'no output' }); }
      },
    );
  });
  if (!res.ok) {
    console.warn(`[converter] ${job.id}: уровни качества не сделаны — ${res.error}`);
    return { tiers: {}, maxPx: null };
  }
  const tiers: Partial<Record<QualityTier, FileRef>> = {};
  for (const tier of wanted) {
    const made = res.tiers?.find((t) => t.px === TIER_PX[tier]);
    if (!made) continue;
    const uploaded = await uploadFile(made.path, draftPath(job, tierFilename(tier)), 'model/gltf-binary');
    tiers[tier] = toFileRef(uploaded, now);
  }
  return { tiers, maxPx: res.max_px ?? null };
}

/**
 * Writes the result onto the draft — and only if this upload is still the one
 * the record points at (03 §3.4).
 */
async function writeDraft(
  db: Firestore,
  job: ConversionJobDoc,
  fields: Record<string, unknown>,
  adopt: RigChoice['adopt'] = null,
  fileBones: readonly string[] | null = null,
): Promise<boolean> {
  const ref = db.collection(collectionFor(job.entityType)).doc(job.entityId);

  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return false;
    if (snapshot.get('currentUploadId') !== job.uploadId) return false;

    const update = { ...fields };
    const currentRigId = (snapshot.get('rigId') as string | null) ?? null;
    if (adopt && currentRigId === null) {
      // The rig the file's skeleton is (adopt.ts), made here if it is new, so
      // it exists only if this draft is written.
      if (adopt.created) tx.set(db.collection('rigs').doc(adopt.rigId), adopt.created);
      update['rigId'] = adopt.rigId;
    } else if (adopt && currentRigId !== null) {
      // The operator chose a rig while this job ran: theirs stands, and the
      // bones are checked against it rather than the one chosen here.
      const theirs = await tx.get(db.collection('rigs').doc(currentRigId));
      update['validation'] = recheckBones(
        update['validation'] as Validation,
        job.entityType,
        theirs.exists ? ({ ...(theirs.data() as RigDoc), id: theirs.id }) : null,
        fileBones,
        Timestamp.now(),
      );
    }

    tx.update(ref, { ...update, updatedAt: Timestamp.now() });
    return true;
  });
}

async function finishWithCanonical(
  deps: PipelineDeps,
  job: ConversionJobDoc,
  canonicalLocal: string,
  workDir: string,
  missingTextures: string[],
  normalizeRun: BlenderRun | null,
): Promise<JobResult> {
  const now = Timestamp.now();
  const blenderVersion =
    (normalizeRun?.result?.['blender_version'] as string | undefined) ?? null;
  const droppedObjects = Array.isArray(normalizeRun?.result?.['dropped_objects'])
    ? (normalizeRun.result['dropped_objects'] as JobSuccess['droppedObjects'])
    : null;

  await enter(deps, 'upload');
  const canonicalUploaded = await uploadFile(
    canonicalLocal,
    draftPath(job, canonicalFilename(job.entityType)),
    CONTENT_TYPES['glb'] as string,
  );
  const canonicalRef = toFileRef(canonicalUploaded, now);

  // A clip another model already carried: no second record (decision 0032),
  // and no formats produced for a copy.
  if (job.mode === 'extract_clip' && job.entityType === 'animations') {
    const merged = await mergeDuplicateClip(deps.db, job, canonicalRef.contentHash);
    if (merged) {
      console.log(
        `[converter] ${job.id}: клип «${job.clipName}» уже есть (${merged.keptId}) — дубль не создан, анимация привязана к модели ${merged.modelId ?? '—'}`,
      );
      return { ok: true, details: { blenderVersion, log: null, droppedObjects: null } };
    }
  }

  const produced = await produceOutputs(deps, job, canonicalLocal, canonicalRef, workDir, now);
  if (produced.failure) {
    return {
      ok: false,
      failure: produced.failure,
      details: { blenderVersion, log: produced.run ? logOf(produced.run) : null },
    };
  }

  const tiered = job.mode === 'extract_clip' ? { tiers: {}, maxPx: null } : await produceTiers(deps, job, canonicalLocal, workDir, now);

  await enter(deps, 'inspect');
  const bytes = await readStoredBytes(canonicalRef.path);
  const inspection = await inspectGlb(bytes);
  // Clips by content (decision 0032): a model's, to skip the ones the library
  // has; an uploaded animation's, to find it is one already there. An
  // extracted clip keeps the hash its model's file gave it.
  const hashes = job.mode === 'normalize' && inspection.ok ? await clipHashesOfGlb(bytes) : new Map<string, string>();

  const entitySnapshot = await deps.db
    .collection(collectionFor(job.entityType))
    .doc(job.entityId)
    .get();
  // A new upload may bring a skeleton the service already knows, or a new one
  // (adopt.ts). Re-derived outputs and extracted clips keep the rig they have.
  const { rig, adopt } = await chooseRig(
    deps.db,
    job.entityType,
    (entitySnapshot.get('name') as string | undefined) ?? job.entityId,
    (entitySnapshot.get('rigId') as string | null) ?? null,
    job.mode === 'normalize' && inspection.ok ? inspection.inspection : null,
  );

  const validation = validateContent(
    {
      kind: job.entityType,
      rig,
      inspection,
      missingTextures,
      droppedTextures: Array.isArray(normalizeRun?.result?.['dropped_textures'])
        ? [
            ...new Set(
              (normalizeRun.result['dropped_textures'] as { image: string }[]).map((entry) => entry.image),
            ),
          ]
        : [],
    },
    now,
  );

  const scaleResult = normalizeRun?.result?.['scale'] as
    | { factor: number; reason: string | null; height_before_m: number | null }
    | undefined;
  const metadata = inspection.ok
    ? job.entityType === 'models'
      ? {
          ...toModelMetadata(inspection.inspection),
          // Only a new conversion knows; re-derived outputs keep the canonical
          // GLB and say nothing new about its scale.
          ...(scaleResult
            ? {
                scale: {
                  factor: scaleResult.factor,
                  reason: scaleResult.reason,
                  heightBeforeM: scaleResult.height_before_m,
                },
              }
            : {}),
        }
      : toAnimationMetadata(inspection.inspection)
    : null;

  const extra: Record<string, unknown> = {};
  let finalValidation = validation;
  if (job.mode === 'normalize' && job.entityType === 'animations') {
    const hash = hashes.values().next().value ?? null;
    extra['clipHash'] = hash;
    extra['duplicateOf'] = null;
    if (hash) {
      const same = await deps.db.collection('animations').where('clipHash', '==', hash).get();
      const original = same.docs.find((doc) => doc.id !== job.entityId && !doc.get('duplicateOf'));
      if (original) {
        extra['duplicateOf'] = original.id;
        finalValidation = {
          status: 'error',
          issues: [
            {
              code: 'DUPLICATE',
              severity: 'error',
              message: `Эта анимация уже есть: «${original.get('name') as string}» (${original.id}) — тот же клип, байт в байт. Удалите эту запись.`,
            },
            ...validation.issues,
          ],
          checkedAt: validation.checkedAt,
        };
      }
    }
  }

  const written = await writeDraft(
    deps.db,
    job,
    {
      'draftFiles.canonical': canonicalRef,
      'draftFiles.outputs': produced.outputs,
      ...(job.entityType === 'models'
        ? { 'draftFiles.tiers': tiered.tiers, ...(tiered.maxPx ? { 'draftFiles.textureMaxPx': tiered.maxPx } : {}) }
        : {}),
      metadata,
      validation: finalValidation,
      ...extra,
    },
    adopt,
    inspection.ok ? inspection.inspection.boneNames : null,
  );

  if (written && adopt) {
    console.log(
      `[converter] ${job.id}: риг ${adopt.created ? 'создан из скелета' : 'опознан по костям'} — ${rig?.name} (${adopt.rigId})`,
    );
  }

  // 11 §11.7: a model's embedded clips become animations on its rig — only on
  // a new upload of the model, never on a re-export of its outputs.
  if (written && job.mode === 'normalize' && job.entityType === 'models' && inspection.ok) {
    // Read back: the operator may have picked a rig while this job ran.
    const after = await deps.db.collection('models').doc(job.entityId).get();
    const finalRigId = (after.get('rigId') as string | null) ?? null;
    await enter(deps, 'clips');
    const queued = await extractEmbeddedClips(
      deps.db,
      { id: job.entityId, rigId: finalRigId, canonicalPath: canonicalRef.path },
      inspection.inspection.clips.map((clip) => clip.name),
      deps.config.outputFormats,
      hashes,
    );
    if (queued > 0) console.log(`[converter] ${job.id}: встроенных клипов в анимации: ${queued}`);
  }

  const log = normalizeRun ? logOf(normalizeRun) : null;

  if (!written) {
    // Not a failure of the job: a newer upload took over while this one ran,
    // and the newer one has a job of its own (03 §3.4).
    console.log(`[converter] ${job.id}: upload ${job.uploadId} superseded; wrote nothing`);
  }

  return { ok: true, details: { blenderVersion, log, droppedObjects } };
}

/** `.blend`, `.fbx`, … -> canonical GLB -> outputs (11 §11.3). */
export async function runNormalizeJob(
  deps: PipelineDeps,
  job: ConversionJobDoc,
): Promise<JobResult> {
  return withWorkspace(async (dir) => {
    const sourceLocal = join(dir, `source.${job.sourceFormat}`);
    await enter(deps, 'download');
    await downloadToFile(job.sourcePath, sourceLocal);

    let modelPath = sourceLocal;
    let modelExtension: string = job.sourceFormat;
    // Where an unresolved texture is looked for by file name (11 §11.6).
    let searchRoot = dir;

    // What the operator chose for this record: which asset of an archive,
    // and what height (normalize.py). Read now, not when the job was queued,
    // so a reconversion after changing either uses the new value.
    const record = (
      await deps.db.collection(collectionFor(job.entityType)).doc(job.entityId).get()
    ).data() as (ModelDoc | AnimationDoc) | undefined;

    if (job.sourceFormat === 'zip' || job.sourceFormat === 'rar' || job.sourceFormat === '7z') {
      const unpackDir = join(dir, 'unpacked');
      await enter(deps, 'unpack');
      try {
        const archive = await extractArchive(
          sourceLocal,
          job.sourceFormat,
          unpackDir,
          record?.archiveEntry ?? null,
        );
        modelPath = archive.modelPath;
        modelExtension = archive.modelExtension;
        searchRoot = unpackDir;
        if (archive.groups.length > 1) {
          console.log(
            `[converter] ${job.id}: из архива взят «${modelPath.slice(unpackDir.length + 1)}»; ` +
              `в нём ещё: ${archive.groups.map((g) => g.name).join(', ')}`,
          );
        }
      } catch (error) {
        if (error instanceof ZipContentError) {
          return {
            ok: false,
            // A zip with two models will have two models next time too.
            failure: { code: error.code, message: error.message, retryable: false },
            details: { blenderVersion: null, log: null },
          };
        }
        throw error;
      }
    }

    const canonicalLocal = join(dir, canonicalFilename(job.entityType));
    await enter(deps, 'normalize');
    const run = await runBlender({
      blenderBin: deps.config.blenderBin,
      scriptsDir: deps.config.blenderScriptsDir,
      script: 'normalize.py',
      params: {
        input_path: modelPath,
        input_extension: modelExtension,
        output_path: canonicalLocal,
        mode: job.entityType === 'models' ? 'model' : 'animation',
        search_root: searchRoot,
        // A clip called only "mixamo.com" is named after the record instead.
        display_name: record?.name ?? null,
        target_height_m: record?.targetHeightM ?? null,
        keep_file_scale: record?.keepFileScale === true,
        // «Добавить базовый риг» (autorig.py): models without a skeleton only.
        auto_rig: job.entityType === 'models' && (record as ModelDoc | undefined)?.autoRig === true,
      },
      timeoutS: deps.config.timeoutS,
    });

    if (!run.ok) {
      return {
        ok: false,
        failure: {
          code: 'CONVERSION_FAILED',
          message: describeBlenderFailure(run),
          // A timeout or a vanished result may go differently next time; a
          // file Blender refused to read will not.
          retryable: run.timedOut || run.result === null,
        },
        details: {
          blenderVersion: (run.result?.['blender_version'] as string | undefined) ?? null,
          log: logOf(run),
        },
      };
    }

    const missingTextures = Array.isArray(run.result?.['missing_images'])
      ? (run.result['missing_images'] as string[])
      : [];

    return finishWithCanonical(deps, job, canonicalLocal, dir, missingTextures, run);
  });
}

/** Re-derives the output formats from the stored canonical GLB (11 §11.4). */
export async function runRegenerateJob(
  deps: PipelineDeps,
  job: ConversionJobDoc,
): Promise<JobResult> {
  return withWorkspace(async (dir) => {
    const canonicalLocal = join(dir, canonicalFilename(job.entityType));
    await enter(deps, 'download');
    await downloadToFile(job.sourcePath, canonicalLocal);

    return finishWithCanonical(deps, job, canonicalLocal, dir, [], null);
  });
}

/** One clip of a model's canonical GLB becomes an animation's own GLB (11 §11.7). */
export async function runExtractClipJob(
  deps: PipelineDeps,
  job: ConversionJobDoc,
): Promise<JobResult> {
  return withWorkspace(async (dir) => {
    const sourceLocal = join(dir, 'source.glb');
    await enter(deps, 'download');
    await downloadToFile(job.sourcePath, sourceLocal);

    const canonicalLocal = join(dir, canonicalFilename(job.entityType));
    await enter(deps, 'extract');
    const run = await runBlender({
      blenderBin: deps.config.blenderBin,
      scriptsDir: deps.config.blenderScriptsDir,
      script: 'extract_clip.py',
      params: {
        input_path: sourceLocal,
        output_path: canonicalLocal,
        clip_name: job.clipName,
      },
      timeoutS: deps.config.timeoutS,
    });

    if (!run.ok) {
      const available = run.result?.['available_clips'];
      return {
        ok: false,
        failure: {
          code: 'NO_CLIPS',
          message: `Не удалось извлечь клип «${job.clipName}»${
            Array.isArray(available) ? `. В файле есть: ${(available as string[]).join(', ')}` : ''
          }. ${describeBlenderFailure(run)}`,
          // A clip that is not in the file will not be there next time.
          retryable: run.timedOut || run.result === null,
        },
        details: {
          blenderVersion: (run.result?.['blender_version'] as string | undefined) ?? null,
          log: logOf(run),
        },
      };
    }

    return finishWithCanonical(deps, job, canonicalLocal, dir, [], run);
  });
}

export async function runJob(deps: PipelineDeps, job: ConversionJobDoc): Promise<JobResult> {
  switch (job.mode) {
    case 'normalize':
      return runNormalizeJob(deps, job);
    case 'regenerate_outputs':
      return runRegenerateJob(deps, job);
    case 'extract_clip':
      return runExtractClipJob(deps, job);
  }
}
