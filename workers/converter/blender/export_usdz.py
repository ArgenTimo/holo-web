"""Canonical GLB -> USDZ (11 §11.4, §11.8).

Params: input_path, output_path, result_path, active_action (optional)
Result: { ok, blender_version, exported_action, error? }

A USDZ carries only the armature's ACTIVE action — one clip, not a library
(11 §11.8, verified). `active_action` chooses which one; without it the export
carries whichever action Blender has bound, which is why it is set explicitly.
"""

import traceback

import bpy

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _common import armatures, read_params, require_file, reset_scene, write_result  # noqa: E402

# 11 §11.10 — verified against Blender 5.2.2 LTS. The defaults that are wrong
# here are export_animation (False), convert_orientation (False) and
# triangulate_meshes (False).
USDZ_EXPORT_FLAGS = dict(
    export_animation=True,
    export_armatures=True,
    only_deform_bones=False,
    export_materials=True,
    generate_preview_surface=True,
    export_textures_mode="NEW",
    convert_orientation=True,
    export_global_forward_selection="NEGATIVE_Z",
    export_global_up_selection="Y",
    convert_scene_units="METERS",
    triangulate_meshes=True,
    root_prim_path="/root",
    export_cameras=False,
    export_lights=False,
    relative_paths=True,
)


def bind_action(name):
    """Binds `name` to every armature, so the export carries that clip."""
    action = bpy.data.actions.get(name)
    if action is None:
        return None
    for armature in armatures():
        if armature.animation_data is None:
            armature.animation_data_create()
        armature.animation_data.action = action
    return name


def main():
    params = read_params()
    result = {"ok": False, "blender_version": bpy.app.version_string}

    try:
        reset_scene()
        result["input_bytes"] = require_file(params["input_path"])
        bpy.ops.import_scene.gltf(filepath=params["input_path"])

        requested = params.get("active_action")
        if requested:
            result["exported_action"] = bind_action(requested)
        else:
            existing = [a for a in armatures() if a.animation_data and a.animation_data.action]
            result["exported_action"] = (
                existing[0].animation_data.action.name if existing else None
            )

        bpy.ops.wm.usd_export(filepath=params["output_path"], **USDZ_EXPORT_FLAGS)
        result["ok"] = True
    except BaseException as error:  # noqa: BLE001
        # BaseException, not Exception: a SystemExit escaping here would leave
        # the result file untouched, and the worker would read a previous
        # job's result as this one's.
        result["error"] = f"{type(error).__name__}: {error}"
        result["traceback"] = traceback.format_exc()[-4000:]

    write_result(params, result)


main()
