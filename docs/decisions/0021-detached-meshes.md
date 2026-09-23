# 0021 — What is not part of the character is dropped, in every format

**Stage:** night 2026-09-22 (T3) · **Status:** accepted · **Reversible:** yes —
one function, `drop_detached_meshes` in `workers/converter/blender/_common.py`

## Decision

When normalising a **model** that has at least one skinned mesh, the converter
drops every mesh that is neither skinned nor in the same object hierarchy as a
skinned mesh's armature. Each is listed in the job's `droppedObjects` with the
reason «не привязан к скелету персонажа». Runs for every input format, after
the `.blend`-only hidden-object rule.

## Why

Measured on 2026-09-22 (`docs/STATUS.md` §5): the same character gave 44
triangles from its `.blend` and 2252 from its `.glb`/`.fbx`/`.usdz` exports.
The `.blend` rule drops what is hidden, and only a `.blend` can say that —
re-measured tonight, Blender 5.2.2 with default export flags: the hidden
high-poly arrives **visible** from all three exports.

Every format does keep *structure*: which mesh is skinned, and what it is
parented under. A high-poly sculpt or a reference plane is neither skinned nor
attached to the rig.

"Same hierarchy", not "parented to a bone": USD turns a hat parented to the
head bone into a plain child of the rig's root transform (measured), and a
bone-only rule would have dropped it from `.usdz` alone — the inconsistency
this decision exists to remove.

## What it costs

A deliberate static accessory placed next to the character but not parented to
it is dropped too. It would not follow the character on the phone either; the
job lists it by name, so the operator can parent it and re-upload.

A file with **no** skinned mesh is left alone: there is no character to belong
to, and `NO_SKIN` already reports that.

## Checked by

`workers/converter/test/blender-integration.test.ts`, «hidden geometry,
whatever the input format»: one character built in code, exported by Blender to
`.glb`, `.fbx`, `.usdz`; all four normalise to 74 triangles (cube 12 + hat 62).
red-proof `detached-meshes-kept`, `bone-attached-mesh-dropped` — both red.
