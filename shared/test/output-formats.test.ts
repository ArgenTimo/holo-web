import { describe, expect, it } from 'vitest';

import {
  DEFAULT_OUTPUT_FORMATS,
  InvalidOutputFormatsError,
  missingOutputFormats,
  parseOutputFormats,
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
