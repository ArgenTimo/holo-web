# 0023 — Four delivery formats: glb, usdz, fbx, obj

**Stage:** 2026-09-28 · **Status:** accepted (asked for by the owner:
"the API must return models in at least usdz, glb, fbx, obj") ·
**Supersedes:** [0022](0022-usdz-disabled.md) · **Reversible:** yes — narrow
`OUTPUT_FORMATS`

## Decision

`RUNTIME_FORMATS` is `glb, usdz, fbx, obj`, and the default `OUTPUT_FORMATS` is
all four. Every one is derived from the canonical GLB (`11` §11.3), never from
the upload.

| Format | Model | Animation | What the file is |
|---|---|---|---|
| `glb` | yes | yes | The canonical GLB itself |
| `usdz` | yes | yes | `export_usdz.py`: mesh, skeleton, textures, **one** clip (`11` §11.8) |
| `fbx` | yes | yes | `export_format.py`: binary FBX, textures embedded, one take per clip named exactly as the clip |
| `obj` | yes | **no** | `export_format.py`, packed by the worker: `model.obj.zip` holding `model.obj`, `model.mtl` and the textures side by side. Rest pose, no skeleton |

**OBJ is for models only.** OBJ has no skeleton and no animation, so an
animation in OBJ would be an empty file. `FORMATS_BY_KIND` in
`shared/src/output-formats.ts` says so once, and `formatsForKind` applies it
everywhere a set of formats meets a record: the job the functions queue, the
set the worker checks a job against, what publishing requires
(`publishBlockers`), and the rows the UI shows. `?format=obj` on the catalog
therefore returns models and no animations — the existing rule that entries
without the format are left out.

**USDZ is on again, still not verified on a device.** Decision 0022 turned it
off for two reasons: no one had opened one on an iPhone, and a USDZ carries one
clip. Both still hold and are recorded in `11` §11.8; the owner asked for the
format anyway. The UI keeps its «не проверено на устройстве» label on USDZ
outputs. The flag `HOLO_ENABLE_UNVERIFIED_USDZ` is removed.

## Why these shapes

- **FBX take names.** Blender names an exported take `Rig|Idle_Breathe`, and
  Unity shows that as the clip name. The exporter names a take after its NLA
  strip, so `export_format.py` puts each action in its own strip named as the
  clip. The glTF importer's own tracks are removed first: a strip given a
  name already taken becomes `Idle_Breathe.001`.
- **No stray mesh in an FBX.** The glTF importer draws bones with a hidden
  `Icosphere`; the FBX exporter does not skip hidden objects. It is dropped
  before export — without that, every `.fbx`, animations included, carried 80
  extra triangles.
- **OBJ as a `.zip`.** OBJ cannot embed a material or a texture. The `.mtl`
  names the texture without a path (`path_mode="STRIP"`; `"RELATIVE"` wrote a
  path relative to a `.blend` that does not exist), and all three travel in one
  archive packed with a fixed timestamp, so an unchanged republish keeps its
  `content_hash` (`03` §3.3).

## Consequences

- Records converted before this change have `glb` (and perhaps `usdz`) only.
  Publishing them again requires the new formats: «Перегенерировать выходные
  форматы» (or `npm run regenerate`) derives them from the stored canonical GLB
  without re-uploading. Already published versions keep serving what they have.
- `/files` serves `.fbx` as `application/octet-stream` and `.zip` as
  `application/zip` (`FILE_CONTENT_TYPES`).
- Three Blender exports per upload instead of none: conversion takes longer,
  a few seconds for a small character.

## Verified

`workers/converter/test/delivery-formats.test.ts`, Blender 5.2.2 LTS: every
upload format (`.blend`, `.glb`, `.fbx`, `.usdz`, three kinds of `.zip`) as a
model and as an animation; every delivery format re-imported — triangles,
bones, clip names, embedded or packed texture; the OBJ archive's bytes stable
across two exports. Red-proof: `animation-required-as-obj`,
`fbx-carries-bone-shape-mesh`, `fbx-take-names-suffixed`,
`obj-texture-path-relative`.
