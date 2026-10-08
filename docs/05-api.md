---
doc_id: api
depends_on: [data-model, assets]
---

# 05 — REST API (contract with the mobile app)

This document is the whole interface the mobile app is allowed to depend on.
Everything else in this repository may change.

Base path: `{PUBLIC_BASE_URL}/api/v1`. All responses are JSON, UTF-8. Read-only.
Only **published** content is ever returned.

## 5.1 Endpoints

| Method | Path | Returns |
|---|---|---|
| GET | `/health` | `{ "ok": true, "catalog_version": n }` |
| GET | `/catalog` | Full catalog. Supports `If-None-Match` → `304`, `?format=` and `?quality=` (`very_low` · `low` · `medium` · `high` · `original` — one GLB per model, decision 0038) |
| GET | `/models/{id}` | One published model entry; `?quality=` as for the catalog |
| GET | `/effect-tracks/{model_id}/{animation_id}` | Where an effect goes for that animation on that model (decision 0027); linked from the catalog |
| GET | `/animations?rig_id={id}&model_id={id}` | Published animations; optional rig filter; `model_id` — only those approved for that model (decision 0026) |
| GET | `/rigs` | Rigs referenced by published content |
| GET | `/contact-points/{model_id}` | The model's contact points for the live contact glitch (decision 0028), only those the catalog lists; `ETag` = their content hash |
| GET | `/effects/{effect_id}/reference` | Worked examples of an effect's arithmetic for checking an app's implementation (`holo_glitch` only; decision 0028) |
| GET | `/files/{kind}/{id}/v{version}/{filename}` | File bytes. `kind` ∈ `models`, `animations` |

## 5.2 Catalog response

```jsonc
{
  "manifest_version": 1,
  "catalog_version": 17,
  "generated_at": "2026-09-21T14:03:11Z",
  "rigs": [
    {
      "id": "rig_humanoid_f_v1",
      "name": "Humanoid female v1",
      "bone_count": 58,
      "root_bone": "Hips"
    }
  ],
  "models": [
    {
      "id": "mdl_01J8...",
      "kind": "character",
      "name": "Ирис",
      "rig_id": "rig_humanoid_f_v1",
      "version": 3,
      "height_m": 1.68,
      "capabilities": ["pose.library"],
      "min_app_version": "0.0.0",
      "unlocked_by": [],
      "default_animation_id": "anim_01J8...",
      "tags": [],
      "thumbnail": {
        "url": "http://192.168.1.20:5000/api/v1/files/models/mdl_01J8.../v3/thumbnail.png",
        "content_hash": "sha256:...",
        "size_bytes": 184233
      },
      "files": [
        { "format": "glb",  "url": "...", "content_hash": "sha256:...", "size_bytes": 12345678 },
        { "format": "usdz", "url": "...", "content_hash": "sha256:...", "size_bytes": 11223344 },
        { "format": "fbx",  "url": ".../v3/model.fbx", "content_hash": "sha256:...", "size_bytes": 13000000 },
        { "format": "obj",  "url": ".../v3/model.obj.zip", "content_hash": "sha256:...", "size_bytes": 9000000 }
      ],
      "published_at": "2026-09-21T13:50:02Z"
    }
  ],
  "animations": [
    {
      "id": "anim_01J8...",
      "name": "Сядь",
      "command": "sit",
      "rig_id": "rig_humanoid_f_v1",
      "category": "pose",
      "loop": false,
      "version": 2,
      "clips": [ { "name": "sit", "duration_s": 2.4 } ],
      "min_app_version": "0.0.0",
      "files": [ { "format": "glb", "url": "...", "content_hash": "sha256:...", "size_bytes": 812345 } ],
      "published_at": "2026-09-21T13:51:40Z"
    }
  ],
  "effect_presets": [
    {
      "id": "fxp_01J8...",
      "name": "Сборка",
      "icon": "sparkle",
      "version": 4,
      "order": 0,
      "definition": {
        "trigger": "place",
        "duration_s": 2.5,
        "loop": false,
        "layers": [
          { "type": "materialize", "speed": 1.2, "colors": ["#ff6a1a", "#ffd36b"],
            "alpha": { "ramp": [0, 1], "seconds": 1.5, "ease": "out" } },
          { "type": "glow", "enabled": true, "strength": { "pulse": [0.4, 1], "hz": 2 } }
        ]
      }
    }
  ]
}
```

### `?format=` — one runtime format only

`GET /catalog?format=usdz` narrows the response:

- every entry's `files` contains only that format;
- entries that have no file in that format are **excluded** from `models` and
  `animations`;
- `rigs` is recomputed over what remains, so it still lists exactly the rigs the
  returned entries reference;
- `thumbnail` is unaffected — it is a PNG, not a runtime format;
- `effects` and `effect_presets` are unaffected — they have no files.

Accepted values are the delivery formats, `glb`, `usdz`, `fbx` and `obj`
(decision 0023). Anything else is `BAD_REQUEST`. `obj` exists for models only —
OBJ has no skeleton or animation — so `?format=obj` returns no animations. Without the parameter the response is exactly as before, so this
is an additive change: an app that never sends it sees no difference.

It exists so an app that can load exactly one format does not have to filter
`files` on every entry and does not download a catalog describing files it
cannot use.

### Field rules

- `rig_id` is `null` for a **static model** — no skeleton, no animation plays
  on it (decision 0024). Otherwise play an animation on a model only when
  their `rig_id` match.
- `approved_animations` on a model: the animations the operator watched on it
  and approved, in the order approved — `[{ "animation_id", "same_rig" }]`,
  `[]` when none. `same_rig: false` was approved on a retargeted preview; rule
  6 of §5.5 still applies (decision 0026).
- `effects` on a model: the effects turned on for it, each with a track per
  animation of its rig (`url`, `content_hash`). Top-level `effects`: every
  effect the service knows. The app skips an `effect_id` it has no renderer
  for (decision 0027).
- `effect_presets`: the effect presets the operator put in the app's AR UI,
  in UI order (`order`, then `name`); `[]` when none, never omitted. Each is
  drawn entirely by the app from `definition` — a stack of `layers`, each a
  `type` and its params (number, string, boolean, up to four colour strings,
  or a curve: `{ramp,seconds,delay_s?,loop?,ease?}`, `{pulse,hz}`,
  `{flicker,hz}`). The service checks only the structure, never the layer
  types: **an app skips a layer `type` it does not know**, and an app that
  draws no presets ignores the whole field. `version` moves on every edit
  (decision 0034).
- `unlocked_by: []` means free. In pre-MVP it is always empty. **Do not omit it.**
- `capabilities` lists what the entry supports. The app queries membership and
  **must ignore unknown values** — never switch exhaustively over the list.
- `min_app_version`: an app older than this must hide the entry, not crash.
- `version` is per entity; `catalog_version` is global.
- No source file ever appears in `files` — `.blend`, `.fbx` and the rest are
  stored and never served (`11` §11.3). `files` lists output formats only.
- Fields are `snake_case` on the wire. Internally the service uses `camelCase`;
  the mapping lives in one place, the catalog builder.

The TypeScript types in `shared/src/catalog.ts` are the source of truth. The
JSON Schema at `shared/schema/catalog.schema.json` is generated from them and is
the artefact handed to the mobile team.

An OpenAPI 3.1 description of this whole document is generated from the same
types plus `shared/src/api.ts` into `web/public/api-docs/openapi.json`
(`npm run schema`), and shown by Swagger UI at `{PUBLIC_BASE_URL}/api-docs/`.
Tests fail if it is stale or if a route is served but not described.

### The other endpoints

`05` §5.1 names these in prose; the bodies are fixed here. Entry objects are
byte-identical to their counterparts inside `/catalog` — same fields, same
mapping, same builder (`decisions/0005`).

```jsonc
// GET /models/{id} — the entry itself, unwrapped
{ "id": "mdl_01J8...", "kind": "character", ... }

// GET /animations?rig_id={id}
// GET /animations?model_id={id} — approved for that model; 404 if the model is not in the catalog
{ "animations": [ { "id": "anim_01J8...", ... } ] }

// GET /rigs
{ "rigs": [ { "id": "rig_humanoid_f_v1", "name": "...", "bone_count": 58, "root_bone": "Hips" } ] }
```

The documented sync flow in §5.5 needs only `/catalog` and `/files`. These three
are support and diagnostics.

## 5.3 Caching

| Resource | Header | Behaviour |
|---|---|---|
| `/catalog` | `ETag: "c17s4"`, or `"c17s4.usdz"` with `?format=usdz` (`s4` — catalog shape revision, decisions 0031, 0034; the value is opaque) | `If-None-Match` equal → `304` with empty body |
| `/files/...` | `ETag` = content hash, `Cache-Control: public, max-age=31536000, immutable` | Safe to cache forever: published paths never change. `Content-Type`: `model/gltf-binary`, `model/vnd.usdz+zip`, `application/octet-stream` (`.fbx`), `application/zip` (`.obj.zip`), `image/png` |
| everything else | `Cache-Control: no-cache` | |

The format is part of the `ETag` because the two responses are different
documents at the same `catalog_version`. Without it, a client that switched
formats would be answered `304` and keep the wrong one.

## 5.4 Errors

```json
{ "error": { "code": "NOT_FOUND", "message": "Model not found or not published" } }
```

Closed set of codes: `NOT_FOUND`, `BAD_REQUEST`, `INTERNAL`. The app switches on
`code`, never on `message`. Never return HTML.

A draft or unpublished entity requested by id returns `NOT_FOUND` — the API does
not reveal that it exists.

## 5.5 Recommended client sync (for the mobile team)

1. On launch and on foreground: `GET /catalog` with `If-None-Match`.
2. `304` → nothing changed, stop.
3. `200` → for every file, compare `content_hash` with the local cache; download
   only missing or changed files.
4. Entries that disappeared from the catalog: hide them; delete cached files
   lazily. Files already downloaded keep working — published URLs never break.
5. Entries with `min_app_version` above the app's version: hide.
6. Animation compatibility: play an animation on a model **only if their
   `rig_id` match**.
7. Map UI commands through `command`, not through `name` or `id`. Names are for
   display and will change; commands are stable.

## 5.6 Local network

The phone reaches the laptop at `PUBLIC_BASE_URL`, for example
`http://192.168.1.20:5000`. On iOS this plain-HTTP, local-network access needs,
in the **debug build only**:

- `NSAppTransportSecurity` → `NSAllowsLocalNetworking = YES`
- `NSLocalNetworkUsageDescription` with a short reason string

Without them iOS blocks the requests without a useful error.
