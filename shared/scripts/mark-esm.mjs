#!/usr/bin/env node
/**
 * Marks `dist/esm` as ESM.
 *
 * `tsc` emits ESM syntax there, but the package itself has no `"type":
 * "module"` — functions need CommonJS — so Node would read those files as
 * CommonJS and fail on the first `import`. A one-line package.json in the
 * directory is how that is scoped.
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../dist/esm/package.json');
writeFileSync(out, JSON.stringify({ type: 'module' }, null, 2) + '\n');
console.log(`marked ${out}`);
