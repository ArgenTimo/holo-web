"""Canonical GLB -> a GLB holding one action, armature only (11 §11.7).

Params: input_path, output_path, clip_name, result_path
Result: { ok, blender_version, exported_clip, available_clips[], error? }

This is what turns one .blend from an artist into a set of commands for the
phone: the model's canonical GLB carries every action as a clip, and each
selected clip becomes an animation record with a GLB of its own.
"""

import traceback

import bpy

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _common import (  # noqa: E402
    action_names,
    delete_objects,
    meshes,
    read_params,
    require_file,
    reset_scene,
    write_result,
)

GLB_EXPORT_FLAGS = dict(
    export_format="GLB",
    export_yup=True,
    export_skins=True,
    export_animations=True,
    export_animation_mode="ACTIONS",
    export_nla_strips=False,
    export_force_sampling=True,
    export_anim_single_armature=True,
    export_rest_position_armature=True,
    export_def_bones=False,
    export_materials="NONE",
    use_selection=False,
    use_visible=False,
)


def main():
    params = read_params()
    result = {"ok": False, "blender_version": bpy.app.version_string}

    try:
        reset_scene()
        require_file(params["input_path"])
        bpy.ops.import_scene.gltf(filepath=params["input_path"])

        available = action_names()
        result["available_clips"] = available

        wanted = params["clip_name"]
        if wanted not in available:
            raise RuntimeError(f"clip {wanted!r} is not in this file: {available}")

        # Everything except the wanted action goes, so ACTIONS mode exports
        # exactly one clip.
        for action in list(bpy.data.actions):
            if action.name != wanted:
                bpy.data.actions.remove(action)

        # 04 §4.7 animation mode: no meshes.
        delete_objects(meshes())

        bpy.ops.export_scene.gltf(filepath=params["output_path"], **GLB_EXPORT_FLAGS)

        result["exported_clip"] = wanted
        result["ok"] = True
    except BaseException as error:  # noqa: BLE001
        # BaseException, not Exception: a SystemExit escaping here would leave
        # the result file untouched, and the worker would read a previous
        # job's result as this one's.
        result["error"] = f"{type(error).__name__}: {error}"
        result["traceback"] = traceback.format_exc()[-4000:]

    write_result(params, result)


main()
