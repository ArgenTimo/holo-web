/**
 * The contract test: everything the builder can produce must validate against
 * the JSON Schema handed to the mobile team (09 §9.2).
 *
 * The schema is generated from `shared/src/catalog.ts`, so this test is what
 * makes the generated artefact and the running code the same thing. If it ever
 * fails, either the builder drifted from the types or the committed schema is
 * stale — both are contract breaks for the other team.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import Ajv, { type ValidateFunction } from 'ajv';
import { beforeAll, describe, expect, it } from 'vitest';

import { buildCatalog } from '../src/lib/catalog-builder';
import { ProxyFileUrlStrategy } from '../src/lib/file-url-strategy';
import { aFileRef, aPublishedAnimation, aPublishedModel, aRig, anEffectPreset } from './support/fixtures';

const SCHEMA_PATH = resolve(__dirname, '../../shared/schema/catalog.schema.json');

let validate: ValidateFunction;

beforeAll(() => {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
  validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
});

function expectValid(value: unknown): void {
  const ok = validate(value);
  if (!ok) {
    throw new Error(
      `catalog does not match catalog.schema.json:\n${JSON.stringify(validate.errors, null, 2)}`,
    );
  }
  expect(ok).toBe(true);
}

const fileUrls = new ProxyFileUrlStrategy('http://192.168.1.20:5000');

describe('catalog.schema.json', () => {
  it('accepts a fully populated catalog', () => {
    const model = aPublishedModel();
    const { catalog } = buildCatalog({
      catalogVersion: 17,
      generatedAt: new Date('2026-09-21T14:03:11Z'),
      rigs: [aRig()],
      models: [
        {
          ...model,
          publishedFiles: {
            ...model.publishedFiles!,
            usdz: aFileRef({ path: 'published/models/mdl_iris/v3/model.usdz' }),
          },
          publishedSnapshot: {
            ...model.publishedSnapshot!,
            tags: ['female', 'casual'],
            defaultAnimationId: 'anim_sit',
          },
        },
      ],
      animations: [aPublishedAnimation()],
      fileUrls,
    });

    expectValid(catalog);
  });

  // Decision 0034: layers of any type, with curves and colour lists.
  it('accepts a catalog with effect presets', () => {
    const { catalog } = buildCatalog({
      catalogVersion: 3,
      generatedAt: new Date('2026-09-21T14:03:11Z'),
      rigs: [],
      models: [],
      animations: [],
      effectPresets: [anEffectPreset({ inUi: true, order: 1 })],
      fileUrls,
    });

    expect(catalog.effect_presets).toHaveLength(1);
    expectValid(catalog);
  });

  it('rejects a catalog without effect_presets', () => {
    const { catalog } = buildCatalog({
      catalogVersion: 0,
      generatedAt: new Date('2026-09-21T14:03:11Z'),
      rigs: [],
      models: [],
      animations: [],
      fileUrls,
    });

    const broken = JSON.parse(JSON.stringify(catalog));
    delete broken.effect_presets;

    expect(validate(broken)).toBe(false);
    expect(JSON.stringify(validate.errors)).toContain('effect_presets');
  });

  it('accepts an empty catalog', () => {
    const { catalog } = buildCatalog({
      catalogVersion: 0,
      generatedAt: new Date('2026-09-21T14:03:11Z'),
      rigs: [],
      models: [],
      animations: [],
      fileUrls,
    });

    expectValid(catalog);
    expect(catalog).toMatchObject({ models: [], animations: [], rigs: [], effect_presets: [] });
  });

  it.each([
    'idle',
    'locomotion',
    'pose',
    'gesture',
    'interaction',
  ] as const)('accepts the %s animation category', (category) => {
    const animation = aPublishedAnimation();
    const { catalog } = buildCatalog({
      catalogVersion: 1,
      generatedAt: new Date('2026-09-21T14:03:11Z'),
      rigs: [aRig()],
      models: [],
      animations: [
        { ...animation, publishedSnapshot: { ...animation.publishedSnapshot!, category } },
      ],
      fileUrls,
    });

    expectValid(catalog);
    expect(catalog.animations[0]!.category).toBe(category);
  });

  // The schema is the contract; a catalog missing a required field must be
  // rejected by it, otherwise the test above proves nothing.
  it('rejects a model with unlocked_by removed', () => {
    const { catalog } = buildCatalog({
      catalogVersion: 1,
      generatedAt: new Date('2026-09-21T14:03:11Z'),
      rigs: [aRig()],
      models: [aPublishedModel()],
      animations: [],
      fileUrls,
    });

    const broken = JSON.parse(JSON.stringify(catalog));
    delete broken.models[0].unlocked_by;

    expect(validate(broken)).toBe(false);
    expect(JSON.stringify(validate.errors)).toContain('unlocked_by');
  });

  it('rejects a catalog with a non-runtime file format', () => {
    const { catalog } = buildCatalog({
      catalogVersion: 1,
      generatedAt: new Date('2026-09-21T14:03:11Z'),
      rigs: [aRig()],
      models: [aPublishedModel()],
      animations: [],
      fileUrls,
    });

    const broken = JSON.parse(JSON.stringify(catalog));
    broken.models[0].files[0].format = 'blend';

    expect(validate(broken)).toBe(false);
  });
});
