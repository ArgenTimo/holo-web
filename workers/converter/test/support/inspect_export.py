"""Re-imports a delivered file and reports what a client would find in it.

    blender -b --factory-startup --python inspect_export.py -- <params.json>

Params: input_path, result_path
Result: { ok, triangles, height_m, bones[], actions[{name, seconds}], images[{name, width, height}], error? }

Used by delivery-formats.test.ts. Reading the file back through Blender's own
importer is the check: grepping a binary FBX or a USD crate for names gives
false answers (11 §11.8).
"""

import json
import os
import sys
import traceback

import bpy

params = json.load(open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8"))
result = {"ok": False}

try:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    path = params["input_path"]
    extension = os.path.splitext(path)[1].lower()
    if extension == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif extension == ".obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif extension == ".usdz":
        bpy.ops.wm.usd_import(filepath=path)
    elif extension == ".glb":
        bpy.ops.import_scene.gltf(filepath=path)
    else:
        raise ValueError(f"cannot inspect {extension}")

    depsgraph = bpy.context.evaluated_depsgraph_get()
    triangles = 0
    zs = []
    for obj in bpy.data.objects:
        # The glTF importer's bone-display "Icosphere" is hidden; so is
        # nothing a client would render.
        if obj.type != "MESH" or not obj.visible_get():
            continue
        mesh = obj.evaluated_get(depsgraph).to_mesh()
        mesh.calc_loop_triangles()
        triangles += len(mesh.loop_triangles)
        zs += [(obj.matrix_world @ v.co).z for v in mesh.vertices]

    fps = bpy.context.scene.render.fps
    result.update(
        ok=True,
        triangles=triangles,
        height_m=round(max(zs) - min(zs), 3) if zs else None,
        bones=sorted(b.name for o in bpy.data.objects if o.type == "ARMATURE" for b in o.data.bones),
        actions=sorted(
            [{"name": a.name, "seconds": round((a.frame_range[1] - a.frame_range[0]) / fps, 2)}
             for a in bpy.data.actions],
            key=lambda entry: entry["name"],
        ),
        images=[
            {"name": i.name, "width": i.size[0], "height": i.size[1]}
            for i in bpy.data.images
            if i.type == "IMAGE"
        ],
    )
except BaseException as error:  # noqa: BLE001
    result["error"] = f"{type(error).__name__}: {error}"
    result["traceback"] = traceback.format_exc()[-4000:]

with open(params["result_path"], "w", encoding="utf-8") as handle:
    json.dump(result, handle)
