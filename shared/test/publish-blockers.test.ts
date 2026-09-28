/**
 * 04 §4.5 — what has to be true before publish, and 06 §6.3, which puts the
 * whole list in the disabled button's tooltip.
 */
import { describe, expect, it } from 'vitest';

import type { FileSet, Validation } from '../src/domain';

import { canPublish, publishBlockers, type PublishCheckInput } from '../src/validation-rules';
import { T_CREATED, aFileRef } from './support/fixtures';

const OK: Validation = { status: 'ok', issues: [], checkedAt: T_CREATED };

function modelFiles(overrides: Partial<FileSet> = {}): FileSet {
  const glb = aFileRef({ path: 'drafts/models/mdl_x/up_1/model.glb' });
  return {
    source: aFileRef({ path: 'drafts/models/mdl_x/up_1/source.blend' }),
    canonical: glb,
    outputs: { glb },
    thumbnail: aFileRef({ path: 'drafts/models/mdl_x/up_1/thumbnail.png' }),
    ...overrides,
  };
}

function aModelCheck(overrides: Partial<PublishCheckInput> = {}): PublishCheckInput {
  return {
    kind: 'models',
    files: modelFiles(),
    rigId: 'rig_humanoid_min_v1',
    validation: OK,
    requiredFormats: ['glb'],
    entityId: 'mdl_x',
    ...overrides,
  };
}

function anAnimationCheck(overrides: Partial<PublishCheckInput> = {}): PublishCheckInput {
  const glb = aFileRef({ path: 'drafts/animations/anim_x/up_1/animation.glb' });
  return {
    kind: 'animations',
    files: { canonical: glb, outputs: { glb } },
    rigId: 'rig_humanoid_min_v1',
    validation: OK,
    requiredFormats: ['glb'],
    command: 'sit',
    publishedCommandsOnRig: new Map(),
    entityId: 'anim_x',
    ...overrides,
  };
}

function messages(input: PublishCheckInput): string[] {
  return publishBlockers(input).map((b) => b.message);
}

describe('a complete draft', () => {
  it('has nothing blocking it', () => {
    expect(publishBlockers(aModelCheck())).toEqual([]);
    expect(canPublish(aModelCheck())).toBe(true);
  });

  it('is the same for an animation', () => {
    expect(publishBlockers(anAnimationCheck())).toEqual([]);
  });
});

describe('missing prerequisites (04 §4.5)', () => {
  it('blocks a model with no canonical GLB', () => {
    const files = modelFiles();
    delete files.canonical;

    expect(messages(aModelCheck({ files }))).toContain(
      'Файл ещё не сконвертирован — канонического GLB нет.',
    );
  });

  it('blocks a model with no thumbnail', () => {
    const files = modelFiles();
    delete files.thumbnail;

    expect(publishBlockers(aModelCheck({ files })).map((b) => b.code)).toContain('NO_THUMBNAIL');
  });

  // An animation has no thumbnail, and must not be asked for one (04 §4.5).
  it('does not ask an animation for a thumbnail', () => {
    expect(publishBlockers(anAnimationCheck()).map((b) => b.code)).not.toContain('NO_THUMBNAIL');
  });

  it('blocks an entity with no rig', () => {
    expect(publishBlockers(aModelCheck({ rigId: null })).map((b) => b.code)).toContain(
      'NO_RIG_ASSIGNED',
    );
  });

  // Decision 0024: a static model has no skeleton for a rig to name.
  it('does not ask a static model for a rig', () => {
    expect(messages(aModelCheck({ rigId: null, fileBones: [] }))).toEqual([]);
  });

  it('still asks a model with a skeleton for one, and one not yet converted', () => {
    expect(messages(aModelCheck({ rigId: null, fileBones: ['Hips'] }))).toEqual(['Не выбран риг.']);
    expect(messages(aModelCheck({ rigId: null }))).toEqual(['Не выбран риг.']);
  });

  it('blocks an animation with no command', () => {
    expect(messages(anAnimationCheck({ command: '' }))).toContain('Не задана команда.');
  });
});

describe('OUTPUT_FORMAT_MISSING (11 §11.4)', () => {
  // Widening OUTPUT_FORMATS is meant to make older records unpublishable until
  // they are regenerated.
  it('blocks a record that predates a widened OUTPUT_FORMATS', () => {
    const blockers = publishBlockers(aModelCheck({ requiredFormats: ['glb', 'usdz'] }));

    expect(blockers.map((b) => b.code)).toEqual(['OUTPUT_FORMAT_MISSING']);
    expect(blockers[0]!.message).toContain('usdz');
    // The message says what to do about it (06 §6.3a).
    expect(blockers[0]!.message).toContain('Перегенерировать');
  });

  it('names every missing format, not just the first', () => {
    const files = modelFiles({ outputs: {} });
    const blockers = publishBlockers(aModelCheck({ files, requiredFormats: ['glb', 'usdz'] }));

    expect(blockers.filter((b) => b.code === 'OUTPUT_FORMAT_MISSING')).toHaveLength(2);
  });

  // Narrowing the set requires nothing and deletes nothing.
  it('does not block a record with more formats than are required', () => {
    const glb = aFileRef({ path: 'drafts/models/mdl_x/up_1/model.glb' });
    const files = modelFiles({
      outputs: { glb, usdz: aFileRef({ path: 'drafts/models/mdl_x/up_1/model.usdz' }) },
    });

    expect(publishBlockers(aModelCheck({ files, requiredFormats: ['glb'] }))).toEqual([]);
  });

  // 11 §11.4: OBJ has no skeleton and no animation, so no animation has one.
  it('does not ask an animation for obj, even when OUTPUT_FORMATS lists it', () => {
    const at = (name: string) => aFileRef({ path: `drafts/animations/anim_x/up_1/${name}` });
    const files = {
      canonical: at('animation.glb'),
      outputs: { glb: at('animation.glb'), usdz: at('animation.usdz'), fbx: at('animation.fbx') },
    };

    expect(
      publishBlockers(anAnimationCheck({ files, requiredFormats: ['glb', 'usdz', 'fbx', 'obj'] })),
    ).toEqual([]);
  });

  it('does ask a model for obj', () => {
    expect(messages(aModelCheck({ requiredFormats: ['glb', 'obj'] }))).toEqual([
      expect.stringContaining('obj'),
    ]);
  });
});

describe('COMMAND_TAKEN (03 §3.5 invariant 3)', () => {
  it('blocks when another published animation on the rig holds the command', () => {
    const blockers = publishBlockers(
      anAnimationCheck({ publishedCommandsOnRig: new Map([['sit', 'anim_other']]) }),
    );

    expect(blockers.map((b) => b.code)).toEqual(['COMMAND_TAKEN']);
    // Naming the holder is what lets the operator go and look at it.
    expect(blockers[0]!.message).toContain('anim_other');
  });

  // Republishing an animation must not be blocked by its own command.
  it('does not block an animation that already holds the command itself', () => {
    expect(
      publishBlockers(
        anAnimationCheck({ publishedCommandsOnRig: new Map([['sit', 'anim_x']]) }),
      ),
    ).toEqual([]);
  });

  it('does not block when the command is held on a different rig', () => {
    // The map is per rig, so a command held elsewhere is simply not in it.
    expect(
      publishBlockers(
        anAnimationCheck({ publishedCommandsOnRig: new Map([['walk', 'anim_other']]) }),
      ),
    ).toEqual([]);
  });
});

describe('validation status', () => {
  it('blocks on an error', () => {
    const validation: Validation = {
      status: 'error',
      issues: [{ code: 'BONES_MISSING', severity: 'error', message: '…' }],
      checkedAt: T_CREATED,
    };

    expect(messages(aModelCheck({ validation }))).toContain('Проверка не пройдена: BONES_MISSING.');
  });

  it('blocks while validation is still pending', () => {
    const validation: Validation = { status: 'pending', issues: [], checkedAt: T_CREATED };

    expect(messages(aModelCheck({ validation }))).toContain('Проверка ещё не выполнена.');
  });

  // 04 §4.5: "validation not error". A warning is a flag, not a refusal.
  it('does not block on warnings', () => {
    const validation: Validation = {
      status: 'warn',
      issues: [{ code: 'TRI_HIGH', severity: 'warn', message: '…' }],
      checkedAt: T_CREATED,
    };

    expect(publishBlockers(aModelCheck({ validation }))).toEqual([]);
  });
});

describe('the whole list at once (06 §6.3)', () => {
  // Returning the first blocker would mean the operator fixes them one round
  // trip at a time.
  it('reports every unmet requirement together', () => {
    const blockers = publishBlockers(
      aModelCheck({
        files: { outputs: {} },
        rigId: null,
        requiredFormats: ['glb', 'usdz'],
        validation: { status: 'pending', issues: [], checkedAt: T_CREATED },
      }),
    );

    expect(blockers.length).toBeGreaterThanOrEqual(5);
    expect(blockers.map((b) => b.code)).toContain('NO_THUMBNAIL');
    expect(blockers.map((b) => b.code)).toContain('NO_RIG_ASSIGNED');
    expect(blockers.map((b) => b.code)).toContain('OUTPUT_FORMAT_MISSING');
    expect(canPublish(aModelCheck({ files: { outputs: {} }, rigId: null }))).toBe(false);
  });
});
