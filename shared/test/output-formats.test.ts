import { describe, expect, it } from 'vitest';

import {
  DEFAULT_OUTPUT_FORMATS,
  FILE_CONTENT_TYPES,
  InvalidOutputFormatsError,
  formatsForKind,
  missingOutputFormats,
  outputFilename,
  parseOutputFormats,
  resolveOutputFormats,
  sameOutputFormats,
} from '../src/output-formats';

describe('parseOutputFormats (11 §11.4)', () => {
  // The owner asked for all four (decision 0023).
  it('defaults to every format when unset or blank', () => {
    expect(parseOutputFormats(undefined)).toEqual(['glb', 'usdz', 'fbx', 'obj']);
    expect(parseOutputFormats('')).toEqual(['glb', 'usdz', 'fbx', 'obj']);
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
    expect(parseOutputFormats('obj,fbx,usdz,glb')).toEqual(['glb', 'usdz', 'fbx', 'obj']);
  });

  // A typo here silently changes what publishing requires, so it must not be
  // quietly dropped.
  it.each(['gltf', 'glb,gltf', 'blend', 'zip', 'dae'])('refuses %s', (raw) => {
    expect(() => parseOutputFormats(raw)).toThrow(InvalidOutputFormatsError);
  });

  it('names the offending value and the accepted ones', () => {
    expect(() => parseOutputFormats('glb,dae')).toThrow(/dae/);
    expect(() => parseOutputFormats('glb,dae')).toThrow(/glb, usdz, fbx, obj/);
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

// Decision 0023 replaced 0022: usdz is no longer switched off.
describe('resolveOutputFormats', () => {
  it('keeps usdz, without any flag', () => {
    expect(resolveOutputFormats({ OUTPUT_FORMATS: 'glb,usdz' })).toEqual(['glb', 'usdz']);
    expect(resolveOutputFormats({ OUTPUT_FORMATS: 'usdz' })).toEqual(['usdz']);
  });

  it('still fails loudly on a typo', () => {
    expect(() => resolveOutputFormats({ OUTPUT_FORMATS: 'glb,usd' })).toThrow(
      InvalidOutputFormatsError,
    );
  });
});

describe('formatsForKind (11 §11.4)', () => {
  it('offers a model every format', () => {
    expect(formatsForKind('models', ['glb', 'usdz', 'fbx', 'obj'])).toEqual(['glb', 'usdz', 'fbx', 'obj']);
  });

  // OBJ has no skeleton and no animation: an animation in it is empty.
  it('never offers an animation as obj', () => {
    expect(formatsForKind('animations', ['glb', 'usdz', 'fbx', 'obj'])).toEqual(['glb', 'usdz', 'fbx']);
    expect(formatsForKind('animations', ['obj'])).toEqual([]);
  });

  it('adds nothing that OUTPUT_FORMATS left out', () => {
    expect(formatsForKind('models', ['glb'])).toEqual(['glb']);
  });
});

describe('outputFilename', () => {
  it('names each output after its kind and format', () => {
    expect(outputFilename('models', 'glb')).toBe('model.glb');
    expect(outputFilename('models', 'fbx')).toBe('model.fbx');
    expect(outputFilename('animations', 'usdz')).toBe('animation.usdz');
  });

  // The .obj cannot embed its .mtl or textures; they travel in one archive.
  it('ships obj as a zip, and says so in the name', () => {
    expect(outputFilename('models', 'obj')).toBe('model.obj.zip');
  });

  it('has a content type for every file it can name', () => {
    for (const format of DEFAULT_OUTPUT_FORMATS) {
      const extension = outputFilename('models', format).split('.').pop() as string;
      expect(FILE_CONTENT_TYPES[extension], format).toBeDefined();
    }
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
