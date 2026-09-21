# 0016 — The ESM build rewrites its own import specifiers

**Stage:** S3 · **Status:** accepted · **Reversible:** yes

## What went wrong

`shared`'s ESM build ([0013](0013-shared-dual-build.md)) declared
`{"type": "module"}` and was still unloadable by Node:

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
  '.../shared/dist/esm/catalog' imported from '.../shared/dist/esm/index.js'
```

`tsc` keeps relative specifiers exactly as written, so `export * from
'./catalog'` stays extension-less. A bundler resolves that; Node's ESM resolver
requires the extension and does not.

The web build never noticed, because Vite resolves it. It surfaced the first
time a plain Node script imported the package.

## Decision

`shared/scripts/mark-esm.mjs` adds the `.js` extension to relative specifiers in
`dist/esm` after `tsc` runs, alongside writing the `package.json` that scopes
the module type.

### Why not write `./catalog.js` in the sources

Three consumers resolve those specifiers, and they do not agree: the CommonJS
build, Vitest (aliased to the sources — see `functions/vitest.config.ts`), and
Vite. Making the sources carry an extension that only one output format needs
puts that format's opinion into every file, and the test runner is the one most
likely to disagree with it.

Rewriting the output keeps the question where it belongs: in the build step of
the format that has the requirement.

## How it is caught next time

The failure is silent under a bundler, so the check has to be an actual Node
import of the built package — which is what the converter worker will be doing
from S3.5 onward.
