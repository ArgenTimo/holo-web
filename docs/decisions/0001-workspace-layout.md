# 0001 — npm workspaces and package names

**Stage:** S0 · **Status:** accepted · **Reversible:** yes

## Decision

Four workspaces, matching the repository layout in `02` §2.2:

| Path | Package |
|---|---|
| `shared/` | `@holo/shared` |
| `functions/` | `@holo/functions` |
| `web/` | `@holo/web` |
| `tools/seed/` | `@holo/seed` |

`tools/blend2glb/` is a Python script run by Blender and is deliberately not a
workspace — it has no npm dependencies and is invoked through a shell wrapper.

`shared` compiles to CommonJS with declarations. Functions run CommonJS on Node
20; Vite consumes CommonJS without trouble, and a dual ESM/CJS build would add a
packaging problem to a package that is almost entirely types.

## Why

`02` §2.2 fixes the directory layout. The scoped names keep `@holo/shared`
resolvable by the same specifier from both `functions` and `web`, which is what
makes the contract literally shared rather than copied.

## Reversing it

Renaming packages is a find-and-replace over import specifiers plus the
`workspaces` array.
