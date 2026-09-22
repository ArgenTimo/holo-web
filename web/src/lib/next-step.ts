/**
 * What the operator should do next with this record.
 *
 * The screen shows a viewer, a file table, a validation list and a publish
 * panel; every one of them is a fact, and none of them is an instruction. This
 * turns the state into the single next action, which is what somebody opening
 * the record actually wants to know.
 */

import {
  publishBlockers,
  type AnimationDoc,
  type ConversionJobDoc,
  type EntityKind,
  type ModelDoc,
  type RuntimeFormat,
} from '@holo/shared';

export interface NextStep {
  tone: 'wait' | 'do' | 'problem' | 'done';
  title: string;
  detail?: string;
  /** Anchor of the section that does it, if there is one. */
  action?: { label: string; target: string };
}

export function nextStepFor(
  kind: EntityKind,
  entity: ModelDoc | AnimationDoc,
  job: ConversionJobDoc | undefined,
  outputFormats: RuntimeFormat[],
): NextStep {
  if (job && (job.status === 'queued' || job.status === 'running')) {
    return {
      tone: 'wait',
      title: job.status === 'queued' ? 'В очереди на конвертацию' : 'Идёт конвертация',
      detail: 'Обычно занимает несколько секунд. Страница обновится сама.',
    };
  }

  if (job?.status === 'failed') {
    return {
      tone: 'problem',
      title: 'Конвертация не удалась',
      detail: job.error?.message ?? 'Подробности в логе Blender ниже.',
      action: { label: 'К логу конвертации', target: 'conversion' },
    };
  }

  if (!entity.draftFiles.source && !entity.draftFiles.canonical) {
    return {
      tone: 'do',
      title: 'Файл не загружен',
      detail: 'Нажмите «Заменить файл» и выберите модель.',
      action: { label: 'К файлам', target: 'files' },
    };
  }

  const blockers = publishBlockers({
    kind,
    files: entity.draftFiles,
    rigId: entity.rigId,
    validation: entity.validation,
    requiredFormats: outputFormats,
    ...(kind === 'animations' ? { command: (entity as AnimationDoc).command } : {}),
    entityId: entity.id,
  });

  if (blockers.length === 0) {
    if (entity.status === 'published') {
      return {
        tone: 'done',
        title: `Опубликовано, версия ${entity.version}`,
        detail: 'Телефон получит это при следующей синхронизации.',
      };
    }
    return {
      tone: 'do',
      title: 'Готово к публикации',
      action: { label: 'К публикации', target: 'publish' },
    };
  }

  // The first blocker is the next thing to fix; the rest are listed in the
  // publish panel.
  const first = blockers[0];
  const rest = blockers.length - 1;

  return {
    tone: 'problem',
    title: first?.message ?? 'Публикация недоступна',
    ...(rest > 0 ? { detail: `И ещё ${rest} — список в разделе «Публикация».` } : {}),
    action: { label: 'К публикации', target: 'publish' },
  };
}
