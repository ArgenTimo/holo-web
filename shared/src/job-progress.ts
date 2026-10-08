/**
 * How far a conversion job has got, for the console's progress bars.
 *
 * Blender tells us nothing while it works, so progress is by stage: the
 * converter writes the stage it has entered onto the job, and each stage has
 * a weight — its usual share of a job's time. The bar is honest about where
 * the job is and approximate only inside a stage.
 */

import type { ConversionJobDoc, TimestampLike } from './domain';

export type JobStageId =
  | 'download'
  | 'unpack'
  | 'normalize'
  | 'extract'
  | 'upload'
  | `format:${string}`
  | 'inspect'
  | 'tiers'
  | 'clips';

/** What the converter writes onto `conversionJobs/{id}.progress`. */
export interface JobProgress {
  stage: JobStageId;
  /** When the stage began. */
  stageStartedAt: TimestampLike;
}

export interface JobStage {
  id: JobStageId;
  label: string;
  /** Relative share of the job's time. */
  weight: number;
}

const FORMAT_WEIGHT: Record<string, number> = { usdz: 16, fbx: 10, obj: 8 };

function isArchive(format: string): boolean {
  return format === 'zip' || format === 'rar' || format === '7z';
}

/** The stages this job goes through, in order. */
export function jobStages(
  job: Pick<ConversionJobDoc, 'mode' | 'sourceFormat' | 'targetFormats' | 'entityType'>,
): JobStage[] {
  const stages: JobStage[] = [{ id: 'download', label: 'Скачиваю исходник', weight: 4 }];
  if (job.mode === 'normalize') {
    if (isArchive(job.sourceFormat)) stages.push({ id: 'unpack', label: 'Распаковываю архив', weight: 3 });
    stages.push({ id: 'normalize', label: 'Blender: привожу к стандарту', weight: 40 });
  } else if (job.mode === 'extract_clip') {
    stages.push({ id: 'extract', label: 'Blender: вырезаю клип', weight: 30 });
  }
  stages.push({ id: 'upload', label: 'Сохраняю GLB', weight: 4 });
  for (const format of job.targetFormats) {
    if (format === 'glb') continue;
    stages.push({ id: `format:${format}`, label: `Blender: формат ${format.toUpperCase()}`, weight: FORMAT_WEIGHT[format] ?? 10 });
  }
  if (job.mode !== 'extract_clip' && job.entityType === 'models') {
    stages.push({ id: 'tiers', label: 'Уровни качества текстур', weight: 6 });
  }
  stages.push({ id: 'inspect', label: 'Проверяю и записываю', weight: 4 });
  if (job.mode === 'normalize' && job.entityType === 'models') {
    stages.push({ id: 'clips', label: 'Ставлю встроенные клипы в очередь', weight: 2 });
  }
  return stages;
}

/**
 * Share of the job done, 0..1.
 *
 * @param inStageS seconds spent in the current stage
 * @param stageTypicalS how long such a stage usually takes; inside a stage the
 *        bar creeps toward its end (never reaching it) at this pace
 */
export function jobFraction(
  stages: readonly JobStage[],
  stage: JobStageId | null,
  inStageS = 0,
  stageTypicalS = 10,
): number {
  const total = stages.reduce((sum, s) => sum + s.weight, 0);
  if (total <= 0) return 0;
  const index = stage === null ? -1 : stages.findIndex((s) => s.id === stage);
  if (index < 0) return 0;
  const before = stages.slice(0, index).reduce((sum, s) => sum + s.weight, 0);
  const current = stages[index] as JobStage;
  // 1 - e^(-t/τ): moves at once, slows down, stops short of the next stage.
  const inside = 1 - Math.exp(-Math.max(0, inStageS) / Math.max(1, stageTypicalS));
  return Math.min(1, (before + current.weight * inside * 0.95) / total);
}
