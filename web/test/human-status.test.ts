/**
 * T6 — the status a card and a screen lead with: plain words, no codes, no
 * tool output, and «ждём» only while something is coming.
 */
import { describe, expect, it } from 'vitest';

import {
  newAnimationDoc,
  newModelDoc,
  type AnimationDoc,
  type ConversionJobDoc,
  type FileRef,
  type ModelDoc,
  type Validation,
  type ValidationIssue,
} from '@holo/shared';

import { humanIssue, humanStatus, type HumanStatus } from '../src/lib/human-status';

const at = { toDate: () => new Date(0), toMillis: () => 0 };
const file = (path: string): FileRef => ({ path, sizeBytes: 1, contentHash: 'sha256:00', uploadedAt: at });

function model(fields: Partial<ModelDoc> = {}): ModelDoc {
  return { ...newModelDoc({ name: 'Ирис', rigId: 'rig_a' }, at), id: 'mdl_1', currentUploadId: 'up_1', ...fields } as ModelDoc;
}

function job(status: ConversionJobDoc['status'], error: ConversionJobDoc['error'] = null): ConversionJobDoc {
  return { status, error } as ConversionJobDoc;
}

const validation = (status: Validation['status'], issues: ValidationIssue[] = []): Validation => ({
  status,
  issues,
  checkedAt: at,
});

const converted = {
  source: file('drafts/models/mdl_1/up_1/source.fbx'),
  canonical: file('drafts/models/mdl_1/up_1/model.glb'),
  outputs: { glb: file('drafts/models/mdl_1/up_1/model.glb') },
  thumbnail: file('drafts/models/mdl_1/up_1/thumbnail.png'),
};

/** Blender's own words, as a failed job carries them. */
const BLENDER_TAIL =
  'Blender завершился с ошибкой: RuntimeError: Missing resource, \'m.bin\'\nTraceback (most recent call last):\n  File "normalize.py", line 70';

const STATES: [string, ModelDoc, ConversionJobDoc | undefined][] = [
  ['queued', model({ draftFiles: { ...converted, canonical: undefined } as never }), job('queued')],
  ['running', model({ draftFiles: { source: converted.source, outputs: {} } }), job('running')],
  ['no file', model(), undefined],
  [
    'conversion failed',
    model({
      draftFiles: { source: converted.source, outputs: {} },
      validation: validation('error', [{ code: 'CONVERSION_FAILED', severity: 'error', message: BLENDER_TAIL }]),
    }),
    job('failed', { code: 'CONVERSION_FAILED', message: BLENDER_TAIL }),
  ],
  [
    'textures missing',
    model({
      draftFiles: converted,
      validation: validation('error', [
        { code: 'TEXTURES_MISSING', severity: 'error', message: 'Не найдены файлы текстур: skin.png. Обычно значит, что при экспорте текстуры не были упакованы в файл.' },
        { code: 'BONES_MISSING', severity: 'error', message: 'Нет костей рига: Head.' },
      ]),
    }),
    job('done'),
  ],
  [
    'extract failed',
    model({
      draftFiles: { source: converted.source, outputs: {} },
      validation: validation('error', [
        { code: 'NO_CLIPS', severity: 'error', message: `Не удалось извлечь клип «Sit». В файле есть: Walk. ${BLENDER_TAIL}` },
      ]),
    }),
    job('failed'),
  ],
  ['no rig', model({ rigId: null, draftFiles: converted, validation: validation('ok') }), job('done')],
  ['no thumbnail', model({ draftFiles: { ...converted, thumbnail: undefined } as never, validation: validation('ok') }), job('done')],
  [
    'warnings only',
    model({
      draftFiles: converted,
      validation: validation('warn', [{ code: 'TEXTURES_NONE', severity: 'warn', message: 'Ни один материал не использует текстуру.' }]),
    }),
    job('done'),
  ],
  ['ready', model({ draftFiles: converted, validation: validation('ok') }), job('done')],
  ['published', model({ draftFiles: converted, validation: validation('ok'), status: 'published', version: 2 }), job('done')],
  ['waiting for a converter', model({ draftFiles: { source: converted.source, outputs: {} } }), undefined],
];

const everyText = (status: HumanStatus) => [status.title, status.detail ?? '', ...status.warnings];

describe('humanStatus — what it never says', () => {
  it.each(STATES)('%s: no validation code', (_label, entity, latest) => {
    for (const text of everyText(humanStatus('models', entity, latest, ['glb']))) {
      expect(text).not.toMatch(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/);
    }
  });

  it.each(STATES)('%s: no tool output or stack trace', (_label, entity, latest) => {
    for (const text of everyText(humanStatus('models', entity, latest, ['glb']))) {
      expect(text).not.toMatch(/Traceback|RuntimeError|\.py\b|stderr|line \d+/);
    }
  });
});

describe('humanStatus — what it says', () => {
  const byLabel = (label: string) => {
    const [, entity, latest] = STATES.find(([name]) => name === label) as (typeof STATES)[number];
    return humanStatus('models', entity, latest, ['glb']);
  };

  it('says a failed conversion failed, and what to do', () => {
    const status = byLabel('conversion failed');
    expect(status.tone).toBe('problem');
    expect(status.title).toBe('Модель не получилась');
    expect(status.detail).toContain('Экспортируйте его заново');
    expect(status.fix?.target).toBe('upload');
  });

  it('passes our own message through, and counts the rest', () => {
    const status = byLabel('textures missing');
    expect(status.detail).toContain('Не найдены файлы текстур: skin.png');
    expect(status.detail).toContain('И ещё 1');
  });

  it('keeps an extraction failure’s own sentences, not Blender’s', () => {
    expect(byLabel('extract failed').detail).toBe('Не удалось извлечь клип «Sit». В файле есть: Walk.');
  });

  it('waits only while a job is queued or running', () => {
    expect(byLabel('queued').tone).toBe('wait');
    expect(byLabel('running').tone).toBe('wait');
    expect(byLabel('conversion failed').tone).not.toBe('wait');
    expect(byLabel('ready').tone).not.toBe('wait');
  });

  it('names the converter as what is waited on when no job is visible', () => {
    expect(byLabel('waiting for a converter').title).toBe('Ждём конвертер');
    expect(byLabel('waiting for a converter').detail).toContain('npm run dev');
  });

  it('points at the fix: rig in the properties, thumbnail in the viewer', () => {
    expect(byLabel('no rig').fix?.target).toBe('properties');
    expect(byLabel('no thumbnail').fix?.target).toBe('viewer');
  });

  it('says ready, and published, in words', () => {
    expect(byLabel('ready')).toMatchObject({ tone: 'do', title: 'Готово к публикации' });
    expect(byLabel('published')).toMatchObject({ tone: 'done', title: 'Опубликовано, версия 2' });
  });

  it('carries warnings in words, without blocking', () => {
    const status = byLabel('warnings only');
    expect(status.tone).toBe('do');
    expect(status.warnings).toEqual(['Ни один материал не использует текстуру.']);
  });

  it('asks for a command on an animation', () => {
    const animation = {
      ...newAnimationDoc({ name: 'Сесть', rigId: 'rig_a' }, at),
      id: 'anm_1',
      draftFiles: converted,
      validation: validation('ok'),
    } as AnimationDoc;
    const status = humanStatus('animations', animation, job('done'), ['glb']);
    expect(status.fix?.target).toBe('properties');
  });
});

describe('humanIssue', () => {
  it('replaces Blender output with a sentence', () => {
    expect(humanIssue({ code: 'CONVERSION_FAILED', message: BLENDER_TAIL })).not.toContain('Traceback');
  });
});
