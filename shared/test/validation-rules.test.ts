/**
 * 09 §9.2: "Each rule in 04 §4.4 fires on a constructed failing fixture and not
 * on a passing one."
 *
 * Every case is the passing inspection with exactly one field changed, which is
 * what makes "the rule fired" mean "that change caused it". Turning a real GLB
 * into an inspection is the converter's job and is tested there.
 */
import { describe, expect, it } from 'vitest';

import type { RigDoc, Validation } from '../src/domain';
import { recheckBones, validateContent } from '../src/validation-rules';
import {
  DEFAULT_BONES,
  T_CREATED,
  aModelInspection,
  aRig,
  anAnimationInspection,
  ok,
} from './support/fixtures';
import type { GlbInspection } from '../src/glb-inspection';

const RIG: RigDoc = aRig();

function model(
  overrides: Partial<GlbInspection> = {},
  rig: RigDoc | null = RIG,
  missingTextures?: string[],
): Validation {
  return validateContent(
    {
      kind: 'models',
      rig,
      inspection: ok(aModelInspection(overrides)),
      ...(missingTextures ? { missingTextures } : {}),
    },
    T_CREATED,
  );
}

function animation(overrides: Partial<GlbInspection> = {}, rig: RigDoc | null = RIG): Validation {
  return validateContent(
    { kind: 'animations', rig, inspection: ok(anAnimationInspection(overrides)) },
    T_CREATED,
  );
}

function codes(validation: Validation): string[] {
  return validation.issues.map((i) => i.code);
}

describe('the passing fixtures raise nothing', () => {
  it('a valid model is ok', () => {
    expect(model()).toEqual({ status: 'ok', issues: [], checkedAt: T_CREATED });
  });

  it('a valid animation is ok', () => {
    expect(animation().status).toBe('ok');
  });
});

describe('GLB_PARSE_FAILED', () => {
  it('fires on a file that is not a readable glTF binary', () => {
    const validation = validateContent(
      { kind: 'models', rig: RIG, inspection: { ok: false, reason: 'parse-failed', error: 'bad magic' } },
      T_CREATED,
    );

    expect(codes(validation)).toEqual(['GLB_PARSE_FAILED']);
    expect(validation.status).toBe('error');
    expect(validation.issues[0]!.message).toContain('bad magic');
  });

  it('stops there — nothing else can be judged about an unreadable file', () => {
    const validation = validateContent(
      { kind: 'models', rig: RIG, inspection: { ok: false, reason: 'parse-failed', error: 'x' } },
      T_CREATED,
    );

    expect(validation.issues).toHaveLength(1);
  });
});

describe('TEXTURES_MISSING (11 §11.6)', () => {
  it('fires when the GLB points at texture files it does not carry', () => {
    const validation = validateContent(
      {
        kind: 'models',
        rig: RIG,
        inspection: { ok: false, reason: 'textures-missing', missingTextures: ['tex/skin.png'], error: 'x' },
      },
      T_CREATED,
    );

    expect(codes(validation)).toEqual(['TEXTURES_MISSING']);
    expect(validation.status).toBe('error');
    // The operator has to know which file to go and find.
    expect(validation.issues[0]!.message).toContain('tex/skin.png');
  });

  // An unpacked texture is not visible in the exported GLB — it simply is not
  // there — so the converter carries the list across.
  it('fires on images the converter could not resolve, even though the GLB parses', () => {
    const validation = model({}, RIG, ['//skin_diffuse.png']);

    expect(codes(validation)).toContain('TEXTURES_MISSING');
    expect(validation.status).toBe('error');
    expect(validation.issues[0]!.message).toContain('skin_diffuse.png');
  });

  it('does not fire when nothing is missing', () => {
    expect(codes(model())).not.toContain('TEXTURES_MISSING');
  });
});

describe('NO_SKIN', () => {
  // Decision 0024: a static model is allowed — it cannot be animated, and
  // the operator is told so.
  it('warns on a model with no skinned mesh: a static model', () => {
    const validation = model({ hasSkin: false });

    expect(codes(validation)).toContain('NO_SKIN');
    expect(validation.status).toBe('warn');
  });

  it('does not fire on a skinned model', () => {
    expect(codes(model())).not.toContain('NO_SKIN');
  });

  // An animation GLB is armature and actions only (04 §4.7).
  it('does not apply to an animation', () => {
    expect(codes(animation({ hasSkin: false }))).not.toContain('NO_SKIN');
  });
});

describe('NO_CLIPS', () => {
  it('fires on an animation with no clips', () => {
    const validation = animation({ clips: [] });

    expect(codes(validation)).toContain('NO_CLIPS');
    expect(validation.status).toBe('error');
  });

  it('does not fire when there is a clip', () => {
    expect(codes(animation())).not.toContain('NO_CLIPS');
  });

  // A model may legitimately carry no embedded clips.
  it('does not apply to a model', () => {
    expect(codes(model({ clips: [] }))).not.toContain('NO_CLIPS');
  });
});

describe('BONES_MISSING — a model must carry every bone the rig declares', () => {
  it('fires when the model lacks a rig bone', () => {
    const validation = model({ boneNames: ['Hips', 'Spine', 'Chest', 'Neck'] });

    expect(codes(validation)).toContain('BONES_MISSING');
    expect(validation.status).toBe('error');
    expect(validation.issues[0]!.message).toContain('Head');
  });

  // The mismatch that is silent at runtime: the clip plays, nothing moves.
  it('fires when a bone was renamed', () => {
    const validation = model({ boneNames: ['Hips', 'Spine', 'Chest', 'Neck', 'Cranium'] });

    expect(validation.issues.find((i) => i.code === 'BONES_MISSING')!.message).toContain('Head');
  });

  it('does not fire when every rig bone is present', () => {
    expect(codes(model())).not.toContain('BONES_MISSING');
  });

  it('cannot run without a rig, and says nothing rather than guessing', () => {
    const validation = model({ boneNames: ['Nothing'] }, null);

    expect(codes(validation)).not.toContain('BONES_MISSING');
    expect(codes(validation)).not.toContain('BONES_EXTRA');
  });
});

describe('BONES_EXTRA — a model may carry more than the rig', () => {
  it('warns, and does not block', () => {
    const validation = model({ boneNames: [...DEFAULT_BONES, 'Ponytail_01', 'Ponytail_02'] });

    expect(codes(validation)).toEqual(['BONES_EXTRA']);
    expect(validation.status).toBe('warn');
    expect(validation.issues[0]!.severity).toBe('warn');
    expect(validation.issues[0]!.message).toContain('Ponytail_01');
  });

  it('does not fire on an exact match', () => {
    expect(codes(model())).not.toContain('BONES_EXTRA');
  });

  // A renamed bone is both: one rig bone absent, one extra bone present.
  it('accompanies BONES_MISSING when a bone was renamed', () => {
    expect(codes(model({ boneNames: ['Hips', 'Spine', 'Chest', 'Neck', 'Cranium'] }))).toEqual([
      'BONES_MISSING',
      'BONES_EXTRA',
    ]);
  });
});

describe('BONES_MISSING — an animation may target only rig bones', () => {
  // 09 §9.1 step 8.
  it('fires on an animation with a mismatched bone name', () => {
    const validation = animation({ boneNames: ['Hips', 'Spine', 'Cranium'] });

    expect(codes(validation)).toContain('BONES_MISSING');
    expect(validation.status).toBe('error');
    expect(validation.issues[0]!.message).toContain('Cranium');
  });

  it('does not fire when the animation targets a subset of the rig', () => {
    expect(animation({ boneNames: ['Hips', 'Spine'] }).status).toBe('ok');
  });

  // Carrying fewer bones is normal for an animation; BONES_EXTRA is model-only.
  it('never raises BONES_EXTRA', () => {
    expect(codes(animation({ boneNames: ['Hips', 'Tail'] }))).not.toContain('BONES_EXTRA');
  });
});

describe('TRI_HIGH', () => {
  it('fires above 100 000 triangles', () => {
    const validation = model({ triangleCount: 100_001 });

    expect(codes(validation)).toContain('TRI_HIGH');
    expect(validation.status).toBe('warn');
  });

  it('does not fire at the threshold', () => {
    expect(codes(model({ triangleCount: 100_000 }))).not.toContain('TRI_HIGH');
  });
});

describe('TEXTURE_LARGE', () => {
  it('fires above 4096px', () => {
    expect(codes(model({ textureMaxSize: 8192 }))).toContain('TEXTURE_LARGE');
  });

  it('does not fire at the threshold', () => {
    expect(codes(model({ textureMaxSize: 4096 }))).not.toContain('TEXTURE_LARGE');
  });

  it('does not fire when there are no textures to measure', () => {
    expect(codes(model({ textureMaxSize: null, textureCount: 0 }))).not.toContain('TEXTURE_LARGE');
  });
});

describe('HEIGHT_IMPLAUSIBLE', () => {
  // Centimetres exported as metres is the usual cause (04 §4.4).
  it.each([0.05, 170])('fires at %s m', (heightM) => {
    const validation = model({ heightM });

    expect(codes(validation)).toContain('HEIGHT_IMPLAUSIBLE');
    expect(validation.status).toBe('warn');
  });

  it.each([0.1, 1.7, 3.0])('does not fire at %s m', (heightM) => {
    expect(codes(model({ heightM }))).not.toContain('HEIGHT_IMPLAUSIBLE');
  });
});

describe('TEXTURES_NONE (11 §11.6)', () => {
  it('warns when no material uses a texture', () => {
    const validation = model({ textureCount: 0, textureMaxSize: null });

    expect(codes(validation)).toContain('TEXTURES_NONE');
    // An untextured model is legitimate; it is flagged, not refused.
    expect(validation.status).toBe('warn');
  });

  it('does not fire when there is a texture', () => {
    expect(codes(model())).not.toContain('TEXTURES_NONE');
  });
});

describe('status', () => {
  it('is error when any issue is an error, even alongside warnings', () => {
    const validation = model({ textureCount: 0, heightM: 0.02 }, RIG, ['skin.png']);

    expect(validation.status).toBe('error');
    expect(codes(validation)).toContain('TEXTURES_MISSING');
    expect(codes(validation)).toContain('TEXTURES_NONE');
  });

  it('is warn when there are only warnings', () => {
    expect(model({ textureCount: 0 }).status).toBe('warn');
  });

  it('records when the check ran', () => {
    expect(model().checkedAt).toBe(T_CREATED);
  });
});

// 04 §4.6 — found 2026-09-28: a Rigify character converted with no rig was
// then given the 5-bone sample rig, stayed `ok`, and was offered for publish.
describe('recheckBones — the bone checks against the rig a record has now', () => {
  const RIGIFY = ['root', 'hips', 'chest', 'neck', 'head', 'DEF-spine'];
  const T_LATER = { seconds: 2, nanoseconds: 0 } as unknown as typeof T_CREATED;

  it('catches a rig chosen after conversion whose bones the file does not have', () => {
    const convertedWithoutRig = model({ boneNames: RIGIFY }, null);
    expect(convertedWithoutRig.status).toBe('ok');

    const rechecked = recheckBones(convertedWithoutRig, 'models', RIG, RIGIFY, T_LATER);

    expect(rechecked.status).toBe('error');
    // Missing the rig's bones is the error; the file's own bones beyond the
    // rig are the usual warning beside it.
    expect(codes(rechecked).sort()).toEqual(['BONES_EXTRA', 'BONES_MISSING']);
    expect(rechecked.checkedAt).toBe(T_LATER);
  });

  it('clears the bone error when the rig is changed to one that matches', () => {
    const wrong = model({ boneNames: RIGIFY }, aRig({ boneNames: ['Hips', 'Spine'] }));
    expect(codes(wrong)).toContain('BONES_MISSING');

    const rechecked = recheckBones(wrong, 'models', aRig({ boneNames: RIGIFY, rootBone: 'root' }), RIGIFY, T_LATER);

    expect(rechecked.status).toBe('ok');
    expect(rechecked.issues).toEqual([]);
  });

  it('drops the bone checks when the rig is removed, and keeps everything else', () => {
    const both = model({ boneNames: RIGIFY, triangleCount: 999_999 }, RIG);
    expect(codes(both).sort()).toEqual(['BONES_EXTRA', 'BONES_MISSING', 'TRI_HIGH']);

    const rechecked = recheckBones(both, 'models', null, RIGIFY, T_LATER);

    expect(codes(rechecked)).toEqual(['TRI_HIGH']);
    expect(rechecked.status).toBe('warn');
  });

  it('applies the animation direction: bones outside the rig', () => {
    const converted = animation({ boneNames: [...DEFAULT_BONES, 'Tail'] }, null);

    expect(codes(recheckBones(converted, 'animations', RIG, [...DEFAULT_BONES, 'Tail'], T_LATER))).toEqual([
      'BONES_MISSING',
    ]);
  });

  // Before the first conversion there is nothing to check; the converter will
  // check the file against whatever rig the record has when it runs.
  it('leaves a pending validation, or one with no file bones yet, alone', () => {
    const pending: Validation = { status: 'pending', issues: [], checkedAt: T_CREATED };
    expect(recheckBones(pending, 'models', RIG, RIGIFY, T_LATER)).toBe(pending);

    const converted = model({}, null);
    expect(recheckBones(converted, 'models', RIG, null, T_LATER)).toBe(converted);
  });
});
