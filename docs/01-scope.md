---
doc_id: scope
depends_on: []
---

# 01 — Scope

## 1.1 Purpose

Feed a mobile AR app with characters and animations without rebuilding the app.
The operator uploads a character, checks it in a browser, publishes it, and the
phone picks it up on the next catalog sync.

This is the "catalog is data, not build" principle applied at pre-MVP scale.

## 1.2 Clients

| Client | Uses | Owner |
|---|---|---|
| **Web UI** | Upload, preview, publish | Operator (this repo) |
| **Mobile app** | Reads the catalog, downloads files, plays animations | Separate team; consumes `05-api.md` only |

The mobile app must depend on nothing but the REST API. No Firebase SDK in the
app, no knowledge of Firestore or Storage layout. This keeps the backend
replaceable.

## 1.3 In scope

- Rigs: create, edit bone list, view
- Models: upload `.blend`, `.fbx`, `.glb`, `.usdz`, or a `.zip` carrying a model
  with its textures (a `.gltf` travels inside the `.zip`); server-side normalisation to a canonical
  GLB; extract metadata, validate against rig, preview in 3D with textures,
  capture thumbnail, publish, unpublish, update with versioning
- Animations: upload any accepted format, extract clips, validate against rig,
  preview on any compatible model, assign a command key, publish, unpublish,
  update. Extract the clips of an uploaded model into separate animations
- REST API: catalog, single entities, file download
- Local operation on the Firebase Emulator Suite, reachable from a phone on the
  same local network
- Server-side conversion through headless Blender, run by a worker process
  beside the emulators (`11`)
- Output formats chosen by configuration, not by code
- A local command-line tool converting `.blend` to GLB via headless Blender,
  kept as a debugging tool for the same export the worker runs

## 1.4 Out of scope — deliberately

Payments, entitlements enforcement, end-user accounts, multiple operators with
roles, public deployment, CDN, analytics, localisation, mobile push of catalog
updates, conversion on macOS with Apple's own tools (an interface is defined
for it, no implementation — `11` §11.8).

## 1.5 Relationship to the wider product

The catalog response mirrors the manifest contract of the main application
(`holo-app`): `manifest_version`, `catalog_version`, per-entry `min_app_version`,
per-file `content_hash`, `capabilities[]`, `unlocked_by[]`.

In pre-MVP several of these carry neutral values: `unlocked_by` is always empty
(everything is free), `capabilities` is a short default list. They are present
anyway so that the same backend can later serve the main application without a
contract change. **This is the one decision in this project that is expensive
to reverse — do not drop these fields as "unused".**
