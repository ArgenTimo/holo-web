"""Shared helpers for the Blender scripts the converter runs (11 §11.10).

Every script takes one argument after `--`: the path of a JSON file holding its
parameters. It writes its result to the path in `result_path`. Passing a file
rather than flags keeps the argument list out of process listings and makes the
result machine-readable without parsing stdout, which Blender fills with its
own noise.
"""

import json
import os
import sys

import bpy


def read_params():
    """The JSON file named after `--` on the command line."""
    argv = sys.argv
    if "--" not in argv:
        raise RuntimeError("expected: blender -b --python <script> -- <params.json>")
    params_path = argv[argv.index("--") + 1]
    with open(params_path, "r", encoding="utf-8") as handle:
        return json.load(handle)


def write_result(params, result):
    with open(params["result_path"], "w", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    # 11 §11.3 step 2: metres, scale 1.0. Everything downstream — height_m in
    # the catalog, the 1.7 m reference in the viewer — assumes this.
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    return scene


def pack_images():
    """Packs every image that can be packed, and names the ones that cannot.

    This is the single source of truth for "which textures are missing"
    (11 §11.6): it reports what Blender actually failed to resolve, rather than
    what a path check guessed a moment earlier.

    `bpy.ops.file.pack_all()` raises on the first unresolvable path, which would
    abort the whole conversion over one texture. Packing image by image produces
    the canonical GLB anyway: the operator gets a model that is white where a
    texture is missing, plus the name of the file to supply, which is a far
    better answer than "conversion failed".
    """
    failed = []
    for image in bpy.data.images:
        if image.source != "FILE" or image.packed_file is not None:
            continue
        try:
            image.pack()
        except RuntimeError:
            failed.append(image.filepath or image.name)
    return failed


def action_names():
    return sorted(action.name for action in bpy.data.actions)


def armatures():
    return [obj for obj in bpy.data.objects if obj.type == "ARMATURE"]


def meshes():
    return [obj for obj in bpy.data.objects if obj.type == "MESH"]


def delete_objects(objects):
    for obj in objects:
        bpy.data.objects.remove(obj, do_unlink=True)


def require_file(path):
    """Fails with something readable when the input is not where it should be.

    Blender's own message for a missing or empty input is "Please select a
    file", which says nothing about which file or why — and costs an hour to
    trace back from a job log.
    """
    if not os.path.isabs(path):
        raise RuntimeError(f"input path is not absolute: {path!r}")
    if not os.path.exists(path):
        raise RuntimeError(f"input file does not exist: {path!r}")
    size = os.path.getsize(path)
    if size == 0:
        raise RuntimeError(f"input file is empty: {path!r}")
    return size


def import_source(path, extension):
    """Open or import a source file into the current scene (11 §11.2)."""
    require_file(path)
    if extension == "blend":
        # No --enable-autoexec anywhere, so a .blend cannot run its embedded
        # scripts (07 §7.1).
        bpy.ops.wm.open_mainfile(filepath=path, load_ui=False)
        scene = bpy.context.scene
        scene.unit_settings.system = "METRIC"
        scene.unit_settings.scale_length = 1.0
    elif extension == "fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif extension in ("glb", "gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif extension == "obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif extension == "usdz":
        bpy.ops.wm.usd_import(filepath=path)
    else:
        raise RuntimeError(f"unsupported source extension: {extension}")
