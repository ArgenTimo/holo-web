/**
 * The one sentence a record's card and screen lead with (T6).
 *
 * The owner asked for the tool to be «максимально просто и понятно». Every
 * fact the screen used to show first — badges, codes, hashes, a Blender log —
 * was true and none of it said what to do. This turns the state into a status
 * in plain Russian and, when there is one, the fix.
 *
 * Two rules the tests hold:
 *
 * - **No code and no stack trace reaches the main screen.** `TEXTURES_MISSING`
 *   and a Python traceback are for the «Подробности» section; the status says
 *   what happened in words.
 * - **«Ждём» only while something is actually coming** (decision 0020).
 */

import {
  publishBlockers,
  type AnimationDoc,
  type ConversionJobDoc,
  type EntityKind,
  type ModelDoc,
  type RuntimeFormat,
  type ValidationIssue,
} from '@holo/shared';

export type StatusTone = 'wait' | 'do' | 'problem' | 'done';

/** Where the fix is done. `more` is the «Подробности» section. */
export type FixTarget = 'properties' | 'viewer' | 'publish' | 'upload' | 'more';

export interface HumanStatus {
  tone: StatusTone;
  title: string;
  detail?: string;
  fix?: { label: string; target: FixTarget };
  /** Warnings, in words — shown smaller, never block. */
  warnings: string[];
}

/**
 * What an issue says, without its code and without whatever tool output its
 * message may carry.
 */
export function humanIssue(issue: Pick<ValidationIssue, 'code' | 'message'>): string {
  switch (issue.code) {
    case 'CONVERSION_FAILED':
      // Its message carries the tail of Blender's stderr.
      return issue.message.startsWith('OUTPUT_FORMATS') || issue.message.startsWith('Задача поставлена')
        ? 'Конвертер запущен с другими настройками форматов. Перезапустите npm run dev и загрузите файл заново.'
        : 'Blender не смог обработать файл. Экспортируйте его заново — надёжнее всего в .glb, или в .zip вместе с текстурами.';
    case 'GLB_PARSE_FAILED':
      return 'Готовый файл модели не читается. Загрузите исходник заново; если повторится — это ошибка конвертера.';
    case 'NO_CLIPS':
      // An extraction failure appends Blender's own words after two sentences.
      return firstSentences(issue.message, 2);
    default:
      return firstSentences(issue.message, 3);
  }
}

/** Our own messages are sentences; anything after a line break is tool output. */
function firstSentences(message: string, count: number): string {
  const firstLine = (message.split('\n')[0] ?? '').trim();
  // A sentence ends at punctuation *followed by a space*, so `skin.png` and
  // `v1.2` stay whole.
  return firstLine.split(/(?<=[.!?])\s+/).slice(0, count).join(' ').trim();
}

function failedTitle(kind: EntityKind): string {
  return kind === 'models' ? 'Модель не получилась' : 'Анимация не получилась';
}

export function humanStatus(
  kind: EntityKind,
  entity: ModelDoc | AnimationDoc,
  job: ConversionJobDoc | undefined,
  outputFormats: RuntimeFormat[],
): HumanStatus {
  const warnings = entity.validation.issues
    .filter((issue) => issue.severity === 'warn')
    .map(humanIssue);

  if (job && (job.status === 'queued' || job.status === 'running')) {
    return {
      tone: 'wait',
      title: job.status === 'queued' ? 'В очереди на конвертацию' : 'Конвертируется…',
      detail: 'Обычно несколько секунд. Страница обновится сама.',
      warnings: [],
    };
  }

  if (!entity.draftFiles.source && !entity.draftFiles.canonical && entity.validation.status !== 'error') {
    // Also true for the seconds while the bytes are still on their way, so it
    // says «ещё» and leaves the conclusion to the operator.
    return {
      tone: 'do',
      title: 'Файл ещё не загружен',
      detail: 'Если загрузка прервалась — загрузите файл заново.',
      fix: { label: 'Загрузить заново', target: 'upload' },
      warnings: [],
    };
  }

  if (entity.validation.status === 'error') {
    const errors = entity.validation.issues.filter((issue) => issue.severity === 'error');
    const first = errors[0];
    const rest = errors.length - 1;
    const converted = Boolean(entity.draftFiles.canonical);
    return {
      tone: 'problem',
      title: converted ? 'Есть ошибки — публиковать нельзя' : failedTitle(kind),
      detail:
        (first ? humanIssue(first) : 'Проверка не прошла.') +
        (rest > 0 ? ` И ещё ${rest} — в «Подробностях».` : ''),
      fix: converted
        ? { label: 'Подробности', target: 'more' }
        : { label: 'Загрузить другой файл', target: 'upload' },
      warnings,
    };
  }

  if (entity.validation.status === 'pending') {
    // A source is there and no job is queued or running that we can see:
    // nothing is coming unless a converter picks it up. Say what is waited on.
    return {
      tone: 'wait',
      title: 'Ждём конвертер',
      detail: 'Если так больше минуты — конвертер не запущен. Запустите npm run dev.',
      warnings: [],
    };
  }

  const blockers = publishBlockers({
    kind,
    files: entity.draftFiles,
    rigId: entity.rigId,
    fileBones: entity.metadata?.boneNames ?? null,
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
        warnings,
      };
    }
    return {
      tone: 'do',
      title: 'Готово к публикации',
      fix: { label: 'Опубликовать', target: 'publish' },
      warnings,
    };
  }

  const first = blockers[0] as (typeof blockers)[number];
  const fix: HumanStatus['fix'] =
    first.code === 'NO_THUMBNAIL'
      ? { label: 'Снять превью', target: 'viewer' }
      : first.code === 'NO_RIG_ASSIGNED' || first.code === 'COMMAND_TAKEN' || first.message.includes('команда')
        ? { label: 'Открыть свойства', target: 'properties' }
        : { label: 'Подробности', target: 'more' };

  return {
    tone: 'do',
    title: blockerInWords(first),
    ...(blockers.length > 1 ? { detail: `Для публикации осталось шагов: ${blockers.length}.` } : {}),
    fix,
    warnings,
  };
}

function blockerInWords(blocker: { code: string | null; message: string }): string {
  if (blocker.code === 'OUTPUT_FORMAT_MISSING') {
    return 'Не хватает одного из форматов — пересоберите форматы в «Подробностях».';
  }
  if (blocker.message.includes('канонического GLB')) return 'Файл ещё не сконвертирован.';
  return firstSentences(blocker.message, 2);
}
