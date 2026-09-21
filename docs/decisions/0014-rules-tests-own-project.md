# 0014 — Rules tests run against their own project id

**Stage:** S2 · **Status:** accepted · **Reversible:** yes

## Decision

`functions/test/rules/` initialises the test environment with the project id
`demo-holo-web-rules`, not `demo-holo-web`.

## Why

`@firebase/rules-unit-testing` needs `clearFirestore()` between tests — a rules
test is about who may read and write, so each one has to start from a known
empty state.

Pointed at the development project, that wipes it. Found the way these things
are found: the rules suite was run, and the next `npm run seed` reported
creating a rig that had existed a minute earlier. Uploaded models, published
entries and the catalog counter would have gone the same way, and `npm test`
would have been quietly destructive for anyone who ran it with the emulators up.

The emulator keeps projects separate, so the rules can be exercised against the
real `firestore.rules` file without touching anything the operator has done.

## The suite skips rather than fails without emulators

Rules cannot be tested without the Firestore emulator — the rules language is
not JavaScript and cannot be reasoned about from the source. So the suite
checks whether the emulator answers and skips if not, leaving one test that says
so. A unit-test run on a laptop with nothing started should not look like a
broken build.

`scripts/red-proof.mjs` makes the same check, and reports the rules mutations as
skipped rather than treating them as uncovered guarantees.
