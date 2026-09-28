/**
 * The committed schema is the artefact the mobile team builds against
 * (02 §2.2). If it can go stale, they are building against a lie.
 */
import { describe, expect, it } from 'vitest';

// @ts-expect-error -- plain ESM script, no type declarations by design.
import { generateCatalogSchema, readCommittedSchema } from '../scripts/generate-schema.mjs';

describe('shared/schema/catalog.schema.json', () => {
  it('matches what the current types generate', () => {
    const generated: string = generateCatalogSchema();
    const committed: string | null = readCommittedSchema();

    expect(committed).not.toBeNull();
    if (generated !== committed) {
      throw new Error(
        'catalog.schema.json is stale. Run `npm run schema` and commit the result.',
      );
    }
    expect(generated).toBe(committed);
  });

  it('requires the fields that are expensive to reverse (01 §1.5)', () => {
    const schema = JSON.parse(generateCatalogSchema());
    const model = schema.definitions.CatalogModel;

    expect(model.required).toContain('unlocked_by');
    expect(model.required).toContain('capabilities');
    expect(model.required).toContain('min_app_version');
  });

  it('offers no way to describe a .blend file', () => {
    const schema = JSON.parse(generateCatalogSchema());

    expect(schema.definitions.RuntimeFormat.enum).toEqual(['glb', 'usdz', 'fbx', 'obj']);
  });
});
