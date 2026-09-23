# 0003 — Dependency versions pinned to what Node 20 supports

**Stage:** S0 · **Status:** accepted · **Reversible:** yes

## Decision

| Package | Version | Why this one |
|---|---|---|
| `firebase-functions` | `^6.6.0` | v7 is available; v6 is the line whose peer range covers `firebase-admin` 13 and which pulls Express 4 |
| `firebase-admin` | `^13.10.0` | v14 declares `engines.node >= 22` and cannot run on the Node 20 runtime `02` §2.1 fixes |
| `express` | `^4.21.2` | What `firebase-functions` 6 depends on; Express 5 would be a second, conflicting copy |
| `vite` | `^7.3.6` | Earliest line without the `server.fs.deny` bypass advisory; needs Node ≥ 20.19 |
| `vitest` | `^4.1.11` | The release that fixes the `@vitest/mocker` path-traversal advisory; v5 needs Node ≥ 22 |
| `typescript` | `^5.9.3` | TypeScript 7 is a native rewrite; not something to adopt mid-build |
| `react` | `^18.3.1` | React 19 brings nothing this operator tool needs |
| `three` | `^0.186.0` | Current |

## Known consequence

`npm audit` reports nine moderate advisories, all transitive under
`firebase-admin` 13 (`@google-cloud/storage`, `gaxios`, `teeny-request`,
`google-gax`, `uuid`). They are fixed in `firebase-admin` 14, which requires
Node 22.

This is acceptable here and only here: the service is local-only on emulators on
a trusted network (`07` §7.1). It must be resolved before any non-local
deployment, by moving the Functions runtime to Node 22 and `firebase-admin` to
14 — added to the `07` §7.2 checklist.

## Reversing it

Raise the Functions runtime in `firebase.json` and `functions/package.json`
together with these pins.
