---
doc_id: conversion
depends_on: [architecture, data-model, assets]
---

# 11 — Conversion

The operator uploads whatever the artist produced. The phone receives one
normalised set of runtime files. Everything between those two sentences happens
here.

This document supersedes the statement in `01` §1.4 that server-side conversion
is out of scope, and the statement in `04` §4.7 that conversion happens only in
a local CLI.

## 11.1 Why a separate process

Cloud Functions cannot run Blender. The conversion work therefore lives in
`workers/converter/`: a Node and TypeScript process that talks to the emulators
through the Admin SDK, started by the same `npm run dev`.

It takes work from a Firestore queue rather than from an HTTP call, so nothing
about the architecture changes when it later moves into a container with
Blender installed: the queue stays in Firestore and the worker stays outside the
functions runtime. This is recorded as item 10 of the `07` §7.2 checklist.

```
Operator ── web UI ── upload ──► Storage drafts/{kind}/{id}/{uploadId}/source.{ext}
                                     │ onObjectFinalized
                                     ▼
                           sha256 of the source ──► Firestore draft record
                                     │
                                     └──► conversionJobs/{jobId}  status=queued
                                                     │
                     workers/converter claims it ────┘
                                     │
                     blender -b --python normalize.py
                                     ▼
                     canonical GLB  ──►  outputs for every OUTPUT_FORMAT
                                     │
                     metadata + validation from the CANONICAL GLB
                                     ▼
                           Firestore draft record (if uploadId still current)
```

## 11.2 Accepted input formats

| Extension | Opened by Blender via | Notes |
|---|---|---|
| `.blend` | `wm.open_mainfile` | Native. External texture paths are the usual failure — see §11.6 |
| `.fbx` | `import_scene.fbx` | External textures almost always |
| `.glb` | `import_scene.gltf` | Still normalised; no special case |
| `.gltf` | `import_scene.gltf` | **Inside a `.zip` only.** On its own it is refused: its `.bin` and textures were never sent |
| `.usdz` | `wm.usd_import` | Round-trips through the canonical GLB like everything else |
| `.obj` | `wm.obj_import` | A **static model** (decision 0024): no skeleton, no animation. Its `.mtl` and textures travel only in an archive |
| `.zip` | fflate | Unpacked to a temp directory; the model inside is opened from there |
| `.rar`, `.7z` | `unar` (fallback `7z`) | The same. p7zip's `7z` cannot open RAR5 |

**Refused, with a reason, before any record exists:** a `.gltf` on its own —
«загрузите `.zip` вместе с `.bin` и текстурами». Measured: a bare `.gltf`
always failed with `Missing resource`. The browser refuses it before it writes
the draft record; the storage trigger refuses it again as a backstop.

### Archives: packs of assets (decision 0024)

An archive may hold several assets and archives inside it
(`workers/converter/src/workspace.ts`, `shared/src/archive.ts`):

1. Everything is unpacked, and every archive inside — `.zip`, `.rar`, `.7z`,
   three levels deep — beside itself in `<name>.unpacked/`.
2. Model files are grouped by file name without extension: one character
   exported for Unity (`.fbx`) and Godot (`.gltf`) is one asset. Of a group,
   `.glb` > `.gltf` > `.fbx` > `.blend` > `.usdz` > `.obj` is converted.
3. The record's `archiveEntry` — a group key the upload page set — picks the
   asset. With none, an archive of one asset converts it; of several, the job
   fails naming them and pointing at the upload page.

The upload page reads a `.zip`'s central directory (only the end of the file)
and lists the groups, hair, brows and props unticked; it uploads the pack once
and `shareSource` copies it under each other chosen record, where the trigger
treats it as an ordinary upload.

Anything else is rejected at upload with `SOURCE_FORMAT_UNSUPPORTED`, before a
job is queued.

## 11.3 The canonical GLB

**Every upload is normalised to one canonical GLB, and everything downstream is
derived from it** — the preview, the metadata, the validation, the content hash
and every output format.

A GLB upload is normalised too. One path for all formats is worth more than the
work saved by a special case, and the normalisation is not a no-op even for GLB:
it fixes units, axis and texture packing.

Normalisation, in order:

1. Open or import the source into an empty scene.
2. Set the scene to metres, scale length 1.0.
3. Drop what is not runtime content: hidden objects (listed in the job as
   `droppedObjects`); **in a model with a skinned mesh, every mesh that is
   neither skinned nor in the same hierarchy as the skinned mesh's armature**
   (reason «не привязан к скелету персонажа») — because a `.glb`, `.fbx` or
   `.usdz` export has no notion of "hidden" and delivers the high-poly as a
   visible mesh, and the triangle budget must not depend on the input format
   (decision 0021); empties that parent nothing, and **leaf bones named
   `*_end`/`.end` that no vertex is weighted to** — the bone an FBX export adds
   to every chain. Each dropped bone is listed in `droppedObjects` as type
   `BONE`.
4. **Strip armature prefixes from action names**: `Rig|Rig|Idle_Breathe` →
   `Idle_Breathe`, the part after the last `|`. The FBX importer adds one
   prefix per round trip. Fixed in the file, not on the wire, so `clips[].name`
   in the catalog and the clip name inside the GLB stay the same string — the
   phone looks the clip up by it.
5. Relink textures the importer could not find (§11.6), then pack every image
   that can be packed, collecting the ones that cannot — that collection is how
   a missing texture gets named.
6. Export GLB with `export_yup=True` and `export_animation_mode='ACTIONS'`, so
   that every Blender action becomes a separate named clip.

The canonical GLB is written to `…/model.glb` (models) or `…/animation.glb`
(animations). When `glb` is in `OUTPUT_FORMATS` — the default — the `glb` output
*is* that same file: one path, one hash, two roles. Nothing is duplicated.

**The source is never copied to `published/` and never served through the API.**
`00` rule 1 said this about `.blend`; with arbitrary inputs the rule generalises
to every source, which is both simpler and strictly safer.

### What normalisation also fixes (decision 0024)

After import and the clean-up above, `normalize.py`:

- renames `mixamorig1:` bones to `mixamorig:` — the same skeleton;
- drops clips shorter than 0.1 s from a model (Mixamo's one-frame
  `mixamo.com`), and names an animation upload's `mixamo.com` after the record;
- scales the scene (object scale, not applied transforms): an explicit
  `targetHeightM`; `keepFileScale`; else a humanoid outside 1.2–2.3 m to
  1.75 m, anything else outside 0.3–3 m by a power of ten. Recorded in
  `metadata.scale` and shown on the model page;
- decimates unskinned meshes above 150k triangles in all, and scales textures
  above 2048 px down;
- finds unresolved textures under the whole unpacked archive — the copy
  nearest the model, `X_png.png` as `X.png` — and gives a material with no
  texture the files named after it (`body` ← `body_diff_01.jpg`,
  `body_norm_01.jpg`).

The GLB inspector measures a skinned mesh as its joints draw it (glTF §3.7.3.1);
reading the mesh node alone made a 1.75 m Mixamo character 0.013 m.

## 11.4 Output formats

`OUTPUT_FORMATS` is configuration, not code. It is a comma-separated list in
`.env`; supported values are `glb`, `usdz`, `fbx` and `obj`; the default is all
four (decision 0023).

```
OUTPUT_FORMATS=glb,usdz,fbx,obj
```

| Format | Model | Animation | File | Produced by |
|---|---|---|---|---|
| `glb` | yes | yes | `model.glb` / `animation.glb` | the canonical GLB itself |
| `usdz` | yes | yes | `….usdz` — one clip (§11.8) | `export_usdz.py` |
| `fbx` | yes | yes | `….fbx` — textures embedded, one take per clip | `export_format.py` |
| `obj` | yes | **no** | `model.obj.zip` — `.obj`, `.mtl`, textures | `export_format.py`, zipped by the worker |

**`obj` is never produced, required or offered for an animation**: OBJ has no
skeleton and no animation. `FORMATS_BY_KIND` in `shared/src/output-formats.ts`
is the one place that says so; `formatsForKind` applies it to the job, the
worker's check of the job, the publish requirements and the UI.

- The value is read at startup by the functions (which decide what publishing
  requires) and by the worker (which decides what to produce), so a change
  takes effect on the next `npm run dev`, not on the next save.
- Each output is produced from the canonical GLB by a Blender export.
- **Publishing requires every format in `OUTPUT_FORMATS` that applies to the
  record's kind to be present.** A
  record that predates a widened set fails publish with `OUTPUT_FORMAT_MISSING`
  and shows «не хватает формата usdz» until it is regenerated.
- «Перегенерировать выходные форматы» is available for one record and for all
  records. It queues a `regenerate_outputs` job, which skips normalisation and
  re-exports from the stored canonical GLB.
- Narrowing `OUTPUT_FORMATS` never deletes anything. Published files are
  immutable (`03` §3.5); an output that is no longer requested simply stops
  being required, and older published versions keep serving what they have.

## 11.5 The queue

> **A worker whose code changed under it takes no jobs.** It fingerprints its
> own `lib/`, the Blender scripts and `shared/dist` at start, and before each
> claim checks them again (`workers/converter/src/code-watch.ts`). A rebuild
> that produced the same bytes does not count; a real change does, and
> sticks until a restart. The jobs stay `queued`, the header says «Конвертер
> устарел — перезапустите npm run share», and the restarted worker takes them.
> Found 2026-09-28: `npm test` rebuilt everything under a running stand, the
> Functions emulator reloaded the new code at once, the worker kept the old,
> and every upload failed with a formats error that named neither.

`conversionJobs/{jobId}`:

| Field | Type | Notes |
|---|---|---|
| `entityType` | `models` \| `animations` | |
| `entityId` | string | |
| `uploadId` | string | The draft upload this job belongs to (`03` §3.4) |
| `mode` | `normalize` \| `regenerate_outputs` \| `extract_clip` | |
| `sourcePath` | string | Storage path of the input |
| `sourceFormat` | string | Extension without the dot |
| `targetFormats` | string[] | Snapshot of `OUTPUT_FORMATS` when queued |
| `clipName` | string \| null | `extract_clip` only |
| `status` | `queued` \| `running` \| `done` \| `failed` | |
| `attempt` | int | 1, then at most one retry |
| `workerId` | string \| null | Which worker holds the lease |
| `leaseExpiresAt` | timestamp \| null | A running job whose lease expired is requeued |
| `blenderVersion` | string \| null | Recorded from the run, e.g. `5.2.2` |
| `log` | `{ stdout, stderr }` \| null | Truncated to the last 16 KB of each |
| `error` | `{ code, message }` \| null | `code` is the validation code the failure maps to |
| `queuedAt`, `startedAt`, `finishedAt` | timestamp | |

Rules:

- A job is claimed in a transaction that moves `queued → running` and takes a
  lease. Two workers cannot claim the same job.
- A job exceeding `CONVERSION_TIMEOUT_S` (default 300) is killed, and its lease
  expiry makes it eligible for exactly one retry.
- `attempt > 2` means `failed`, with the Blender stderr in `log`.
- **A job that has failed for good writes `validation.status = 'error'` onto its
  record**, with the job's `error.code` and message as the issue, in the same
  transaction that marks the job `failed` — and only if the upload is still
  current. `pending` means something is on its way; after a final failure
  nothing is, and saying «ожидает проверки» would be false. A failure that will
  be retried leaves the record `pending`, because the retry is coming. Issues
  from an earlier successful check are kept.
- A newer upload for the same entity supersedes older queued jobs for it: the
  worker writes nothing when `uploadId` is no longer the draft's
  `currentUploadId`, exactly as the extraction trigger does (`03` §3.4).
- Conversion status is visible on the record's card in the library and on its
  detail screen (`06`).

## 11.6 Textures — the trap

`.blend` frequently refers to textures by an external path, and FBX almost
always does. When the file is opened somewhere else, those references break
silently: the export succeeds, the model arrives white, and nothing in the
pipeline has complained.

Four things prevent that. Measured, and not in the order one would guess:

1. **The archive is what makes the path resolve.** A `.zip` is unpacked to a
   temp directory and the model is opened from inside it, so its relative
   texture paths point at files that are actually there — the way they did on
   the artist's machine. A bare `.blend` uploaded on its own cannot work: the
   texture it names was never sent.

   **But an FBX looks only below its own folder.** It records the texture's
   absolute path on the artist's machine; Blender's importer then searches the
   FBX's directory recursively by file name. A `.zip` laid out as
   `model/hero.fbx` + `textures/skin.png` therefore arrived white (measured
   2026-09-22). The converter now searches the **whole unpacked archive** for
   an unresolved image's file name and relinks it when exactly one file
   matches; the job result lists it under `relinked_images`. Two candidates
   with the same name are ambiguous and are left for `TEXTURES_MISSING` to
   name.

2. **A resolvable texture is embedded by the glTF exporter itself**, by reading
   the file. Packing before export is *not* what saves it — that was measured
   by removing the packing step and watching the texture survive anyway.

3. **Packing is how the unresolvable ones get named.** Images are packed one at
   a time and the failures collected: `bpy.ops.file.pack_all()` raises on the
   first bad path and would abort the whole conversion over one texture, where
   packing individually still produces the canonical GLB. The operator gets a
   model that is white where a texture is missing, plus the name of the file to
   supply — which beats "conversion failed" by a distance.

   This is the single source of truth for which textures are missing. An
   earlier version also checked the paths for existence before packing; the two
   agreed so exactly that neither could be shown to matter on its own, which is
   a sign that one of them was not doing anything.

And **two validation rules**, added to `04` §4.4:

| Code | Severity | Check |
|---|---|---|
| `TEXTURES_MISSING` | error | An image reference could not be resolved. The message names the missing file |
| `TEXTURES_NONE` | warn | No material references any image at all — often means the textures never arrived |

`TEXTURES_NONE` is a warning rather than an error because an untextured model is
legitimate; it is flagged because in practice it usually is not intentional.

## 11.7 Extracting clips as animations

The usual source is one `.blend` holding a rig and twenty actions.

- Normalisation already exports every action as a named clip of the canonical
  GLB (`export_animation_mode='ACTIONS'`). Verified: two actions produced two
  clips, `Sit_Down` and `Wave_Hand`, 2.000 s each.
- **Every clip is extracted automatically** after a new upload of a model is
  converted (`workers/converter/src/adopt.ts`, since 2026-09-28): an animation
  draft per clip, on the model's rig, each with an `extract_clip` job that
  exports the armature and that one action to its own GLB — no meshes. The
  record is linked by `sourceModelId` + `sourceClipName`, so the next upload of
  the model re-extracts into the same records (keeping an edited name and
  command) instead of adding more. Re-deriving outputs never re-extracts.
  The model page lists them under «Анимации из этой модели», with one button
  to publish the ready ones; each plays on every model of the same rig.
- **«Извлечь клипы как анимации»** stays, for re-extracting chosen clips with
  chosen commands; it writes into the same linked records.
- `command` is pre-filled from the clip name by a normalisation rule and stays
  editable:

  ```
  "Sit_Down"      → "sit_down"
  "Wave Hand"     → "wave_hand"
  "idle-breathe"  → "idle_breathe"
  "Armature|Sit"  → "sit"
  ```

  Lowercase; runs of anything outside `[a-z0-9]` collapse to a single `_`;
  leading and trailing `_` removed; a leading digit gets an `a` prefix, because
  `03` §3.1 requires `^[a-z][a-z0-9_]{1,40}$`. A name that cannot be normalised
  into that pattern is left empty for the operator to fill.

This is what turns one file from an artist into a full set of commands for the
phone.

## 11.8 USDZ — verified, and the part that is not

> Disabled on 2026-09-22 (decision 0022), **on again since 2026-09-28**
> (decision 0023), at the owner's request. Still never opened on a device; the
> one-clip limit below still holds.

Measured on **Blender 5.2.2 LTS** (the version installed locally), by exporting
a generated skinned mesh with two actions and a packed texture, then importing
the result back.

**What survives:**

| Property | Result |
|---|---|
| Skeleton and bone names | `Hips`, `Spine`, `Head` — exact. Rig compatibility by name (`04` §4.6) holds |
| Mesh | 28 triangles, intact |
| Material and texture | `Skin` material, 64×64 PNG packed inside the `.usdz` |
| **Scale** | 1.7000 m — exact, with `convert_scene_units='METERS'` |

**What does not:**

> **A USDZ carries only the armature's active action — one clip, not a clip
> library.** Exporting a scene with `Sit_Down` and `Wave_Hand` produced a USDZ
> containing `Wave_Hand` alone. `Sit_Down` was silently dropped.

This is structural: USD binds one `SkelAnimation` to a skeleton, where glTF
holds a list of named animations. It is not a flag that was set wrongly.

Consequences, which the design already fits:

- A **model** in USDZ is fine: mesh and skeleton, no clips required.
- An **animation** record is exactly one action, so one clip per USDZ is what it
  needs anyway. The converter sets that action active before exporting.
- Clips embedded in a *model's* canonical GLB do not reach USDZ. They are not
  supposed to — clips reach the phone as animation records.

**Still unverified: behaviour on an actual device.** Nothing here has been run
on an iPhone. Therefore:

- USDZ outputs are labelled «не проверено на устройстве» in the web UI until
  someone confirms otherwise.
- The browser preview is always built from the canonical GLB. USDZ is never
  rendered in the browser; it is checked structurally only (it unzips, it
  contains a `.usdc` and its textures).
- If it fails on the device, the fallback is conversion on macOS with Apple's
  own tools. The converter defines an `ExternalConverter` interface for that.
  **The interface is defined; no implementation is written.**

A note on verification method: `.usdc` is a binary crate format with a
compressed token table. Grepping it for strings gives false answers — during
this work a grep reported `Wave_Hand` present and `Sit_Down` absent, which was
right by accident. Re-importing the file is the only honest check.

## 11.9 Relationship to `tools/blend2glb`

`tools/blend2glb` stays. It is now a manual debugging tool: it runs the same
export the worker runs, on a file, without a queue or an emulator, which is how
an export-flag question gets answered in one command instead of one upload.

Its README carries the export flags verified against the installed Blender.

## 11.10 Verified export flags

Measured against **Blender 5.2.2 LTS**, `hash d13f752e3b9c`, on 2026-09-21, by
running each export and reading the result back. This table is authoritative for
both the worker and `tools/blend2glb`; re-run the check when Blender changes.

Before any export, images are packed one at a time and the failures collected.
That is how a missing texture gets named; embedding a *resolvable* one is the
exporter's own doing (§11.6).

### Canonical GLB — `bpy.ops.export_scene.gltf`

| Flag | Value | Why not the default |
|---|---|---|
| `export_format` | `'GLB'` | One file, textures embedded |
| `export_yup` | `True` | Default, and what glTF requires |
| `export_animation_mode` | `'ACTIONS'` | **Every action becomes its own named clip.** This is what §11.7 depends on |
| `export_animations` | `True` | Default |
| `export_nla_strips` | `False` | Default is `True`; NLA strips would produce clips that do not correspond to actions |
| `export_force_sampling` | `True` | Default. Bakes drivers and constraints into keyframes the runtime can read |
| `export_anim_single_armature` | `True` | Default |
| `export_rest_position_armature` | `True` | Default. The mesh exports in rest pose; the clips carry the movement |
| `export_skins` | `True` | Default |
| `export_def_bones` | `False` | Default. Keeping every bone keeps bone names matching the rig (`04` §4.6) |
| `export_materials` | `'EXPORT'` | Default |
| `export_image_format` | `'AUTO'` | Default. Keeps PNG as PNG |
| `export_keep_originals` | `False` | Default. `True` would write textures beside the file instead of into it |
| `export_apply` | `False` | Default. Applying modifiers would change the triangle count metadata describes |
| `use_selection`, `use_visible` | `False` | Defaults. The scene is built by the worker; nothing is selected |

Verified result: two actions produced two clips (`Sit_Down`, `Wave_Hand`, 2.000 s
each, 9 channels), one skin with joints `Hips`, `Spine`, `Head`, one material
and one 424-byte embedded PNG, 28 triangles. `@gltf-transform/core` reads all of
it — the same parser the extraction step uses.

### FBX output — `bpy.ops.export_scene.fbx` (`export_format.py`)

| Flag | Value | Why not the default |
|---|---|---|
| `add_leaf_bones` | `False` | **Default is `True`.** Adds `Head_end` and friends — bones the rig does not have (04 §4.6) |
| `bake_anim_use_nla_strips` | `True` | Each clip is put in its own NLA strip named as the clip; the take is named after the strip |
| `bake_anim_use_all_actions` | `False` | **Default is `True`**, which names every take `Rig|Idle_Breathe` — the name Unity shows |
| `path_mode`, `embed_textures` | `'COPY'`, `True` | **Default does not embed.** The `.fbx` alone carries its textures |
| `axis_forward`, `axis_up` | `'-Z'`, `'Y'` | Y-up, as glTF and Unity |
| `apply_scale_options` | `'FBX_SCALE_ALL'` | Keeps metres metres on re-import |

Before the export: the glTF importer's hidden bone-display `Icosphere` is
dropped (the FBX exporter does not skip hidden objects), and the importer's own
NLA tracks are removed (a strip given a taken name becomes `Idle_Breathe.001`).
Verified by re-import: 74 triangles, bones `Head Hips Spine`, takes
`Idle_Breathe` and `Sit_Down`, 64 px texture embedded; an animation has no mesh.

### OBJ output — `bpy.ops.wm.obj_export` (`export_format.py`)

| Flag | Value | Why |
|---|---|---|
| `export_animation` | `False` | OBJ has no animation; the rest pose is exported |
| `path_mode` | `'STRIP'` | The `.mtl` names the texture without a path. `'RELATIVE'` wrote `../../../../skin_diffuse.png` — relative to a `.blend` that does not exist |
| `export_triangulated_mesh` | `True` | Triangles, as every other output |
| `forward_axis`, `up_axis` | `'NEGATIVE_Z'`, `'Y'` | Y-up |

The textures are written beside `model.obj`; the worker packs the directory
into `model.obj.zip` with a fixed timestamp, so the same export gives the same
bytes and the same `content_hash`.

### USDZ output — `bpy.ops.wm.usd_export`

The `.usdz` extension on `filepath` is what selects the zipped package.

| Flag | Value | Why not the default |
|---|---|---|
| `export_animation` | `True` | **Default is `False`.** Without it the USDZ has no animation at all |
| `export_armatures` | `True` | Default |
| `only_deform_bones` | `False` | Default. Keeps bone names aligned with the rig |
| `export_materials` | `True` | Default |
| `generate_preview_surface` | `True` | Default. `UsdPreviewSurface` is what RealityKit renders |
| `export_textures_mode` | `'NEW'` | Default. Writes textures into the package |
| `convert_orientation` | `True` | **Default is `False`.** USD is Y-up; without this the model lies on its side |
| `export_global_forward_selection` | `'NEGATIVE_Z'` | With the above |
| `export_global_up_selection` | `'Y'` | With the above |
| `convert_scene_units` | `'METERS'` | Default. Verified: 1.7000 m in, 1.7000 m out |
| `triangulate_meshes` | `True` | Default is `False`; RealityKit is happier with triangles |
| `root_prim_path` | `'/root'` | Default |
| `export_cameras`, `export_lights` | `False` | Defaults are `True`. The scene has neither, and the app supplies its own |
| `relative_paths` | `True` | Default |

**The limitation from §11.8 applies: only the armature's active action is
exported.** The worker sets the action it wants active before calling this.

## 11.11 The format matrix

`npm run matrix` is the regression shield for everything above. One character
is built in code (`workers/converter/test/support/build_character.py`) — rig
`Hips/Spine/Head`, a skinned 12-triangle body with a 64 px texture, a hat on the
head bone, actions `Idle_Breathe` and `Sit_Down`, and the hidden high-poly and
rig widgets a working file carries — and handed over in every format below. Each
goes through the **live service**: a draft record, an upload to the Storage
emulator, the real storage trigger, the real worker loop.

Prerequisites: `npm run dev` running. **Stop the stand's own converter first**
(it starts with `npm run dev`): it would race the matrix for the jobs with
whatever code it loaded at start. The matrix detects that — every job records
`lastWorkerId` — and fails with that message rather than passing on someone
else's work.

It writes into `demo-holo-web` (the project the trigger serves), names every
record «matrix · …», never publishes, and deletes its drafts, jobs and draft
files afterwards. `HOLO_MATRIX_REPORT=<file>` writes the table.

Result on 2026-09-22, Blender 5.2.2 LTS, outputs `glb` only (USDZ off, decision 0022; 53 checks,
all green, ~45 s):

| Upload | Intake | Check | Tris | Bones | Clips | Texture |
|---|---|---|---|---|---|---|
| `.blend` (packed) | accepted | ok | 74 | Head Hips Spine | Idle_Breathe, Sit_Down | 64 px |
| `.glb` | accepted | ok | 74 | Head Hips Spine | Idle_Breathe, Sit_Down | 64 px |
| `.fbx` (embedded textures) | accepted | ok | 74 | Head Hips Spine | Idle_Breathe, Sit_Down | 64 px |
| `.usdz` | accepted | ok | 74 | Head Hips Spine | **Sit_Down only** (§11.8) | 64 px |
| `.zip`: `model/*.fbx` + `textures/*.png` | accepted | ok | 74 | Head Hips Spine | Idle_Breathe, Sit_Down | 64 px |
| `.zip`: `.gltf` + `.bin` + `.png` | accepted | ok | 74 | Head Hips Spine | Idle_Breathe, Sit_Down | 64 px |
| `.zip`: `.blend` + `.png` (relative path) | accepted | ok | 74 | Head Hips Spine | Idle_Breathe, Sit_Down | 64 px |
| `.obj` | **refused**, no job | error | — | — | — | — |
| `.gltf` alone | **refused**, no job | error | — | — | — | — |

The matrix is in `red-proof` (`matrix-*`): with the texture relink, the
detached-mesh rule or the worker check removed, it goes red.
