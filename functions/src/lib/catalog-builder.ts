/**
 * Builds the catalog response (05 §5.2).
 *
 * This is the single place where the service's internal `camelCase` documents
 * become the `snake_case` wire contract, and the only place that decides what
 * the phone is allowed to see. It is a pure function of its input so the whole
 * contract can be tested without Firestore, Storage or a network.
 *
 * What it guarantees, and what the tests check:
 *   - only `published` entities appear;
 *   - `.blend` never appears in `files` (00 rule 1);
 *   - every URL comes from the `FileUrlStrategy`, never from a Storage path
 *     and never containing `localhost` (00 rule 3);
 *   - `unlocked_by` is present on every model, always (01 §1.5);
 *   - a published entry that cannot be represented is dropped and reported,
 *     never emitted half-built.
 */

import {
  MANIFEST_VERSION,
  RUNTIME_FORMATS,
  approvedAnimationsFor,
  APP_EFFECT_SETTINGS,
  EFFECTS,
  HOLO_STYLE,
  glitchSettings,
  type EffectTrackDoc,
  type ContactPointsDoc,
  type CatalogModelEffect,
  type AnimationDoc,
  type Catalog,
  type CatalogAnimation,
  QUALITY_TIERS,
  TIER_PX,
  type CatalogFile,
  type CatalogImage,
  type CatalogModel,
  type CatalogRig,
  type EntityKind,
  type FileRef,
  type FileSet,
  type ModelDoc,
  type RigDoc,
  type RuntimeFormat,
  type AnimationReviewDoc,
  type CatalogEffectPreset,
  type EffectPresetDoc,
  type TimestampLike,
  checkEffectDefinition,
} from '@holo/shared';

import type { FileUrlStrategy } from './file-url-strategy';

export interface CatalogBuilderInput {
  catalogVersion: number;
  generatedAt: Date;
  rigs: RigDoc[];
  models: ModelDoc[];
  animations: AnimationDoc[];
  /** Operator verdicts per model and animation (decision 0026). */
  reviews?: AnimationReviewDoc[];
  /** What the converter found per model × animation (decision 0027). */
  effectTracks?: EffectTrackDoc[];
  /** The models' contact points (decision 0028). */
  contactPoints?: ContactPointsDoc[];
  /** Effect presets; only those in the UI are served (decision 0034). */
  effectPresets?: EffectPresetDoc[];
  fileUrls: FileUrlStrategy;
  /**
   * `?format=` (05 §5.2). When set, every entry carries only this format and
   * entries without a file in it are excluded — not reported as skipped, since
   * being absent from a filtered view is the requested behaviour, not a fault.
   */
  format?: RuntimeFormat;
}

/**
 * An entity that claims to be published but cannot be turned into an entry.
 *
 * This is an invariant violation (03 §3.5), not a client error. Dropping it
 * keeps the catalog servable for every other entry; reporting it is what stops
 * the drop from being silent.
 */
export interface SkippedEntry {
  kind: EntityKind | 'effectPresets';
  id: string;
  reason: string;
}

export interface CatalogBuildResult {
  catalog: Catalog;
  skipped: SkippedEntry[];
}

/**
 * Second-precision ISO-8601 in UTC, matching the examples in 05 §5.2
 * (`"2026-09-21T13:50:02Z"`). Millisecond precision would be meaningless here
 * and would make every documented example wrong.
 */
export function toIsoSeconds(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

function timestampToIso(ts: TimestampLike): string {
  return toIsoSeconds(ts.toDate());
}

/**
 * Runtime files, in a fixed order.
 *
 * Only `files.outputs` is read. The source — `.blend`, `.fbx`, whatever it was
 * — lives in `files.source` and is structurally unreachable from here, so no
 * filter has to remember to exclude it (11 §11.3). The canonical GLB reaches
 * the phone only when `glb` is an output, in which case it *is* that output.
 */
function runtimeFiles(files: FileSet, fileUrls: FileUrlStrategy): CatalogFile[] {
  const out: CatalogFile[] = [];
  for (const format of RUNTIME_FORMATS) {
    const ref: FileRef | undefined = files.outputs[format];
    if (!ref) continue;
    out.push({
      format,
      url: fileUrls.urlForPublishedFile(ref.path),
      content_hash: ref.contentHash,
      size_bytes: ref.sizeBytes,
      // the canonical GLB is the «original» quality (decision 0038); only said when the model has tiers
      ...(format === 'glb' && files.tiers && Object.keys(files.tiers).length
        ? { quality: 'original' as const, ...(files.textureMaxPx ? { texture_px: files.textureMaxPx } : {}) }
        : {}),
    });
  }
  // quality tiers (decision 0038): lighter GLBs after the original, from the largest down
  for (const tier of [...QUALITY_TIERS].reverse()) {
    const ref = files.tiers?.[tier];
    if (!ref) continue;
    out.push({
      format: 'glb',
      url: fileUrls.urlForPublishedFile(ref.path),
      content_hash: ref.contentHash,
      size_bytes: ref.sizeBytes,
      quality: tier,
      texture_px: TIER_PX[tier],
    });
  }
  return out;
}

function toImage(ref: FileRef, fileUrls: FileUrlStrategy): CatalogImage {
  return {
    url: fileUrls.urlForPublishedFile(ref.path),
    content_hash: ref.contentHash,
    size_bytes: ref.sizeBytes,
  };
}

function isPublished(doc: { status: string }): boolean {
  return doc.status === 'published';
}

function buildModel(
  doc: ModelDoc,
  fileUrls: FileUrlStrategy,
): CatalogModel | { error: string } {
  const snapshot = doc.publishedSnapshot;
  const files = doc.publishedFiles;

  if (!snapshot) return { error: 'published model has no publishedSnapshot' };
  if (!files) return { error: 'published model has no publishedFiles' };
  if (!files.canonical) return { error: 'published model has no canonical GLB' };
  if (!files.thumbnail) return { error: 'published model has no thumbnail' };
  if (Object.keys(files.outputs).length === 0) {
    return { error: 'published model has no output files' };
  }
  if (!doc.publishedAt) return { error: 'published model has no publishedAt' };

  return {
    id: doc.id,
    kind: snapshot.kind,
    name: snapshot.name,
    rig_id: snapshot.rigId,
    version: doc.version,
    height_m: snapshot.metadata.heightM,
    capabilities: [...snapshot.capabilities],
    min_app_version: snapshot.minAppVersion,
    // Always empty in pre-MVP, never omitted (01 §1.5, 05 §5.2).
    unlocked_by: [],
    default_animation_id: snapshot.defaultAnimationId,
    // Filled in by buildCatalog, which knows the catalog's animations.
    approved_animations: [],
    // Likewise: needs the catalog's animations.
    effects: [],
    tags: [...snapshot.tags],
    thumbnail: toImage(files.thumbnail, fileUrls),
    files: runtimeFiles(files, fileUrls),
    published_at: timestampToIso(doc.publishedAt),
  };
}

function buildAnimation(
  doc: AnimationDoc,
  fileUrls: FileUrlStrategy,
): CatalogAnimation | { error: string } {
  const snapshot = doc.publishedSnapshot;
  const files = doc.publishedFiles;

  if (!snapshot) return { error: 'published animation has no publishedSnapshot' };
  if (!files) return { error: 'published animation has no publishedFiles' };
  if (!files.canonical) return { error: 'published animation has no canonical GLB' };
  if (Object.keys(files.outputs).length === 0) {
    return { error: 'published animation has no output files' };
  }
  if (!doc.publishedAt) return { error: 'published animation has no publishedAt' };

  return {
    id: doc.id,
    name: snapshot.name,
    command: snapshot.command,
    rig_id: snapshot.rigId,
    category: snapshot.category,
    loop: snapshot.loop,
    version: doc.version,
    clips: snapshot.metadata.clips.map((clip) => ({
      name: clip.name,
      duration_s: clip.durationS,
    })),
    min_app_version: snapshot.minAppVersion,
    files: runtimeFiles(files, fileUrls),
    published_at: timestampToIso(doc.publishedAt),
  };
}

function buildRig(doc: RigDoc): CatalogRig {
  return {
    id: doc.id,
    name: doc.name,
    bone_count: doc.boneNames.length,
    root_bone: doc.rootBone,
  };
}

function isError(value: unknown): value is { error: string } {
  return typeof value === 'object' && value !== null && 'error' in value;
}

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** UI order, then name, then id: the same list twice is the same bytes. */
function byOrderThenName(a: CatalogEffectPreset, b: CatalogEffectPreset): number {
  if (a.order !== b.order) return a.order - b.order;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  return byId(a, b);
}

/**
 * Narrows an entry to one runtime format.
 *
 * @returns `null` when the entry has no file in that format, so the caller
 *          drops it (05 §5.2).
 */
function onlyFormat<T extends { files: CatalogFile[] }>(entry: T, format: RuntimeFormat): T | null {
  const files = entry.files.filter((file) => file.format === format);
  return files.length === 0 ? null : { ...entry, files };
}

export function buildCatalog(input: CatalogBuilderInput): CatalogBuildResult {
  const { fileUrls, format } = input;
  const skipped: SkippedEntry[] = [];

  const models: CatalogModel[] = [];
  for (const doc of input.models) {
    if (!isPublished(doc)) continue;
    const entry = buildModel(doc, fileUrls);
    if (isError(entry)) {
      skipped.push({ kind: 'models', id: doc.id, reason: entry.error });
      continue;
    }
    if (format) {
      const narrowed = onlyFormat(entry, format);
      if (narrowed) models.push(narrowed);
      continue;
    }
    models.push(entry);
  }

  const animations: CatalogAnimation[] = [];
  for (const doc of input.animations) {
    if (!isPublished(doc)) continue;
    const entry = buildAnimation(doc, fileUrls);
    if (isError(entry)) {
      skipped.push({ kind: 'animations', id: doc.id, reason: entry.error });
      continue;
    }
    if (format) {
      const narrowed = onlyFormat(entry, format);
      if (narrowed) animations.push(narrowed);
      continue;
    }
    animations.push(entry);
  }

  // Approved animations, once the catalog's own animations are known: an
  // approval of something not in this catalog (unpublished, or not in the
  // requested format) is not the phone's business (decision 0026).
  for (const model of models) {
    model.approved_animations = approvedAnimationsFor(model.id, model.rig_id, input.reviews ?? [], animations);
  }

  // Effects: live on the record, like reviews (decision 0027). A track is
  // listed only if it was computed from exactly the published files of both.
  const modelDocs = new Map(input.models.map((doc) => [doc.id, doc]));
  const animationDocs = new Map(input.animations.map((doc) => [doc.id, doc]));
  const tracks = new Map((input.effectTracks ?? []).map((track) => [track.id, track]));
  const contacts = new Map((input.contactPoints ?? []).map((doc) => [doc.modelId, doc]));
  for (const model of models) {
    const doc = modelDocs.get(model.id);
    const modelHash = doc?.publishedFiles?.canonical?.contentHash;
    const enabled = doc?.enabledEffects ?? [];
    model.effects = EFFECTS.filter(
      // The style has no switch: it comes with any effect, and says how all
      // of them look (decision 0033).
      (effect) => enabled.includes(effect.id) || (effect.id === HOLO_STYLE && enabled.length > 0),
    ).map(
      (effect): CatalogModelEffect =>
        // Effects the app computes need nothing precomputed: settings only
        // (decisions 0029, 0030, 0033).
        APP_EFFECT_SETTINGS[effect.id]
          ? {
              effect_id: effect.id,
              settings: APP_EFFECT_SETTINGS[effect.id]!.normalize(doc?.effectSettings?.[effect.id]) as CatalogModelEffect['settings'],
              contact_points: null,
              tracks: [],
            }
          : ({
        effect_id: effect.id,
        settings: glitchSettings(doc?.effectSettings?.[effect.id] as never, doc?.effectIntensity?.[effect.id]),
        contact_points: (() => {
          const found = contacts.get(model.id);
          // Of exactly the published file, like the tracks.
          if (!found?.contentHash || found.modelHash !== modelHash) return null;
          return {
            url: fileUrls.urlForContactPoints(model.id),
            content_hash: found.contentHash,
            size_bytes: found.sizeBytes,
            point_count: found.pointCount,
          };
        })(),
        tracks: animations
          .filter((animation) => model.rig_id !== null && animation.rig_id === model.rig_id)
          .flatMap((animation) => {
            const track = tracks.get(`${model.id}__${animation.id}`);
            const animationHash = animationDocs.get(animation.id)?.publishedFiles?.canonical?.contentHash;
            if (
              !track ||
              track.effect !== effect.id ||
              !track.contentHash ||
              track.modelHash !== modelHash ||
              track.animationHash !== animationHash
            ) {
              return [];
            }
            return [
              {
                animation_id: animation.id,
                url: fileUrls.urlForEffectTrack(model.id, animation.id),
                content_hash: track.contentHash,
                size_bytes: track.sizeBytes,
              },
            ];
          }),
      }),
    );
  }

  // Only rigs that published content actually references (05 §5.1). A rig the
  // operator is still drafting against is not the phone's business.
  const referenced = new Set<string>();
  for (const model of models) if (model.rig_id) referenced.add(model.rig_id);
  for (const animation of animations) referenced.add(animation.rig_id);

  const rigs = input.rigs.filter((rig) => referenced.has(rig.id)).map(buildRig);

  // Effect presets the operator put in the AR UI, in its order (decision
  // 0034). A stored definition that no longer passes the check is an
  // invariant violation — only the callable writes them, and it checks.
  const effectPresets: CatalogEffectPreset[] = [];
  for (const doc of input.effectPresets ?? []) {
    if (doc.inUi !== true) continue;
    const definition = checkEffectDefinition(doc.definition);
    if (!definition.ok) {
      skipped.push({ kind: 'effectPresets', id: doc.id, reason: `definition: ${definition.error}` });
      continue;
    }
    effectPresets.push({
      id: doc.id,
      name: doc.name,
      icon: doc.icon,
      version: doc.version,
      order: doc.order ?? 0,
      definition: definition.value,
    });
  }
  effectPresets.sort(byOrderThenName);

  // Stable order so two builds of the same data are byte-identical, which is
  // what makes the contract tests meaningful.
  models.sort(byId);
  animations.sort(byId);
  rigs.sort(byId);

  return {
    catalog: {
      manifest_version: MANIFEST_VERSION,
      catalog_version: input.catalogVersion,
      generated_at: toIsoSeconds(input.generatedAt),
      rigs,
      models,
      animations,
      effects: EFFECTS.map((effect) => ({
        id: effect.id,
        name: effect.name,
        trigger: effect.trigger,
        computed_by: effect.computed_by,
        customizable: effect.customizable,
        params: { ...effect.params },
      })),
      // Always present, empty when none (00 rule 4).
      effect_presets: effectPresets,
    },
    skipped,
  };
}
