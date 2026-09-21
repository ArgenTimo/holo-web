---
doc_id: assets
depends_on: [data-model]
---

# 04 — Assets

## 4.1 Formats

| Format | Role | Served to app | Parsed server-side |
|---|---|---|---|
| **GLB** | Runtime. Required for publish | Yes | Yes |
| **USDZ** | Optional second runtime format | Yes, if present | No — stored as is |
| **`.blend`** | Source archive for re-export | **Never** | No |
| **PNG** | Thumbnail | Yes | Size check only |

**The mobile app cannot load `.blend`.** It is Blender's working format, not a
runtime format. Which runtime format the app actually needs is an **open
question for the mobile team** — GLB requires a glTF loader on iOS, USDZ is
native to RealityKit. The API returns every available format per asset, so
either can be added without a contract change.

## 4.2 Size limits

| File | Limit |
|---|---|
| Model GLB | 50 MB |
| Animation GLB | 10 MB |
| USDZ | 50 MB |
| `.blend` | 200 MB |
| Thumbnail PNG | 2 MB, 512×512 to 1024×1024 |

Enforced in storage rules and re-checked in the trigger.

## 4.3 Server-side extraction

Storage trigger `onObjectFinalized` on `drafts/**/*.glb`:

1. Compute `sha256` of the bytes.
2. Parse with `@gltf-transform/core`. Parse failure → validation `error`,
   code `GLB_PARSE_FAILED`.
3. Extract metadata (`03` §3.2): triangle count, skin bone names, animation clip
   names and durations (max of each clip's input accessor), bounding box height,
   largest texture dimension.
4. Run validation (§4.4).
5. Write to the draft record **only if `uploadId` still matches** the current
   draft upload.

Tests must build their fixture GLBs **in code** with `@gltf-transform/core` — a
tiny skinned mesh, a skeleton with a few bones, one clip. No binary fixtures in
the repository.

## 4.4 Validation rules

| Code | Applies to | Severity | Check |
|---|---|---|---|
| `GLB_PARSE_FAILED` | all GLB | error | File parses as glTF binary |
| `NO_SKIN` | model | error | At least one skinned mesh |
| `NO_RIG_ASSIGNED` | model, animation | error | `rigId` set (at publish time) |
| `BONES_MISSING` | model, animation | error | Every bone the file uses exists in the rig's `boneNames` |
| `BONES_EXTRA` | model | warn | Model has bones absent from the rig — tolerated, flagged |
| `NO_CLIPS` | animation | error | At least one clip |
| `TRI_HIGH` | model | warn | Triangles > 100 000 |
| `TEXTURE_LARGE` | model | warn | Any texture > 4096 |
| `HEIGHT_IMPLAUSIBLE` | model | warn | Height outside 0.1–3.0 m — usually a unit error (centimetres exported as metres) |
| `COMMAND_TAKEN` | animation | error | Another published animation on the same rig has this `command` |
| `NO_THUMBNAIL` | model | error | Thumbnail present (at publish time) |

`BONES_MISSING` is the rule that makes "any animation for rig X plays on any
model with rig X" true. It is the most valuable check here: animations produced
by different tools frequently disagree on bone names, and the mismatch is silent
at runtime — the clip plays, nothing moves.

## 4.5 Publish requirements

| Entity | Required |
|---|---|
| Model | GLB, thumbnail, `rigId`, validation not `error` |
| Animation | GLB, `rigId`, `command`, validation not `error`, command unique on rig |

## 4.6 Rig compatibility

Compatibility is **by bone name**, exact string match. three.js binds animation
tracks by node name, and so do most runtime loaders — this is the property the
whole model–animation split relies on.

When a rig's `boneNames` is edited, every draft and published entity referencing
it is re-validated. A change that makes a **published** entity fail
`BONES_MISSING` is rejected with the list of affected entities.

## 4.7 `.blend` conversion — `tools/blend2glb`

Server-side conversion is out of scope: Cloud Functions cannot run Blender. A
local tool does it instead.

```
tools/blend2glb/blend2glb.sh <input.blend> <output.glb> [--mode model|animation]
```

The wrapper invokes `blender -b <input> --python blend2glb.py -- ...`.

| Mode | Exports |
|---|---|
| `model` | Meshes, armature, skins, materials, embedded textures. Animations optional |
| `animation` | Armature and actions only. No meshes |

Export flags must be verified against the Blender version installed locally and
recorded in the tool's README. The tool fails with a clear message if `blender`
is not on `PATH`.

## 4.8 Thumbnails

Captured in the browser from the 3D viewer: fixed camera framing, transparent or
neutral background, 1024×1024 PNG, uploaded to the draft. The viewer offers
«Capture thumbnail» and shows the result before saving.
