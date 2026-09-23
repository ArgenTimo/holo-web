---
doc_id: architecture
depends_on: [scope]
---

# 02 — Architecture

## 2.1 Components

| Component | Technology | Role |
|---|---|---|
| Firestore | Firebase Emulator | Entity records, states, versions, catalog version counter |
| Cloud Storage | Firebase Emulator | Binary files: GLB, `.blend`, USDZ, thumbnails |
| Auth | Firebase Emulator | One operator account, email and password |
| Cloud Functions (v2, Node 20, TypeScript) | Firebase Emulator | REST API (`api`), storage trigger for metadata extraction, callable publish operations |
| Hosting | Firebase Emulator | Serves the web UI and rewrites `/api/**` to the `api` function — one origin for everything |
| Web UI | Vite, React, TypeScript, three.js | Operator interface and 3D viewer |
| `workers/converter` | Node, TypeScript, Blender CLI | Takes conversion jobs from Firestore, normalises any upload to a canonical GLB, produces the output formats (`11`) |
| `tools/blend2glb` | Python script run by Blender CLI | The same export without a queue — a debugging tool |

Project id: **`demo-holo-web`**. The `demo-` prefix makes the emulators run
without any real Firebase project and prevents accidental calls to production
services. Do not replace it with a real project id in pre-MVP.

## 2.2 Repository layout

```
holo-web/
  firebase.json            emulator ports, hosts, hosting rewrites
  .firebaserc              default project: demo-holo-web
  firestore.rules
  firestore.indexes.json
  storage.rules
  package.json             workspaces root, dev scripts
  shared/                  TS types for the catalog contract — single source of truth
    src/catalog.ts
    schema/catalog.schema.json   generated, committed, handed to the mobile team
  functions/
    src/api/               Express router: catalog, models, animations, rigs, files, health
    src/triggers/          onObjectFinalized: metadata extraction, hashing
    src/callable/          publish, unpublish (operator-only)
    src/lib/               catalog builder, validation, gltf metadata, url strategy
    test/
  web/
    src/pages/             Login, Library, RigList, RigDetail, ModelDetail, AnimationDetail, Upload
    src/viewer/            three.js scene, animation player, thumbnail capture
    src/lib/               firebase client, api client
  workers/
    converter/             job loop, Blender runner, texture packing, output formats
      src/
      blender/             normalize.py, export_usdz.py, extract_clip.py
      test/
  tools/
    blend2glb/             Blender export script and shell wrapper — debugging
    seed/                  create operator account, create a sample rig
  docs/                    this documentation
  .emulator-data/          persisted emulator state (gitignored)
```

`shared` is imported by `functions`, `web` and `workers/converter`. The JSON
Schema in `shared/schema/` is generated from the TypeScript types and committed;
it is the artefact given to the mobile team.

The converter is a plain process rather than a function because Cloud Functions
cannot run Blender (`11` §11.1). It reaches Firestore and Storage through the
Admin SDK and is started by the same `npm run dev`.

## 2.3 Data flow

```
Operator ── web UI ── upload ──► Storage (drafts/.../source.{ext})
                                     │ onObjectFinalized
                                     ▼
                       sha256 ──► Firestore draft · conversionJobs (queued)
                                     │
                    workers/converter claims the job, runs Blender
                                     ▼
                    canonical GLB + every OUTPUT_FORMAT ──► Storage
                    metadata + validation from the canonical GLB ──► Firestore
Operator ── publish (callable) ──► copy drafts → published/.../v{n}/ (immutable)
                                   Firestore: status, version, publishedFiles
                                   meta/catalog.version += 1   (transaction)
Phone ── GET /api/v1/catalog ──► Firestore query (published only) ──► JSON
Phone ── GET /api/v1/files/... ──► function streams from Storage (published only)
```

## 2.4 Network topology — the part that breaks first

The phone and the laptop are on the same local network. The phone cannot resolve
`localhost`, and Storage emulator download URLs point to `localhost`.

Rules:

1. Every emulator listens on **`0.0.0.0`**, not the default loopback.
2. The API builds every URL from `PUBLIC_BASE_URL`, an environment value such as
   `http://192.168.1.20:5000`. The laptop's LAN address is set there.
3. Files are served **through the API** (`/api/v1/files/...`), which streams from
   Storage. The app never sees a Storage URL.

Rule 3 is implemented behind a `FileUrlStrategy` interface with one
implementation now (`proxy`). A future `signed` implementation (signed Storage
URLs) is the correct choice for any real deployment, because HTTP function
responses are size-limited in production. Nothing outside the strategy may
construct a file URL.

## 2.5 Persistence of local data

Emulators wipe their state on exit by default. Start them with import and
export-on-exit against `.emulator-data/` so uploaded models survive restarts,
and take a snapshot every two minutes so a hard kill loses at most that much
(`08` §8.6). This is part of the standard dev script, not an optional flag.
