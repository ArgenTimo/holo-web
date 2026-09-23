import { describe, expect, it } from 'vitest';

import { ID_PREFIXES, isEntityId, newId, ulid } from '../src/ids';

describe('newId', () => {
  it('produces the prefixes the API examples show (05 §5.2)', () => {
    expect(newId('models')).toMatch(/^mdl_/);
    expect(newId('animations')).toMatch(/^anim_/);
    expect(newId('rigs')).toMatch(/^rig_/);
    expect(newId('jobs')).toMatch(/^job_/);
  });

  it('produces ids of a fixed length and alphabet', () => {
    for (const kind of Object.keys(ID_PREFIXES) as (keyof typeof ID_PREFIXES)[]) {
      const id = newId(kind);
      expect(isEntityId(id)).toBe(true);
      expect(id).toBe(ID_PREFIXES[kind] + id.slice(ID_PREFIXES[kind].length));
    }
  });

  // The catalog sorts by id (decisions/0007). If ids did not sort by time, that
  // order would be arbitrary rather than merely stable.
  it('sorts lexically in time order', () => {
    const early = newId('models', 1_600_000_000_000);
    const later = newId('models', 1_700_000_000_000);

    expect(early < later).toBe(true);
  });

  it('does not collide across a burst at the same millisecond', () => {
    const ids = new Set(Array.from({ length: 5000 }, () => newId('models', 1_700_000_000_000)));

    expect(ids.size).toBe(5000);
  });

  it('avoids the ambiguous Crockford characters', () => {
    const body = ulid();
    for (const c of 'ILOU') expect(body).not.toContain(c);
  });
});

describe('isEntityId', () => {
  it.each([
    'mdl_01J8ZQK3W7XN2F5HRA9CVB6TDE',
    'anim_01J8ZQK3W7XN2F5HRA9CVB6TDE',
  ])('accepts %s', (id) => {
    expect(isEntityId(id)).toBe(true);
  });

  // Ids arrive from the URL in /models/{id}; anything shaped wrong is a
  // BAD_REQUEST rather than a Firestore lookup.
  it.each([
    '',
    'mdl_',
    'mdl_short',
    'models/../../meta/catalog',
    'mdl_01J8ZQK3W7XN2F5HRA9CVB6TDEE',
    'user_01J8ZQK3W7XN2F5HRA9CVB6TDE',
    'mdl_01J8ZQK3W7XN2F5HRA9CVB6TDI',
  ])('rejects %j', (id) => {
    expect(isEntityId(id)).toBe(false);
  });
});
