import { describe, expect, it } from 'vitest';

import {
  DEFAULT_OUTPUT_FORMATS,
  InvalidOutputFormatsError,
  missingOutputFormats,
  parseOutputFormats,
  resolveOutputFormats,
  sameOutputFormats,
} from '../src/output-formats';

describe('parseOutputFormats (11 §11.4)', () => {
  it('defaults to glb when unset or blank', () => {
    expect(parseOutputFormats(undefined)).toEqual(['glb']);
    expect(parseOutputFormats('')).toEqual(['glb']);
    expect(parseOutputFormats('   ')).toEqual([...DEFAULT_OUTPUT_FORMATS]);
  });

  it('parses a list, tolerating spacing and case', () => {
    expect(parseOutputFormats('glb,usdz')).toEqual(['glb', 'usdz']);
    expect(parseOutputFormats(' GLB , Usdz ')).toEqual(['glb', 'usdz']);
    expect(parseOutputFormats('usdz')).toEqual(['usdz']);
  });

  // The order must not depend on how it was typed: it decides file order in
  // every catalog entry and what publish requires.
  it('normalises order and removes duplicates', () => {
    expect(parseOutputFormats('usdz,glb')).toEqual(['glb', 'usdz']);
    expect(parseOutputFormats('glb,glb,usdz')).toEqual(['glb', 'usdz']);
  });

  // A typo here silently changes what publishing requires, so it must not be
  // quietly dropped.
  it.each(['gltf', 'fbx', 'glb,gltf', 'blend'])('refuses %s', (raw) => {
    expect(() => parseOutputFormats(raw)).toThrow(InvalidOutputFormatsError);
  });

  it('names the offending value and the accepted ones', () => {
    expect(() => parseOutputFormats('glb,fbx')).toThrow(/fbx/);
    expect(() => parseOutputFormats('glb,fbx')).toThrow(/usdz/);
  });

  it('refuses a list of separators alone', () => {
    expect(() => parseOutputFormats(',,,')).toThrow(InvalidOutputFormatsError);
  });
});

describe('missingOutputFormats', () => {
  it('reports nothing when every required format is present', () => {
    expect(missingOutputFormats({ glb: {}, usdz: {} }, ['glb', 'usdz'])).toEqual([]);
  });

  // Widening OUTPUT_FORMATS makes existing records unpublishable until they are
  // regenerated — deliberately (04 §4.5).
  it('reports the format a record predating a widened set is missing', () => {
    expect(missingOutputFormats({ glb: {} }, ['glb', 'usdz'])).toEqual(['usdz']);
  });

  // Narrowing the set deletes nothing and requires nothing.
  it('reports nothing when a record has more formats than are required', () => {
    expect(missingOutputFormats({ glb: {}, usdz: {} }, ['glb'])).toEqual([]);
  });

  it('reports everything for a record with no outputs at all', () => {
    expect(missingOutputFormats({}, ['glb', 'usdz'])).toEqual(['glb', 'usdz']);
  });
});

// Decision 0022: USDZ is disabled until it has been seen on a device.
describe('resolveOutputFormats', () => {
  it('drops usdz from OUTPUT_FORMATS and says it did', () => {
    expect(resolveOutputFormats({ OUTPUT_FORMATS: 'glb,usdz' })).toEqual({
      formats: ['glb'],
      disabled: ['usdz'],
    });
  });

  it('falls back to glb when usdz was the only thing listed', () => {
    expect(resolveOutputFormats({ OUTPUT_FORMATS: 'usdz' }).formats).toEqual(['glb']);
  });

  it('keeps usdz only behind the explicit flag', () => {
    expect(
      resolveOutputFormats({ OUTPUT_FORMATS: 'glb,usdz', HOLO_ENABLE_UNVERIFIED_USDZ: '1' }),
    ).toEqual({ formats: ['glb', 'usdz'], disabled: [] });
  });

  it('does not accept a flag that is merely present', () => {
    expect(
      resolveOutputFormats({ OUTPUT_FORMATS: 'glb,usdz', HOLO_ENABLE_UNVERIFIED_USDZ: 'true' })
        .formats,
    ).toEqual(['glb']);
  });

  it('still fails loudly on a typo', () => {
    expect(() => resolveOutputFormats({ OUTPUT_FORMATS: 'glb,usd' })).toThrow(
      InvalidOutputFormatsError,
    );
  });
});

describe('sameOutputFormats', () => {
  it('ignores order', () => {
    expect(sameOutputFormats(['glb', 'usdz'], ['usdz', 'glb'])).toBe(true);
  });

  it('sees a missing or an extra format', () => {
    expect(sameOutputFormats(['glb'], ['glb', 'usdz'])).toBe(false);
    expect(sameOutputFormats(['glb', 'usdz'], ['glb'])).toBe(false);
  });
});
