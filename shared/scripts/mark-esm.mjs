#!/usr/bin/env node
/**
 * Makes `dist/esm` loadable by Node, not only by a bundler.
 *
 * Two things are wrong with what `tsc` emits there:
 *
 * 1. The package has no `"type": "module"` — functions need CommonJS — so Node
 *    reads those files as CommonJS and fails on the first `import`. A
 *    one-line package.json scopes the type to this directory.
 *
 * 2. `tsc` keeps relative specifiers exactly as written, so `export * from
 *    './catalog'` stays extension-less. Bundlers resolve that; Node's ESM
 *    resolver does not, and fails with ERR_MODULE_NOT_FOUND. Rewriting here
 *    rather than writing `./catalog.js` in the sources keeps the sources
 *    resolvable by the test runner and by the CommonJS build without each
 *    needing its own opinion about extensions.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ESM_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../dist/esm');

writeFileSync(join(ESM_DIR, 'package.json'), JSON.stringify({ type: 'module' }, null, 2) + '\n');

/** `from './x'` and `import('./x')`, but not `'./x.js'` or `'./x.json'`. */
const RELATIVE_SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*)(['"])(\.\.?\/[^'"]*?)(['"])/g;

function addExtensions(source) {
  return source.replace(RELATIVE_SPECIFIER, (match, prefix, open, specifier, close) => {
    if (/\.[a-zA-Z0-9]+$/.test(specifier)) return match;
    return `${prefix}${open}${specifier}.js${close}`;
  });
}

let rewritten = 0;

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      walk(path);
      continue;
    }
    if (!path.endsWith('.js')) continue;

    const before = readFileSync(path, 'utf8');
    const after = addExtensions(before);
    if (after !== before) {
      writeFileSync(path, after);
      rewritten += 1;
    }
  }
}

walk(ESM_DIR);

console.log(`marked ${ESM_DIR} as ESM; added extensions in ${rewritten} file(s)`);
