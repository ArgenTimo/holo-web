"""Any accepted source -> the canonical GLB (11 §11.3).

Params:
  input_path, input_extension, output_path, mode ("model" | "animation"),
  result_path

Result:
  { ok, blender_version, missing_images[], actions[], mesh_count,
    armature_count, error? }
"""

import traceback

import bpy

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _common import (  # noqa: E402
    action_names,
    armatures,
    delete_objects,
    drop_non_runtime_objects,
    import_source,
    meshes,
    pack_images,
    read_params,
    reset_scene,
    write_result,
)

# 11 §11.10 — verified against Blender 5.2.2 LTS.
GLB_EXPORT_FLAGS = dict(
    export_format="GLB",
    export_yup=True,
    export_apply=False,
    export_skins=True,
    export_animations=True,
    # Every action becomes its own named clip. Clip extraction (11 §11.7)
    # depends entirely on this.
    export_animation_mode="ACTIONS",
    export_nla_strips=False,
    export_force_sampling=True,
    export_bake_animation=False,
    export_anim_single_armature=True,
    export_rest_position_armature=True,
    # Keeping every bone keeps bone names matching the rig (04 §4.6).
    export_def_bones=False,
    export_materials="EXPORT",
    export_image_format="AUTO",
    export_keep_originals=False,
    export_extras=False,
    use_selection=False,
    use_visible=False,
)


def main():
    params = read_params()
    result = {"ok": False, "blender_version": bpy.app.version_string}

    try:
        reset_scene()
        import_source(params["input_path"], params["input_extension"])

        # A working .blend is not a runtime scene: the high-poly source, the rig
        # widgets and the reference geometry are all in there, all hidden, and
        # all exported by default. Left in, they arrive as a second model inside
        # the first (11 §11.3).
        result["dropped_objects"] = drop_non_runtime_objects()

        # 11 §11.3 step 3. A texture that cannot be packed does not abort the
        # job — it is reported, and the model is produced anyway, so the
        # operator sees a white model and the name of the file to supply.
        result["missing_images"] = sorted(set(pack_images()))

        if params.get("mode") == "animation":
            # 04 §4.7 animation mode: armature and actions only.
            delete_objects(meshes())

        result["actions"] = action_names()
        result["mesh_count"] = len(meshes())
        result["armature_count"] = len(armatures())

        bpy.ops.export_scene.gltf(filepath=params["output_path"], **GLB_EXPORT_FLAGS)

        result["ok"] = True
    except BaseException as error:  # noqa: BLE001
        # BaseException, not Exception: a SystemExit escaping here would leave
        # the result file untouched, and the worker would read whatever was
        # there before — a previous job's success.
        result["error"] = f"{type(error).__name__}: {error}"
        result["traceback"] = traceback.format_exc()[-4000:]

    write_result(params, result)


main()
