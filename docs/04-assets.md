---
doc_id: assets
depends_on: [data-model]
---

# 04 — Assets

## 4.1 Formats

### On the way in

`.blend`, `.fbx`, `.glb`, `.usdz`, and `.zip` carrying a model with its textures
(a `.gltf` is accepted only inside a `.zip`; `.obj` is refused — `11` §11.2). Every one of them is normalised by the converter into a
canonical GLB — see `11` §11.2 and §11.3. A GLB upload included: one path for
all formats beats a special case.

### On the way out

| Format | Role | Served to app | Parsed server-side |
|---|---|---|---|
| **Canonical GLB** | The single derived truth: preview, metadata, validation, hash | As the `glb` output | Yes |
| **GLB output** | Runtime | Yes | Yes |
| **USDZ output** | Runtime, generated from the canonical GLB. One clip | Yes | Structural check only (`11` §11.8) |
| **FBX output** | Runtime, generated from the canonical GLB. Textures embedded | Yes | Re-import in tests (`11` §11.10) |
| **OBJ output** | `model.obj.zip`: `.obj` + `.mtl` + textures. **Models only** — no skeleton, no animation | Yes | Re-import in tests (`11` §11.10) |
| **Source** | Archive for re-export, any format | **Never** | Only by the converter |
| **PNG** | Thumbnail | Yes | Size check only |

**The mobile app cannot load a source file**, and `.blend` least of all — it is
Blender's working format, not a runtime format. Which runtime format the app
actually needs is an **open question for the mobile team**: GLB requires a glTF
loader on iOS, USDZ is native to RealityKit. `OUTPUT_FORMATS` answers it by
configuration rather than by code (`11` §11.4), and the API returns every
available format per asset, so either can be chosen without a contract change.

## 4.2 Size limits

| File | Limit |
|---|---|
| Model source (`.blend`, `.fbx`, `.zip`, …) | 200 MB |
| Animation source | 200 MB |
| Model GLB (canonical / output) | 50 MB |
| Animation GLB (canonical / output) | 10 MB |
| USDZ output | 50 MB |
| Thumbnail PNG | 2 MB, 512×512 to 1024×1024 |

Source limits are enforced in storage rules and re-checked in the trigger.
Output limits are checked by the converter: an output over its limit fails the
job rather than being stored.

## 4.3 Server-side extraction

Two steps now, because the metadata must describe the canonical GLB and the
canonical GLB does not exist until Blender has run.

**Storage trigger `onObjectFinalized` on `drafts/**/source.*`:**

1. Compute `sha256` of the uploaded bytes, record it as `draftFiles.source`.
2. Reject an unsupported extension with `SOURCE_FORMAT_UNSUPPORTED`.
3. Queue a `conversionJobs` entry and set validation to `pending`.

**The converter worker (`11`), once Blender has produced the canonical GLB:**

4. Compute `sha256` of the canonical GLB and of every output.
5. Parse the canonical GLB with `@gltf-transform/core`. Parse failure →
   validation `error`, code `GLB_PARSE_FAILED`.
6. Extract metadata (`03` §3.2): triangle count, skin bone names, animation clip
   names and durations (max of each clip's input accessor), bounding box height,
   largest texture dimension.
7. Run validation (§4.4).
8. Write to the draft record **only if `uploadId` still matches** the current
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
| `BONES_MISSING` | model | error | The model carries **every** bone the rig declares |
| `BONES_MISSING` | animation | error | The animation targets **only** bones the rig declares |
| `BONES_EXTRA` | model | warn | Model has bones beyond the rig — tolerated, flagged |
| `NO_CLIPS` | animation | error | At least one clip |
| `TRI_HIGH` | model | warn | Triangles > 100 000 |
| `TEXTURE_LARGE` | model | warn | Any texture > 4096 |
| `HEIGHT_IMPLAUSIBLE` | model | warn | Height outside 0.1–3.0 m — usually a unit error (centimetres exported as metres) |
| `COMMAND_TAKEN` | animation | error | Another published animation on the same rig has this `command` |
| `NO_THUMBNAIL` | model | error | Thumbnail present (at publish time) |
| `SOURCE_FORMAT_UNSUPPORTED` | all | error | The uploaded extension is in `11` §11.2 |
| `ZIP_NO_MODEL` | all | error | A `.zip` contains exactly one model file |
| `CONVERSION_FAILED` | all | error | Blender produced a canonical GLB. Message carries the tail of stderr. Written onto the record when the job fails for good (`11` §11.5) |
| `TEXTURES_MISSING` | all | error | Every image reference resolved. Message names the missing file |
| `TEXTURES_NONE` | model | warn | Some material references an image — see `11` §11.6 |
| `OUTPUT_FORMAT_MISSING` | all | error | A file exists for every `OUTPUT_FORMATS` entry (at publish time) |

`BONES_MISSING` is the rule that makes "any animation for rig X plays on any
model with rig X" true, and it points in opposite directions for the two entity
types — which is what the two rows above say:

- a **model** must carry every bone the rig declares, or some animation's tracks
  will target bones it does not have;
- an **animation** must target only bones the rig declares, or it cannot be
  guaranteed to drive a conforming model.

Extra bones on a model are harmless — nothing animates them — so they are
`BONES_EXTRA`, a warning. An animation is never checked for extra bones: it
targets a subset by nature.

An FBX round trip adds a leaf bone per chain (`Head_end` and friends). The
converter drops those before any of this runs (`11` §11.3), so they no longer
raise `BONES_EXTRA`. A bone named `*_end` that is weighted to the mesh, or has
children, is kept — and then, if the rig does not declare it, `BONES_EXTRA` is
exactly right.

This is the most valuable check here: animations produced by different tools
frequently disagree on bone names, and the mismatch is silent at runtime — the
clip plays, nothing moves. See `decisions/0015`.

## 4.5 Publish requirements

| Entity | Required |
|---|---|
| Model | Canonical GLB, a file for **every** format in `OUTPUT_FORMATS`, thumbnail, `rigId`, validation not `error` |
| Animation | Canonical GLB, a file for **every** format in `OUTPUT_FORMATS`, `rigId`, `command`, validation not `error`, command unique on rig |

Widening `OUTPUT_FORMATS` therefore makes existing records unpublishable until
they are regenerated (`11` §11.4). This is deliberate: a catalog where some
entries lack the format the app asked for is worse than one that says so.

## 4.6 Rig compatibility

Compatibility is **by bone name**, exact string match. three.js binds animation
tracks by node name, and so do most runtime loaders — this is the property the
whole model–animation split relies on.

When a rig's `boneNames` is edited, every draft and published entity referencing
it is re-validated. A change that makes a **published** entity fail
`BONES_MISSING` is rejected with the list of affected entities.

**A rigged file brings its rig** (since 2026-09-28, `shared/src/rig-match.ts`).
After a new upload is converted, a record with no rig gets the rig whose bones
are *exactly* its skeleton — the same skeleton, not merely one containing a
rig's bones — or, for a skinned model with no such rig, a new rig «Скелет
«…»» made from it. Its root is the top-level joint named like a root (`root`,
`Hips`, `mixamorig:Hips`), else the one most joints hang from — Rigify leaves
ten top-level joints. An animation gets the smallest rig holding every bone it
moves; no rig is ever made from an animation, whose file names only the bones
it moves. «Определить риг по скелету» (`adoptRig`) does the same on demand for
a record with no rig or a wrong one, and moves a model's extracted animations
with it.

The same re-validation runs when a record is **given** a rig, and once more at
publish against the rig as it is then (`recheckBones` in
`shared/src/validation-rules.ts`). The converter checks bones only against the
rig a record has while it runs — usually none, since the rig is picked after
the upload — and until 2026-09-28 that check was the only one: a Rigify
character given the 5-bone sample rig stayed `ok` and was offered for publish.

## 4.7 `.blend` conversion — `tools/blend2glb`

Cloud Functions cannot run Blender, so conversion happens in the worker
described in `11`. This tool is what remains: the same export, run on one file,
without a queue or an emulator — the fastest way to answer a question about an
export flag.

```
tools/blend2glb/blend2glb.sh <input.blend> <output.glb> [--mode model|animation]
```

The wrapper invokes `blender -b <input> --python blend2glb.py -- ...`.

| Mode | Exports |
|---|---|
| `model` | Meshes, armature, skins, materials, embedded textures. Animations optional |
| `animation` | Armature and actions only. No meshes |

Export flags are verified against the Blender version installed locally and
recorded in `11` §11.10, which is the authoritative list for both this tool and
the worker; the tool's README points at it. The tool fails with a clear message if `blender` is
not on `PATH`.

## 4.8 Thumbnails

Captured in the browser from the 3D viewer, which always renders the canonical
GLB (`11` §11.8): fixed camera framing, transparent or neutral background,
1024×1024 PNG, uploaded to the draft. The viewer offers
«Capture thumbnail» and shows the result before saving.
