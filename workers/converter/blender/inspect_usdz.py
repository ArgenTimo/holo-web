"""Reads a USDZ back (11 §11.8).

Params: input_path, result_path
Result: { ok, blender_version, bones[], actions[], meshes, materials, images[],
          height_m, error? }

`.usdc` is a binary crate format with a compressed token table: grepping it for
strings gives false answers. Re-importing is the only honest check, and it is
the structural check 11 §11.8 promises in place of rendering USDZ in a browser.
"""

import traceback

import bpy
from mathutils import Vector

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _common import action_names, armatures, meshes, read_params, reset_scene, write_result  # noqa: E402


def main():
    params = read_params()
    result = {"ok": False, "blender_version": bpy.app.version_string}

    try:
        reset_scene()
        bpy.ops.wm.usd_import(
            filepath=params["input_path"],
            import_skeletons=True,
            import_materials=True,
        )

        bones = []
        for armature in armatures():
            bones.extend(bone.name for bone in armature.data.bones)

        zs = []
        for obj in meshes():
            for corner in obj.bound_box:
                zs.append((obj.matrix_world @ Vector(corner)).z)

        result["bones"] = bones
        result["actions"] = action_names()
        result["meshes"] = len(meshes())
        result["materials"] = sorted(m.name for m in bpy.data.materials)
        result["images"] = sorted(i.name for i in bpy.data.images if i.name != "Render Result")
        result["height_m"] = round(max(zs) - min(zs), 4) if zs else 0.0
        result["ok"] = True
    except BaseException as error:  # noqa: BLE001
        # BaseException, not Exception: a SystemExit escaping here would leave
        # the result file untouched, and the caller would read a previous
        # run's result as this one's.
        result["error"] = f"{type(error).__name__}: {error}"
        result["traceback"] = traceback.format_exc()[-4000:]

    write_result(params, result)


main()
