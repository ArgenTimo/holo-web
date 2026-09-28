# 0025 — The owner's second batch: rigs that were there, a rig where there was none

**Stage:** 2026-09-28 · **Status:** accepted (from the owner's report after
trying the service with new files) · **Reversible:** yes, per part

## What the report said, and what it was

| Report | Cause | Now |
|---|---|---|
| Neeloo robot: "no bone errors, no animation" | its armature was hidden in the viewport; the rule for hidden objects dropped it; parts hung on bones, not skinned | armatures and parents of visible objects are kept; bone-parented parts become meshes skinned at weight 1 (82 bones) |
| Lisa "transparent" | FBX from DAZ/Mixamo wires the diffuse texture's *Color* into Alpha | Alpha from a Color output: re-wired to the image's alpha if it has real transparency (by pixels), cut otherwise |
| Drow Archer "not picked up" | GLB with `KHR_texture_transform` the inspector did not know; three maps never shipped | Khronos extensions registered; a missing normal/AO/bump map is dropped with `TEXTURES_PARTIAL` (warn) |
| Hi3D girl: small, below the floor, no rig | a static scan centred on its middle | every model stands on the floor; «Добавить базовый риг» |
| animations invisible without a body | an animation file has no mesh | a same-rig model is picked; with none, the skeleton is drawn as a body |
| «не получилось» leads nowhere | the pill linked to the library | `/jobs`: each failure with its reason and log; «понятно» per browser |
| favourites, published state on cards | — | a star (`favorite` on the record), «● в API» / «опубликовать» with undo, quick filters |

## «Добавить базовый риг» (`autorig.py`)

For a standing humanoid in a T- or A-pose: the Mixamo skeleton — all 62 bones
of the standard, so the model lands on the "Mixamo" rig — fitted to the
silhouette (hands the farthest points of the upper body, legs at the feet),
weighted by Blender's bone heat, with the two nearest bones by distance for
any vertex heat left unweighted (glTF would bind those to an added
`neutral_bone`). Only a group named after a bone counts as a weight. The mesh
is decimated first; the rig chosen by hand, if any, is cleared. It is a
heuristic: the operator is told to check it on an animation.

Verified on the owner's Hi3D scan (100k triangles, heat failed, distance
weights) and Drow Archer (47 meshes, heat): both 62 bones, 1.75 m, the Hi3D
girl walking a UE5 clip through the viewer's retarget.
