"""Canonical GLB -> one delivery format: fbx or obj (11 §11.4).

Params: input_path, output_path, format ("fbx" | "obj"), result_path
Result: { ok, blender_version, format, files[], error? }

usdz has its own script, export_usdz.py: one clip, and its own flags.

fbx  — one file, textures embedded, every action as its own take. Leaf bones
       are not added: the rig's bone list is exact (04 §4.6), and the
       normaliser removes them again on the way in anyway.
obj  — a directory: model.obj, model.mtl and the textures in the same folder,
       because OBJ cannot embed anything, and the .mtl names them without a
       path. The worker zips it. The mesh is exported in the rest pose; OBJ
       has no skeleton and no animation (11 §11.4).
"""

import os
import traceback

import bpy

import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _common import (  # noqa: E402
    armatures,
    drop_non_runtime_objects,
    read_params,
    require_file,
    reset_scene,
    write_result,
)

# 11 §11.10 — verified against Blender 5.2.2 LTS by a re-import in
# test/blender-integration.test.ts. The defaults that are wrong here are
# add_leaf_bones (True), bake_anim_use_nla_strips (True) and embed_textures.
FBX_EXPORT_FLAGS = dict(
    use_selection=False,
    object_types={"ARMATURE", "MESH", "EMPTY"},
    apply_unit_scale=True,
    apply_scale_options="FBX_SCALE_ALL",
    axis_forward="-Z",
    axis_up="Y",
    add_leaf_bones=False,
    primary_bone_axis="Y",
    secondary_bone_axis="X",
    use_armature_deform_only=False,
    bake_anim=True,
    bake_anim_use_all_bones=True,
    # One take per NLA strip, named after the strip — see takes_from_actions.
    # With use_all_actions instead, every take is named "Rig|Idle_Breathe",
    # and Unity or a re-import show that as the clip name.
    bake_anim_use_nla_strips=True,
    bake_anim_use_all_actions=False,
    bake_anim_force_startend_keying=True,
    path_mode="COPY",
    embed_textures=True,
    mesh_smooth_type="FACE",
)

OBJ_EXPORT_FLAGS = dict(
    export_animation=False,
    apply_modifiers=True,
    export_selected_objects=False,
    export_uv=True,
    export_normals=True,
    export_materials=True,
    export_triangulated_mesh=True,
    forward_axis="NEGATIVE_Z",
    up_axis="Y",
    # Texture names only, and the textures beside the .obj: an absolute or
    # "relative to the .blend" path is meaningless on the receiving machine.
    path_mode="STRIP",
)


def write_images(directory):
    """Unpacks every image into `directory`, so an exporter can reference it.

    The canonical GLB carries its textures packed (11 §11.3); FBX and OBJ
    exporters copy or reference image *files*.
    """
    os.makedirs(directory, exist_ok=True)
    written = []
    for image in bpy.data.images:
        if image.type != "IMAGE" or not image.has_data and not image.packed_file:
            continue
        name = bpy.path.clean_name(image.name)
        if not name.lower().endswith(".png"):
            name += ".png"
        path = os.path.join(directory, name)
        image.filepath_raw = path
        image.file_format = "PNG"
        image.save()
        written.append(path)
    return written


def takes_from_actions():
    """One NLA track per action, its strip named exactly as the clip.

    The FBX exporter names a take after its strip, so the file carries
    `Idle_Breathe` — the name in the catalog's `clips` and in the GLB — rather
    than `Rig|Idle_Breathe`.
    """
    actions = list(bpy.data.actions)
    names = [action.name for action in actions]
    for armature in armatures():
        data = armature.animation_data or armature.animation_data_create()
        data.action = None
        # The glTF importer already made a track per action, holding the names
        # these strips need; a strip given a taken name becomes `name.001`.
        for track in list(data.nla_tracks):
            data.nla_tracks.remove(track)
        for name, action in zip(names, actions):
            track = data.nla_tracks.new()
            track.name = f"take:{name}"
            strip = track.strips.new(name, int(action.frame_range[0]), action)
            strip.name = name
    return names


def rest_pose():
    """OBJ bakes the current pose into the mesh; the rest pose is the model."""
    for armature in armatures():
        armature.data.pose_position = "REST"
        if armature.animation_data is not None:
            armature.animation_data.action = None


def main():
    params = read_params()
    fmt = params["format"]
    result = {"ok": False, "blender_version": bpy.app.version_string, "format": fmt}

    try:
        reset_scene()
        result["input_bytes"] = require_file(params["input_path"])
        bpy.ops.import_scene.gltf(filepath=params["input_path"])
        # The glTF importer draws bones with a hidden "Icosphere" mesh. The
        # FBX exporter does not skip hidden objects, so without this every
        # .fbx — an animation's included — would carry a stray mesh.
        drop_non_runtime_objects()

        out = params["output_path"]
        if fmt == "fbx":
            write_images(os.path.join(os.path.dirname(out), "_fbx_textures"))
            result["takes"] = takes_from_actions()
            bpy.ops.export_scene.fbx(filepath=out, **FBX_EXPORT_FLAGS)
            result["files"] = [out]
        elif fmt == "obj":
            # `out` is a directory for OBJ: the worker packs it.
            os.makedirs(out, exist_ok=True)
            write_images(out)
            rest_pose()
            bpy.ops.wm.obj_export(filepath=os.path.join(out, "model.obj"), **OBJ_EXPORT_FLAGS)
            result["files"] = sorted(
                os.path.relpath(os.path.join(root, f), out)
                for root, _, names in os.walk(out)
                for f in names
            )
        else:
            raise ValueError(f"unknown format {fmt}")

        result["ok"] = True
    except BaseException as error:  # noqa: BLE001
        # BaseException, not Exception: see normalize.py.
        result["error"] = f"{type(error).__name__}: {error}"
        result["traceback"] = traceback.format_exc()[-4000:]

    write_result(params, result)


main()
