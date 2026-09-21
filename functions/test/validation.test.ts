/**
 * 09 §9.2: "Each rule in 04 §4.4 fires on a constructed failing fixture and not
 * on a passing one."
 *
 * Every case below is the passing fixture with exactly one thing changed, which
 * is what makes "it fired" mean "that change caused it".
 */
import { describe, expect, it } from 'vitest';

import type { FileSet, RigDoc, Validation } from '@holo/shared';

import { inspectGlb, type GlbInspectionResult } from '../src/lib/gltf-metadata';
import { canPublish, publishBlockers, validateContent } from '../src/lib/validation';
import {
  DEFAULT_BONES,
  aValidAnimationGlb,
  aValidModelGlb,
  buildGlb,
  withExternalTextureUri,
} from './support/glb-fixtures';
import { T_CREATED, aFileRef, aRig } from './support/fixtures';

const RIG: RigDoc = aRig({ boneNames: [...DEFAULT_BONES], name: 'Humanoid minimal v1' });

async function validateModel(bytes: Uint8Array, rig: RigDoc | null = RIG): Promise<Validation> {
  return validateContent({ kind: 'models', rig, inspection: await inspectGlb(bytes) }, T_CREATED);
}

async function validateAnimation(
  bytes: Uint8Array,
  rig: RigDoc | null = RIG,
): Promise<Validation> {
  return validateContent(
    { kind: 'animations', rig, inspection: await inspectGlb(bytes) },
    T_CREATED,
  );
}

function codes(validation: Validation): string[] {
  return validation.issues.map((i) => i.code);
}

describe('the passing fixtures raise nothing', () => {
  it('a valid model is ok', async () => {
    const validation = await validateModel(await aValidModelGlb());

    expect(validation.status).toBe('ok');
    expect(validation.issues).toEqual([]);
  });

  it('a valid animation is ok', async () => {
    const validation = await validateAnimation(await aValidAnimationGlb());

    expect(validation.status).toBe('ok');
    expect(validation.issues).toEqual([]);
  });
});

describe('GLB_PARSE_FAILED', () => {
  it('fires on a file that is not a glTF binary', async () => {
    const validation = await validateModel(new TextEncoder().encode('not a glb'));

    expect(codes(validation)).toEqual(['GLB_PARSE_FAILED']);
    expect(validation.status).toBe('error');
  });

  it('stops there — nothing else can be judged about an unreadable file', async () => {
    const validation = await validateModel(new Uint8Array(0));

    expect(validation.issues).toHaveLength(1);
  });
});

describe('TEXTURES_MISSING (11 §11.6)', () => {
  it('fires when the GLB points at a texture file it does not carry', async () => {
    const validation = await validateModel(
      withExternalTextureUri(await aValidModelGlb(), 'textures/skin.png'),
    );

    expect(codes(validation)).toEqual(['TEXTURES_MISSING']);
    expect(validation.status).toBe('error');
    // The operator has to know which file to go and find.
    expect(validation.issues[0]!.message).toContain('textures/skin.png');
  });

  it('does not fire when the texture is embedded', async () => {
    expect(codes(await validateModel(await aValidModelGlb()))).not.toContain('TEXTURES_MISSING');
  });
});

describe('NO_SKIN', () => {
  it('fires on a model with no skinned mesh', async () => {
    const validation = await validateModel(await aValidModelGlb({ skinned: false }));

    expect(codes(validation)).toContain('NO_SKIN');
    expect(validation.status).toBe('error');
  });

  it('does not fire on a skinned model', async () => {
    expect(codes(await validateModel(await aValidModelGlb()))).not.toContain('NO_SKIN');
  });

  // An animation GLB is armature and actions only (04 §4.7).
  it('does not apply to an animation', async () => {
    expect(codes(await validateAnimation(await aValidAnimationGlb()))).not.toContain('NO_SKIN');
  });
});

describe('NO_CLIPS', () => {
  it('fires on an animation with no clips', async () => {
    const validation = await validateAnimation(await buildGlb({ meshes: false, clips: {} }));

    expect(codes(validation)).toContain('NO_CLIPS');
    expect(validation.status).toBe('error');
  });

  it('does not fire when there is a clip', async () => {
    expect(codes(await validateAnimation(await aValidAnimationGlb()))).not.toContain('NO_CLIPS');
  });

  // A model may legitimately carry no embedded clips.
  it('does not apply to a model', async () => {
    expect(codes(await validateModel(await aValidModelGlb({ clips: {} })))).not.toContain(
      'NO_CLIPS',
    );
  });
});

describe('BONES_MISSING — a model must carry every bone the rig declares', () => {
  it('fires when the model lacks a rig bone', async () => {
    const validation = await validateModel(
      await aValidModelGlb({ bones: ['Hips', 'Spine', 'Chest', 'Neck'] }),
    );

    expect(codes(validation)).toContain('BONES_MISSING');
    expect(validation.status).toBe('error');
    expect(validation.issues[0]!.message).toContain('Head');
  });

  // The mismatch that is silent at runtime: the clip plays, nothing moves.
  it('fires when a bone was renamed', async () => {
    const validation = await validateModel(
      await aValidModelGlb({ bones: ['Hips', 'Spine', 'Chest', 'Neck', 'Cranium'] }),
    );

    expect(codes(validation)).toContain('BONES_MISSING');
    expect(validation.issues.find((i) => i.code === 'BONES_MISSING')!.message).toContain('Head');
  });

  it('does not fire when every rig bone is present', async () => {
    expect(codes(await validateModel(await aValidModelGlb()))).not.toContain('BONES_MISSING');
  });

  it('cannot run without a rig, and says nothing rather than guessing', async () => {
    const validation = await validateModel(await aValidModelGlb({ bones: ['Nothing'] }), null);

    expect(codes(validation)).not.toContain('BONES_MISSING');
    expect(codes(validation)).not.toContain('BONES_EXTRA');
  });
});

describe('BONES_EXTRA — a model may carry more than the rig', () => {
  it('warns, and does not block', async () => {
    const validation = await validateModel(
      await aValidModelGlb({ bones: [...DEFAULT_BONES, 'Ponytail_01', 'Ponytail_02'] }),
    );

    expect(codes(validation)).toEqual(['BONES_EXTRA']);
    expect(validation.status).toBe('warn');
    expect(validation.issues[0]!.severity).toBe('warn');
    expect(validation.issues[0]!.message).toContain('Ponytail_01');
  });

  it('does not fire on an exact match', async () => {
    expect(codes(await validateModel(await aValidModelGlb()))).not.toContain('BONES_EXTRA');
  });

  // A renamed bone is both: one rig bone is absent, one extra bone is present.
  it('accompanies BONES_MISSING when a bone was renamed', async () => {
    const validation = await validateModel(
      await aValidModelGlb({ bones: ['Hips', 'Spine', 'Chest', 'Neck', 'Cranium'] }),
    );

    expect(codes(validation)).toEqual(['BONES_MISSING', 'BONES_EXTRA']);
  });
});

describe('BONES_MISSING — an animation may target only rig bones', () => {
  // 09 §9.1 step 8.
  it('fires on an animation with a mismatched bone name', async () => {
    const validation = await validateAnimation(
      await aValidAnimationGlb({ bones: ['Hips', 'Spine', 'Cranium'] }),
    );

    expect(codes(validation)).toContain('BONES_MISSING');
    expect(validation.status).toBe('error');
    expect(validation.issues[0]!.message).toContain('Cranium');
  });

  it('does not fire when the animation targets a subset of the rig', async () => {
    const validation = await validateAnimation(
      await aValidAnimationGlb({ bones: ['Hips', 'Spine'] }),
    );

    expect(codes(validation)).not.toContain('BONES_MISSING');
    expect(validation.status).toBe('ok');
  });

  // An animation is not a model; carrying fewer bones is normal, and
  // BONES_EXTRA is a model-only rule (04 §4.4).
  it('never raises BONES_EXTRA', async () => {
    const validation = await validateAnimation(
      await aValidAnimationGlb({ bones: ['Hips', 'Tail'] }),
    );

    expect(codes(validation)).not.toContain('BONES_EXTRA');
  });
});

describe('TRI_HIGH', () => {
  it('fires above 100 000 triangles', async () => {
    const validation = await validateModel(await aValidModelGlb({ triangles: 100_002 }));

    expect(codes(validation)).toContain('TRI_HIGH');
    expect(validation.status).toBe('warn');
  });

  it('does not fire at the threshold', async () => {
    expect(codes(await validateModel(await aValidModelGlb({ triangles: 100_000 })))).not.toContain(
      'TRI_HIGH',
    );
  });
});

describe('TEXTURE_LARGE', () => {
  it('fires above 4096px', async () => {
    expect(codes(await validateModel(await aValidModelGlb({ textureSize: 8192 })))).toContain(
      'TEXTURE_LARGE',
    );
  });

  it('does not fire at the threshold', async () => {
    expect(codes(await validateModel(await aValidModelGlb({ textureSize: 4096 })))).not.toContain(
      'TEXTURE_LARGE',
    );
  });
});

describe('HEIGHT_IMPLAUSIBLE', () => {
  // Centimetres exported as metres is the usual cause (04 §4.4).
  it.each([0.05, 170])('fires at %s m', async (heightM) => {
    const validation = await validateModel(await aValidModelGlb({ heightM }));

    expect(codes(validation)).toContain('HEIGHT_IMPLAUSIBLE');
    expect(validation.status).toBe('warn');
  });

  it.each([0.1, 1.7, 3.0])('does not fire at %s m', async (heightM) => {
    expect(codes(await validateModel(await aValidModelGlb({ heightM })))).not.toContain(
      'HEIGHT_IMPLAUSIBLE',
    );
  });
});

describe('TEXTURES_NONE (11 §11.6)', () => {
  it('warns when no material uses a texture', async () => {
    const validation = await validateModel(await aValidModelGlb({ textureSize: null }));

    expect(codes(validation)).toContain('TEXTURES_NONE');
    // An untextured model is legitimate; it is flagged, not refused.
    expect(validation.status).toBe('warn');
  });

  it('does not fire when there is a texture', async () => {
    expect(codes(await validateModel(await aValidModelGlb()))).not.toContain('TEXTURES_NONE');
  });
});

describe('status', () => {
  it('is error when any issue is an error, even alongside warnings', async () => {
    const validation = await validateModel(
      await aValidModelGlb({ skinned: false, textureSize: null, heightM: 0.02 }),
    );

    expect(validation.status).toBe('error');
    expect(codes(validation)).toContain('NO_SKIN');
    expect(codes(validation)).toContain('TEXTURES_NONE');
  });

  it('is warn when there are only warnings', async () => {
    expect((await validateModel(await aValidModelGlb({ textureSize: null }))).status).toBe('warn');
  });

  it('records when the check ran', async () => {
    expect((await validateModel(await aValidModelGlb())).checkedAt).toBe(T_CREATED);
  });
});
