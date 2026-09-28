# 0024 — Static models, asset packs, and sizes the converter fixes

**Stage:** 2026-09-28 · **Status:** accepted (asked for by the owner, with a
folder of real downloads that "almost always" failed to upload) ·
**Reversible:** yes, per part

## What the owner's files needed

`_data/` held four Mixamo characters (FBX), two asset packs with several
characters or an animation library each (ZIP), a scanned character (GLB,
2 M triangles, in a ZIP) and an OBJ in a RAR inside a ZIP. Run through the
converter as it was, nearly every one failed or came out wrong. Measured on
each, 2026-09-28:

| Input | Was | Now |
|---|---|---|
| Medea, Pirate (Mixamo) | 0.165 m and 0.647 m tall | 1.75 m (humanoid outside 1.2–2.3 m) |
| sci-fi girl OBJ | refused; inside a RAR; 19.2 m; no textures named in its `.mtl` | unpacked, ×0.1, textures found by material name, 150k triangles |
| Hi3D scan (GLB) | no skeleton → `NO_SKIN` error; 2 M triangles | static model, decimated to 150k |
| Ch26 (Mixamo) | `mixamorig1:` bones matching no animation; 60 MB GLB | `mixamorig:`; textures ≤ 2048 px, 23 MB |
| Mixamo characters | 4 characters → 4 rigs (65, 69, 76 bones) | one "Mixamo" rig |
| Universal Base Characters | "several models in the archive" | each character its own record, on the UE5 rig |
| Universal Animation Library | the same | mannequin + 43 animations on the UE5 rig |
| Mixamo GLBs, as measured by the inspector | 0.003–0.03 m | 1.75–1.78 m |

## Decisions

**A model without a skeleton is a model** — a statue, a prop, a scan. `NO_SKIN`
is a warning; publishing needs no rig for it; the catalog's `rig_id` is `null`
for it. `.obj` uploads are accepted. This changes the contract (`05` §5.2):
`rig_id` was a string and may now be `null`. An app must treat `null` as "no
animation plays on this model".

**Sizes are fixed by the converter**, and it says what it did
(`metadata.scale`): a character with a humanoid skeleton outside 1.2–2.3 m is
scaled to 1.75 m; anything else outside 0.3–3 m is scaled by the power of ten
that brings it back. The operator can set a height or keep the file's scale
on the model page. Object scale, not applied transforms: an animation made
for the unscaled skeleton still fits.

**Standard skeletons** (`shared/src/standard-skeletons.ts`): Mixamo (62
bones) and the UE5 mannequin (65). A character carrying every bone of one
gets its rig; extra bones ride along as the `BONES_EXTRA` warning.

**Archives** hold several assets. Files are grouped by name (one character
exported for three engines is one asset), the glTF of a group preferred; the
upload page lists the groups, hair and brows unticked, uploads the pack
once and copies it under each chosen record. `.rar`, `.7z` and archives inside
archives are opened with `unar`.

**Heavy static meshes are decimated** to 150k triangles; a skinned one is not
(its weights would tear) — `TRI_HIGH` warns instead. Textures over 2048 px are
scaled down.

**Any animation plays on any model — in the viewer.** Bones are matched by
humanoid role (`humanoid-map.ts`) and the motion moved across
(`web/src/viewer/retarget.ts`). The phone still plays an animation only on a
model of the same `rig_id`; the console labels the rest "перенос, только
предпросмотр".
