import type { ConversionJobDoc, EntityStatus, Validation } from '@holo/shared';

import { validationLabel } from '../lib/status-labels';

/** 06 §6.1 — `черновик` / `опубликовано` / `снято`. */
const STATUS_LABELS: Record<EntityStatus, string> = {
  draft: 'черновик',
  published: 'опубликовано',
  unpublished: 'снято',
};

export function StatusBadge({ status }: { status: EntityStatus }) {
  return <span className={`badge badge-${status}`}>{STATUS_LABELS[status]}</span>;
}

export function ValidationBadge({
  validation,
  hasSource,
}: {
  validation: Validation;
  hasSource: boolean;
}) {
  const errors = validation.issues.filter((i) => i.severity === 'error').length;
  const warnings = validation.issues.length - errors;
  const detail =
    validation.status === 'error' ? ` (${errors})` : validation.status === 'warn' ? ` (${warnings})` : '';

  return (
    <span className={`badge badge-${validation.status}`}>
      {validationLabel(validation, hasSource)}
      {detail}
    </span>
  );
}

const JOB_LABELS: Record<ConversionJobDoc['status'], string> = {
  queued: 'в очереди',
  running: 'конвертация',
  done: 'сконвертировано',
  failed: 'ошибка конвертации',
};

/** 06 §6.1 — the conversion badge on the card. */
export function ConversionBadge({ job }: { job: ConversionJobDoc | undefined }) {
  if (!job) return null;
  // A finished job is the normal state and does not need its own badge.
  if (job.status === 'done') return null;

  return <span className={`badge badge-job-${job.status}`}>{JOB_LABELS[job.status]}</span>;
}
