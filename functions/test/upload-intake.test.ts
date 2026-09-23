import { describe, expect, it } from 'vitest';

import { FILE_SIZE_LIMITS } from '@holo/shared';

import { decideIntake } from '../src/lib/upload-intake';

const MB = 1024 * 1024;

describe('a source upload', () => {
  it.each(['blend', 'fbx', 'glb', 'usdz', 'zip'])(
    'queues a conversion for .%s (11 §11.2)',
    (extension) => {
      const decision = decideIntake(
        `drafts/models/mdl_x/up_1/source.${extension}`,
        10 * MB,
      );

      expect(decision).toEqual({
        action: 'convert',
        format: extension,
        location: {
          kind: 'models',
          entityId: 'mdl_x',
          uploadId: 'up_1',
          filename: `source.${extension}`,
        },
      });
    },
  );

  // 11 §11.3 — a GLB is normalised too. One path for all formats beats a
  // special case.
  it('does not shortcut a GLB past the converter', () => {
    const decision = decideIntake('drafts/models/mdl_x/up_1/source.glb', 1 * MB);

    expect(decision.action).toBe('convert');
  });

  it('reads the extension case-insensitively', () => {
    expect(decideIntake('drafts/models/mdl_x/up_1/source.BLEND', 1 * MB).action).toBe('convert');
  });

  it('works for animations too', () => {
    const decision = decideIntake('drafts/animations/anim_x/up_9/source.fbx', 1 * MB);

    expect(decision.action).toBe('convert');
    if (decision.action !== 'convert') return;
    expect(decision.location.kind).toBe('animations');
    expect(decision.location.entityId).toBe('anim_x');
  });
});

describe('a source this service does not accept', () => {
  it.each(['max', 'ma', 'c4d', 'stl', 'dae', 'exe'])('rejects .%s', (extension) => {
    const decision = decideIntake(`drafts/models/mdl_x/up_1/source.${extension}`, 1 * MB);

    expect(decision.action).toBe('reject');
    if (decision.action !== 'reject') return;
    expect(decision.code).toBe('SOURCE_FORMAT_UNSUPPORTED');
    // The message lists what IS accepted, so the operator does not have to
    // go and find the documentation.
    expect(decision.message).toContain('blend');
  });
});

// Both would be accepted into a dead end: a bare .gltf always fails for want
// of its .bin, and an .obj has no skeleton so nothing made of it publishes.
describe('a source that can never become a publishable model', () => {
  it('rejects .obj with a reason, and queues nothing', () => {
    const decision = decideIntake('drafts/models/mdl_x/up_1/source.obj', 1 * MB);

    expect(decision.action).toBe('reject');
    if (decision.action !== 'reject') return;
    expect(decision.code).toBe('SOURCE_FORMAT_UNSUPPORTED');
    expect(decision.message).toContain('нужна модель со скелетом');
  });

  it('rejects a bare .gltf and says to send a .zip with the .bin and textures', () => {
    const decision = decideIntake('drafts/models/mdl_x/up_1/source.gltf', 1 * MB);

    expect(decision.action).toBe('reject');
    if (decision.action !== 'reject') return;
    expect(decision.code).toBe('SOURCE_FORMAT_UNSUPPORTED');
    expect(decision.message).toContain('.zip');
    expect(decision.message).toContain('.bin');
  });

  it('does not offer .obj or .gltf in the list of accepted formats', () => {
    const decision = decideIntake('drafts/models/mdl_x/up_1/source.stl', 1 * MB);

    if (decision.action !== 'reject') throw new Error('expected a rejection');
    expect(decision.message).not.toContain('obj');
    expect(decision.message).not.toContain('gltf');
  });
});

describe('size limits (04 §4.2)', () => {
  // storage.rules runs inside the client's request; a limit that exists only
  // there exists only for well-behaved clients.
  it('rejects a source over 200 MB', () => {
    const decision = decideIntake(
      'drafts/models/mdl_x/up_1/source.blend',
      FILE_SIZE_LIMITS.source + 1,
    );

    expect(decision.action).toBe('reject');
  });

  it('accepts a source exactly at the limit', () => {
    expect(
      decideIntake('drafts/models/mdl_x/up_1/source.blend', FILE_SIZE_LIMITS.source).action,
    ).toBe('convert');
  });

  it('rejects a thumbnail over 2 MB', () => {
    const decision = decideIntake(
      'drafts/models/mdl_x/up_1/thumbnail.png',
      FILE_SIZE_LIMITS.thumbnail + 1,
    );

    expect(decision.action).toBe('reject');
    if (decision.action === 'reject') expect(decision.code).toBe('NO_THUMBNAIL');
  });
});

describe('a thumbnail', () => {
  it('is recorded without queueing a conversion (04 §4.8)', () => {
    const decision = decideIntake('drafts/models/mdl_x/up_1/thumbnail.png', 400_000);

    expect(decision).toEqual({
      action: 'record-thumbnail',
      location: {
        kind: 'models',
        entityId: 'mdl_x',
        uploadId: 'up_1',
        filename: 'thumbnail.png',
      },
    });
  });
});

describe('objects this trigger must not touch', () => {
  // These are written by the converter, which records them itself; reacting
  // here would race with it.
  it.each(['model.glb', 'animation.glb', 'model.usdz', 'animation.usdz'])(
    'ignores %s',
    (filename) => {
      expect(decideIntake(`drafts/models/mdl_x/up_1/${filename}`, 1 * MB).action).toBe('ignore');
    },
  );

  it.each([
    'published/models/mdl_x/v1/model.glb',
    'drafts/models/mdl_x/source.blend',
    'drafts/rigs/rig_x/up_1/source.blend',
    'drafts/models/mdl_x/up_1/nested/source.blend',
    'source.blend',
    '',
  ])('ignores %j', (path) => {
    expect(decideIntake(path, 1 * MB).action).toBe('ignore');
  });
});
