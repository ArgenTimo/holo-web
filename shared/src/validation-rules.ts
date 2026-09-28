/**
 * The validation rules of 04 §4.4 and the publish prerequisites of 04 §4.5.
 *
 * Both are pure functions of their input, so every rule can be shown firing on
 * a GLB built in code and not firing on the one next to it (09 §9.2).
 *
 * Messages are Russian: they are read by the operator in the web UI (06).
 */

import type { EntityKind, FileSet, RigDoc, TimestampLike } from './domain';
import type { GlbInspectionResult } from './glb-inspection';
import { formatsForKind, missingOutputFormats } from './output-formats';
import type { RuntimeFormat } from './catalog';
import {
  VALIDATION_THRESHOLDS,
  type IssueSeverity,
  type ValidationCode,
} from './validation';
import type { Validation, ValidationIssue } from './domain';

function issue(
  code: ValidationCode,
  severity: IssueSeverity,
  message: string,
): ValidationIssue {
  return { code, severity, message };
}

/** A short, readable list; a skeleton can have sixty bones. */
function listNames(names: string[], limit = 6): string {
  if (names.length <= limit) return names.join(', ');
  return `${names.slice(0, limit).join(', ')} и ещё ${names.length - limit}`;
}

export interface ContentValidationInput {
  kind: EntityKind;
  /** `null` when no rig is assigned yet; the bone rules then cannot run. */
  rig: RigDoc | null;
  inspection: GlbInspectionResult;
  /**
   * Images Blender could not resolve while converting (11 §11.6).
   *
   * They cannot be seen in the exported GLB — an unpacked texture simply is
   * not there — so the converter has to carry them across.
   */
  missingTextures?: string[];
  /**
   * Maps that were missing and fed no base colour — normal, AO, bump — which
   * the converter removed rather than fail the model over (drop_missing_aux_textures).
   */
  droppedTextures?: string[];
}

/**
 * Bone compatibility (04 §4.4, §4.6).
 *
 * §4.4 describes `BONES_MISSING` as "every bone the file uses exists in the
 * rig" and `BONES_EXTRA` as "model has bones absent from the rig" — for a model
 * those are the same condition with two different severities, which cannot both
 * be meant.
 *
 * §4.6 settles it by stating what the rules are for: "any animation for rig X
 * plays on any model with rig X". For that to hold,
 *
 *   - a **model** must carry every bone the rig declares, or an animation's
 *     tracks will target bones it does not have — the clip plays and nothing
 *     moves, which §4.4 calls the most valuable check here. Extra bones beyond
 *     the rig are harmless, and are `BONES_EXTRA`.
 *   - an **animation** must target only bones the rig declares, or it cannot be
 *     guaranteed to drive a conforming model.
 *
 * See `decisions/0015`.
 */
function boneIssues(kind: EntityKind, rig: RigDoc, fileBones: string[]): ValidationIssue[] {
  const rigBones = new Set(rig.boneNames);
  const fileBoneSet = new Set(fileBones);
  const issues: ValidationIssue[] = [];

  if (kind === 'models') {
    const absentFromModel = rig.boneNames.filter((bone) => !fileBoneSet.has(bone));
    if (absentFromModel.length > 0) {
      issues.push(
        issue(
          'BONES_MISSING',
          'error',
          `В модели нет костей рига «${rig.name}»: ${listNames(absentFromModel)}. ` +
            'Анимации этого рига не сдвинут их.',
        ),
      );
    }

    const beyondRig = fileBones.filter((bone) => !rigBones.has(bone));
    if (beyondRig.length > 0) {
      issues.push(
        issue(
          'BONES_EXTRA',
          'warn',
          `В модели есть кости сверх рига «${rig.name}»: ${listNames(beyondRig)}. ` +
            'Это допустимо — они просто не анимируются.',
        ),
      );
    }

    return issues;
  }

  const notInRig = fileBones.filter((bone) => !rigBones.has(bone));
  if (notInRig.length > 0) {
    issues.push(
      issue(
        'BONES_MISSING',
        'error',
        `Анимация двигает кости, которых нет в риге «${rig.name}»: ${listNames(notInRig)}. ` +
          'На модели это выглядит как «клип играет, но ничего не движется».',
      ),
    );
  }

  return issues;
}

/**
 * Everything that can be decided from the canonical GLB and the rig.
 *
 * Publish prerequisites are NOT here — they are 04 §4.5 and belong to
 * {@link publishBlockers}, because a draft with no thumbnail yet is incomplete,
 * not invalid.
 */
export function validateContent(
  input: ContentValidationInput,
  now: TimestampLike,
): Validation {
  const { kind, rig, inspection } = input;
  const issues: ValidationIssue[] = [];

  const unresolved = input.missingTextures ?? [];
  if (unresolved.length > 0) {
    issues.push(
      issue(
        'TEXTURES_MISSING',
        'error',
        `Не найдены файлы текстур: ${listNames(unresolved)}. ` +
          'Обычно значит, что при экспорте текстуры не были упакованы в файл.',
      ),
    );
  }

  const partial = input.droppedTextures ?? [];
  if (partial.length > 0) {
    issues.push(
      issue(
        'TEXTURES_PARTIAL',
        'warn',
        `Нет файлов вспомогательных текстур: ${listNames(partial)}. Модель собрана без них — ` +
          'цвет на месте, но рельеф или затенение будут проще. Добавьте файлы в архив, если они есть.',
      ),
    );
  }

  if (!inspection.ok) {
    if (inspection.reason === 'textures-missing') {
      issues.push(
        issue(
          'TEXTURES_MISSING',
          'error',
          `Не найдены файлы текстур: ${listNames(inspection.missingTextures)}. ` +
            'Обычно значит, что при экспорте текстуры не были упакованы в файл.',
        ),
      );
    } else {
      issues.push(
        issue('GLB_PARSE_FAILED', 'error', `Файл не читается как glTF: ${inspection.error}`),
      );
    }
    return { status: 'error', issues, checkedAt: now };
  }

  const { inspection: glb } = inspection;

  if (kind === 'models' && !glb.hasSkin) {
    // Decision 0024: a static model is a model — a statue, a prop, a scan.
    // It just cannot be animated; the operator should know that.
    issues.push(
      issue(
        'NO_SKIN',
        'warn',
        'Статичная модель: в файле нет скелета, анимации к ней не применяются. ' +
          'Если скелет должен быть — проверьте экспорт.',
      ),
    );
  }

  if (kind === 'animations' && glb.clips.length === 0) {
    issues.push(issue('NO_CLIPS', 'error', 'В файле нет ни одного клипа.'));
  }

  if (rig) issues.push(...boneIssues(kind, rig, glb.boneNames));

  if (kind === 'models') {
    if (glb.triangleCount > VALIDATION_THRESHOLDS.triangleCount) {
      issues.push(
        issue(
          'TRI_HIGH',
          'warn',
          `${glb.triangleCount.toLocaleString('ru-RU')} треугольников — больше ` +
            `${VALIDATION_THRESHOLDS.triangleCount.toLocaleString('ru-RU')}. На телефоне может тормозить.`,
        ),
      );
    }

    if (
      glb.textureMaxSize !== null &&
      glb.textureMaxSize > VALIDATION_THRESHOLDS.textureSize
    ) {
      issues.push(
        issue(
          'TEXTURE_LARGE',
          'warn',
          `Текстура ${glb.textureMaxSize}px — больше ${VALIDATION_THRESHOLDS.textureSize}px.`,
        ),
      );
    }

    if (
      glb.heightM < VALIDATION_THRESHOLDS.heightMinM ||
      glb.heightM > VALIDATION_THRESHOLDS.heightMaxM
    ) {
      issues.push(
        issue(
          'HEIGHT_IMPLAUSIBLE',
          'warn',
          `Высота ${glb.heightM.toFixed(2)} м вне диапазона ` +
            `${VALIDATION_THRESHOLDS.heightMinM}–${VALIDATION_THRESHOLDS.heightMaxM} м. ` +
            'Чаще всего это сантиметры, экспортированные как метры.',
        ),
      );
    }

    // 11 §11.6 — legitimate, but in practice usually means packing failed.
    if (glb.textureCount === 0) {
      issues.push(
        issue(
          'TEXTURES_NONE',
          'warn',
          'Ни один материал не использует текстуру. Проверьте, что текстуры были упакованы при экспорте.',
        ),
      );
    }
  }

  return { status: statusOf(issues), issues, checkedAt: now };
}

function statusOf(issues: readonly ValidationIssue[]): Validation['status'] {
  return issues.some((i) => i.severity === 'error') ? 'error' : issues.length > 0 ? 'warn' : 'ok';
}

const BONE_CODES: readonly ValidationCode[] = ['BONES_MISSING', 'BONES_EXTRA'];

/**
 * A validation with its bone checks redone against the record's rig as it is
 * now (04 §4.6). Everything else in it stands: it came from the file, and the
 * file has not changed.
 *
 * The bones are otherwise checked only when the converter runs, with whatever
 * rig the record had then. A record converted before a rig was chosen — the
 * usual order: upload, then pick the rig — kept `ok` after being given a rig
 * whose bones it did not have, and the console called it ready to publish
 * (found 2026-09-28 on a Rigify character given the 5-bone sample rig). Called
 * when a record's rig changes, when a rig's bones change, and at publish.
 *
 * @param fileBones the file's bones (`metadata.boneNames`); `null` before the
 *                  first conversion, when there is nothing to check yet.
 */
export function recheckBones(
  validation: Validation,
  kind: EntityKind,
  rig: RigDoc | null,
  fileBones: readonly string[] | null,
  now: TimestampLike,
): Validation {
  if (validation.status === 'pending' || fileBones === null) return validation;
  const kept = validation.issues.filter((i) => !BONE_CODES.includes(i.code));
  const issues = rig ? [...kept, ...boneIssues(kind, rig, [...fileBones])] : kept;
  return { status: statusOf(issues), issues, checkedAt: now };
}

/** A reason publishing is refused (04 §4.5). */
export interface PublishBlocker {
  /**
   * The validation code when the blocker is one of 04 §4.4's rules; `null` for
   * a missing prerequisite, which is not a validation failure. The closed set
   * of codes belongs to validation, and inflating it to cover prerequisites
   * would change what a code means.
   */
  code: ValidationCode | null;
  message: string;
}

export interface PublishCheckInput {
  kind: EntityKind;
  /** The current draft state. Publishing copies from here (03 §3.3). */
  files: FileSet;
  rigId: string | null;
  validation: Validation;
  requiredFormats: readonly RuntimeFormat[];
  /**
   * The converted file's bones (`metadata.boneNames`): an empty list marks a
   * static model, which needs no rig. Absent or `null` before conversion.
   */
  fileBones?: readonly string[] | null;
  /** Animations only. */
  command?: string;
  /**
   * `command` → id of the published animation holding it, for animations on the
   * same rig. 03 §3.5 invariant 3: no two published animations on a rig share a
   * command.
   */
  publishedCommandsOnRig?: ReadonlyMap<string, string>;
  /** Excluded from the uniqueness check: republishing keeps its own command. */
  entityId: string;
}

/**
 * @returns everything standing between this draft and a publish, all at once.
 *          06 §6.3 puts the whole list in the button's tooltip, so returning
 *          the first blocker would mean the operator fixes them one round trip
 *          at a time.
 */
export function publishBlockers(input: PublishCheckInput): PublishBlocker[] {
  const blockers: PublishBlocker[] = [];

  if (!input.files.canonical) {
    blockers.push({
      code: null,
      message: 'Файл ещё не сконвертирован — канонического GLB нет.',
    });
  }

  // `obj` is required of models only (FORMATS_BY_KIND): an animation has no
  // OBJ, and asking for one would make every animation unpublishable.
  const missing = missingOutputFormats(
    input.files.outputs,
    formatsForKind(input.kind, input.requiredFormats),
  );
  for (const format of missing) {
    blockers.push({
      code: 'OUTPUT_FORMAT_MISSING',
      message: `Не хватает формата ${format}. Нажмите «Перегенерировать выходные форматы».`,
    });
  }

  if (input.kind === 'models' && !input.files.thumbnail) {
    blockers.push({ code: 'NO_THUMBNAIL', message: 'Нет превью — снимите его во вьюере.' });
  }

  // A static model has no skeleton for a rig to name (decision 0024).
  const isStaticModel = input.kind === 'models' && input.fileBones !== undefined && input.fileBones !== null && input.fileBones.length === 0;
  if (!input.rigId && !isStaticModel) {
    blockers.push({ code: 'NO_RIG_ASSIGNED', message: 'Не выбран риг.' });
  }

  if (input.kind === 'animations') {
    const command = input.command ?? '';
    if (command === '') {
      blockers.push({ code: null, message: 'Не задана команда.' });
    } else {
      const holder = input.publishedCommandsOnRig?.get(command);
      if (holder !== undefined && holder !== input.entityId) {
        blockers.push({
          code: 'COMMAND_TAKEN',
          message: `Команда «${command}» уже занята опубликованной анимацией ${holder} на этом риге.`,
        });
      }
    }
  }

  if (input.validation.status === 'error') {
    const codes = input.validation.issues
      .filter((i) => i.severity === 'error')
      .map((i) => i.code);
    blockers.push({
      code: null,
      message: `Проверка не пройдена: ${codes.join(', ')}.`,
    });
  }

  if (input.validation.status === 'pending') {
    blockers.push({ code: null, message: 'Проверка ещё не выполнена.' });
  }

  return blockers;
}

export function canPublish(input: PublishCheckInput): boolean {
  return publishBlockers(input).length === 0;
}
