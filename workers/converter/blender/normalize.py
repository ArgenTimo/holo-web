"""Any accepted source -> the canonical GLB (11 §11.3).

Params:
  input_path, input_extension, output_path, mode ("model" | "animation"),
  result_path, search_root (optional: where to look for unresolved textures)

Result:
  { ok, blender_version, missing_images[], actions[], mesh_count,
    armature_count, dropped_objects[], dropped_bones[], renamed_actions[],
    relinked_images[], error? }
"""

import traceback

import bpy

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _common import (  # noqa: E402
    action_names,
    armatures,
    autolink_textures,
    bone_parents_to_skin,
    decimate_static,
    drop_missing_aux_textures,
    fix_texture_alpha,
    ground_to_floor,
    delete_objects,
    downscale_textures,
    drop_trivial_actions,
    is_humanoid,
    name_generic_actions,
    normalise_bone_prefixes,
    rest_height,
    scale_factor,
    scale_scene,
    drop_detached_meshes,
    drop_end_bones,
    drop_leaf_empties,
    drop_non_runtime_objects,
    import_source,
    meshes,
    normalise_action_names,
    pack_images,
    read_params,
    relink_images,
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

        # Parts hung on bones are skinned to them, so they count as the
        # character below and reach glTF as a skin.
        result["bone_parented"] = bone_parents_to_skin()

        # The same rule for every format (T3): an export has no "hidden", so
        # what is not part of the character goes by structure instead.
        result["dropped_objects"] += drop_detached_meshes()
        result["dropped_objects"] += drop_leaf_empties()

        # What an FBX round trip adds (11 §11.2): a leaf bone per chain and
        # the armature's name in front of every action.
        result["dropped_bones"] = drop_end_bones()
        result["dropped_objects"] += [
            {
                "name": f'{entry["armature"]}/{entry["bone"]}',
                "type": "BONE",
                "reason": "концевая кость без веса (добавляет экспорт FBX)",
            }
            for entry in result["dropped_bones"]
        ]
        result["renamed_actions"] = normalise_action_names()
        result["renamed_bones"] = normalise_bone_prefixes()
        if params.get("mode") == "animation":
            result["dropped_actions"] = []
        else:
            result["dropped_actions"] = drop_trivial_actions()
        # A clip named "mixamo.com" or "Layer0" takes the name the operator
        # gave the upload: "lisa", not "Layer0", in the catalog.
        result["renamed_actions"] += name_generic_actions(params.get("display_name"))

        # Textures the importer could not find beside the model, found anywhere
        # in the uploaded archive by file name (11 §11.6).
        near = os.path.dirname(params["input_path"])
        result["relinked_images"] = relink_images(params.get("search_root"), near)
        result["autolinked_textures"] = autolink_textures(params.get("search_root"), near)

        result["dropped_textures"] = drop_missing_aux_textures()
        result["alpha_fixed"] = fix_texture_alpha()

        # 11 §11.3 step 3. A texture that cannot be packed does not abort the
        # job — it is reported, and the model is produced anyway, so the
        # operator sees a white model and the name of the file to supply.
        result["missing_images"] = sorted(set(pack_images()))

        if params.get("mode") == "animation":
            # 04 §4.7 animation mode: armature and actions only.
            delete_objects(meshes())
        else:
            # A basic rig for a model without one, when the operator asked
            # (autorig.py, decision 0025) — before the size, so the model is a
            # humanoid by then and is sized as one.
            has_skin = any(
                any(m.type == "ARMATURE" and m.object for m in obj.modifiers) for obj in meshes()
            )
            if params.get("auto_rig") and not has_skin:
                from autorig import add_basic_rig

                # Reduced first: the rig then skins the mesh the phone gets,
                # and bone heat on two million triangles takes minutes.
                result["decimated"] = decimate_static()
                result["autorig"] = add_basic_rig()
            # The size the phone shows it at (normalize.py docstring, 04 §4.4).
            height = rest_height()
            factor, reason = scale_factor(
                height,
                is_humanoid(),
                params.get("target_height_m"),
                bool(params.get("keep_file_scale")),
            )
            scale_scene(factor)
            result["scale"] = {
                "factor": factor,
                "reason": reason,
                "height_before_m": height,
                "height_after_m": rest_height(),
            }
            result["grounded_m"] = ground_to_floor()
            result["decimated"] = result.get("decimated") or decimate_static()
            result["downscaled_textures"] = downscale_textures()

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
