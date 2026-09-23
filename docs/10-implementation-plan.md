---
doc_id: implementation-plan
depends_on: [all]
---

# 10 — Implementation Plan

| Stage | Scope | Exit criterion |
|---|---|---|
| **S0 Scaffold** | Workspaces, `firebase.json` with `0.0.0.0` hosts and hosting rewrite, `.firebaserc` with `demo-holo-web`, dev script with persistence, `.env.example`, `lan-ip` helper | `npm run dev` starts every emulator; Emulator UI opens; `/api/v1/health` answers from the phone's browser |
| **S1 Contract** | `shared` types, JSON Schema generation, catalog builder as a pure function with tests | Schema generated and committed; builder tests green |
| **S2 Data and auth** | Collections, rules, seed script, operator login in web | Operator logs in; rules deny unauthenticated writes (tested) |
| **S3 Upload and extraction** | Upload UI, Storage trigger, server-side hashing, the conversion queue, the metadata reader and the validation rules of `04` §4.4 as pure functions | Uploading any accepted format yields a source `FileRef` with a server-computed hash and a queued `conversionJobs` entry; every rule in `04` §4.4 fires on a constructed failing fixture and not on a passing one |
| **S3.5 Converter** | `workers/converter`, the `conversionJobs` queue, Blender normalisation to a canonical GLB, texture packing, output formats from `OUTPUT_FORMATS`, clip extraction, `tools/blend2glb` kept as a debug tool | A `.blend` with textures uploaded through the UI opens in the preview **with textures** within a minute |
| **S4 Viewer** | three.js viewer, scale reference, animation playback on compatible model, silent-clip warning, thumbnail capture | Acceptance steps 5–8 pass |
| **S5 Publish** | Callables, immutable copy, versioning, catalog version, audit, command uniqueness | Acceptance steps 11 and 13 pass |
| **S6 API** | Router, file proxy behind `FileUrlStrategy`, ETag, errors | Acceptance steps 9, 10, 12 pass from a phone |
| **S7 Tooling** | `blend2glb`, rig bone import, README for the mobile team | A `.blend` converts and uploads end to end |
| **S8 Hardening** | Full acceptance run, test gaps, docs sync | All of `09` §9.1 passes on a clean checkout |

S1 comes before any UI because the catalog shape is the one thing another team
builds against.

S3.5 comes before S4 because the viewer renders the canonical GLB and nothing
else (`11` §11.8) — there is nothing to view until the converter produces one.
It is numbered 3.5 rather than renumbering S4–S8, so every stage label already
written down keeps meaning what it meant.
