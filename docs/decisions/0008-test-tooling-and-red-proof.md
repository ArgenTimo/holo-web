# 0008 — Vitest, Ajv, and the mutation harness that proves tests can fail

**Stage:** S1 · **Status:** accepted · **Reversible:** yes

## Decision

- **Vitest** for every TypeScript workspace. It runs TypeScript without a build
  step, which matters because the tests import `functions/src` directly.
- **Ajv** to validate built catalogs against the committed
  `shared/schema/catalog.schema.json` (`09` §9.2, contract row).
- **`scripts/red-proof.mjs`** — a mutation harness.

## The red-proof harness

The project rule is that a check is accepted only once it has been red on
deliberately broken data, and that a test which has never failed is unverified.
Doing that by hand is unrepeatable and evaporates the moment someone edits the
test.

So each guarantee is paired, in `scripts/red-proof.mjs`, with a source mutation
that breaks it and the names of the tests that must go red. The harness:

1. runs the suite unmutated and refuses to continue unless it is green;
2. applies one mutation at a time, restoring the file afterwards even on error;
3. fails if the suite stays green, or if tests other than the expected ones are
   the only ones that went red.

`npm run red-proof` runs all of them; `node scripts/red-proof.mjs <id>` runs one.
A new check is added to the table in the same commit as the check itself.

## Why a harness rather than a note in a commit message

A mutation that leaves the suite green is a finding: it says the guarantee is
not actually covered. That is worth being able to re-run after every refactor,
not once.
