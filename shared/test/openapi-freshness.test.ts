/**
 * web/public/api-docs/openapi.json is what the Swagger UI page shows to
 * whoever the API is shared with (docs/SHARING.md). Stale, it documents an API
 * that is not there.
 */
import { describe, expect, it } from 'vitest';

// @ts-expect-error -- plain ESM script, no type declarations by design.
import { generateOpenApi, readCommittedOpenApi } from '../scripts/generate-openapi.mjs';

describe('web/public/api-docs/openapi.json', () => {
  it('matches what the current types generate', () => {
    const generated: string = generateOpenApi();
    const committed: string | null = readCommittedOpenApi();

    expect(committed).not.toBeNull();
    if (generated !== committed) {
      throw new Error('openapi.json is stale. Run `npm run schema` and commit the result.');
    }
  });

  it('resolves every schema it refers to', () => {
    const document = JSON.parse(generateOpenApi());
    const referenced = [...JSON.stringify(document).matchAll(/#\/components\/schemas\/(\w+)/g)].map(
      (match) => match[1],
    );

    expect(referenced.length).toBeGreaterThan(0);
    expect(referenced.filter((name) => !(name in document.components.schemas))).toEqual([]);
  });

  it('describes the catalog with the same required fields as catalog.schema.json', () => {
    const model = JSON.parse(generateOpenApi()).components.schemas.CatalogModel;

    expect(model.required).toEqual(expect.arrayContaining(['unlocked_by', 'capabilities', 'min_app_version']));
  });
});
