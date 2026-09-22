# 0018 — red-proof survives being killed, and runs only what it must

**Stage:** S3.5 · **Status:** accepted · **Reversible:** yes

## Two things went wrong, both worth fixing in the harness

### A killed run left the working tree mutated

`withMutation` restores the file in a `finally`, which covers a normal exit and
an error — and not SIGKILL. A converter run was moved to the background on a
timeout, kept running, and went on applying mutations while the tree was being
edited. The only symptom was the next run failing its *baseline* in a file
nobody had touched, which reads like a flaky test and is not one.

Now each mutation is journalled to `.red-proof-inflight.json` before it is
applied, and every run restores from that journal before it does anything else.
Signals restore too. A hard kill is now recoverable, and says so.

### A commit taken mid-run captured a mutated file

Worse than the first, and quieter. A run was still going when a commit was
made; `git add -A` picked up the file that was mutated *at that instant*, and
the run restored it a second later. The result: a commit in which missing
textures were silently never detected, a working tree that looked correct, and
a test suite that passed — because by the time anything ran, the file was fine
again. Nothing pointed at it. It was found only because the run's own trailing
`git commit` produced a second commit whose entire content was undoing the
first.

Two things now prevent it:

- The journal carries the writing process's **pid**. While that process is
  alive, the journal means "the tree is not the tree".
- `node scripts/red-proof.mjs --check` exits non-zero in that state, and
  `scripts/hooks/pre-commit` runs it. `npm run install-hooks` points
  `core.hooksPath` at the repository, so the guard travels with the code rather
  than living in one person's `.git`.

Git is the only place that can say no here: the mistake is invisible to tests
by construction.

### Running everything for every mutation became unusable

The converter's integration tests start Blender ten times. Multiplied by 52
mutations that is not a check anyone runs.

Each mutation may now name a `filter` — the suite it can possibly break. The
baseline is computed with the same filter, so a mutation cannot pass by being
run against a suite that was already failing.

## Three findings the harness produced along the way

These are the reason it exists, so they are worth recording:

1. **A mutation that stays green is a finding, not a harness bug.** Removing the
   texture packing left every test passing — because the glTF exporter embeds a
   resolvable texture by itself. The documentation claimed packing was what
   saved it. `11` §11.6 now says what actually happens.

2. **A test can assert less than its name claims.** `export_animation=False`
   left the USDZ test green: it only checked that the package contained a
   `.usdc`. It now reads the package back and checks the animation, the bone
   names and the scale.

3. **A doubly-guarded behaviour cannot be proven.** Twice now — the give-up path
   of `commandFromClipName`, and missing-texture detection — two pieces of code
   enforced one rule, so removing either left the suite green. Both were reduced
   to one. A guarantee that no single mutation can break is a guarantee nobody
   can point at.
