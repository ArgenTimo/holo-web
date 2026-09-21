# 0013 — `shared` is built twice, and ids use Web Crypto

**Stage:** S2 · **Status:** accepted · **Reversible:** yes

## The problem

`functions` runs CommonJS on Node 20. The web app is bundled by Vite from ESM.
A single CommonJS build of `shared` satisfies the first and breaks the second:
`export * from './x'` compiles to `__exportStar`, which Rollup cannot analyse
statically, so every named import from the browser fails at build time with
*"PROJECT_ID is not exported"* — although the value is plainly there at runtime.

## Decision

`shared` emits both:

```
dist/cjs/  module: CommonJS  + declarations   → functions, seed, worker
dist/esm/  module: ES2022                     → the web bundle
```

resolved through `exports`. `dist/esm/package.json` carries
`{"type": "module"}`, because the package itself is not `"type": "module"` and
Node would otherwise read those files as CommonJS.

### Alternatives rejected

- **Alias `@holo/shared` to `shared/src` in the Vite config.** Works, and means
  the web app compiles sources that no other consumer compiles — so a
  TypeScript feature that survives Vite but not `tsc` would be found only when
  something else imported it.
- **Make everything ESM.** `firebase-functions` v6 and the Functions emulator
  are CommonJS-shaped; this is not the place to find out where that leaks.

## Ids use Web Crypto, not `node:crypto`

`newId` runs in the operator's browser too — creating a draft creates an id —
so `randomBytes` would have pulled a Node built-in into the bundle. Node has had
the Web Crypto global since 19, so `globalThis.crypto.getRandomValues` works in
both without a shim.
