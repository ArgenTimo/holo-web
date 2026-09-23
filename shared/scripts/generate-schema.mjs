#!/usr/bin/env node
/**
 * Generates shared/schema/catalog.schema.json from shared/src/catalog.ts.
 *
 * The schema is committed and handed to the mobile team (02 §2.2). It is
 * generated rather than written so it can never drift from the types the
 * catalog builder actually produces; `--check` fails instead of writing, which
 * is what the freshness test uses.
 */
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGenerator } from 'ts-json-schema-generator';

const here = dirname(fileURLToPath(import.meta.url));
export const PACKAGE_ROOT = resolve(here, '..');
export const SCHEMA_PATH = resolve(PACKAGE_ROOT, 'schema/catalog.schema.json');

/** @returns the schema document, serialised exactly as it is committed. */
export function generateCatalogSchema() {
  const schema = createGenerator({
    path: resolve(PACKAGE_ROOT, 'src/catalog.ts'),
    tsconfig: resolve(PACKAGE_ROOT, 'tsconfig.json'),
    type: 'Catalog',
    // `additionalProperties` is deliberately left open: the app must tolerate
    // fields added later, exactly as 05 §5.2 requires it to ignore unknown
    // capability values. A closed schema would break every old client on any
    // additive change.
    expose: 'export',
    topRef: true,
    jsDoc: 'extended',
    skipTypeCheck: false,
    additionalProperties: true,
  }).createSchema('Catalog');

  schema.$id = 'https://holo-web.local/schema/catalog.schema.json';
  schema.title = 'holo-web catalog';
  schema.description =
    'Response of GET {PUBLIC_BASE_URL}/api/v1/catalog. Generated from shared/src/catalog.ts — do not edit by hand.';

  return JSON.stringify(schema, null, 2) + '\n';
}

export function readCommittedSchema() {
  return existsSync(SCHEMA_PATH) ? readFileSync(SCHEMA_PATH, 'utf8') : null;
}

function main() {
  const check = process.argv.includes('--check');
  const generated = generateCatalogSchema();
  const committed = readCommittedSchema();

  if (generated === committed) {
    console.log(`unchanged: ${SCHEMA_PATH}`);
    return;
  }

  if (check) {
    console.error(
      'catalog.schema.json is out of date. Run `npm run schema` and commit the result.',
    );
    process.exit(1);
  }

  writeFileSync(SCHEMA_PATH, generated);
  console.log(`updated: ${SCHEMA_PATH}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
