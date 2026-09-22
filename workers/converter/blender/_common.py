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


def _objects_in_hidden_collections():
    """Names of objects living on a collection the artist has switched off.

    Rigify puts its eighty control widgets on a collection that is excluded
    from the view layer; a sculpt source usually sits on one that is simply
    hidden. Neither is runtime content, and neither is reachable from the
    object's own flags — it is the collection that is hidden, not the object.
    """
    hidden = set()

    def walk(layer_collection):
        if layer_collection.exclude or layer_collection.hide_viewport:
            for obj in layer_collection.collection.all_objects:
                hidden.add(obj.name)
        for child in layer_collection.children:
            walk(child)

    try:
        walk(bpy.context.view_layer.layer_collection)
    except AttributeError:
        # No view layer (some import paths); nothing is hidden by a collection.
        pass

    return hidden


def drop_non_runtime_objects():
    """Removes what the artist is not looking at, before export.

    A working `.blend` is not a runtime scene. It carries the high-poly the
    game mesh was baked from, rig control widgets, reference planes, lights —
    all hidden, all irrelevant, and all exported by default, because the glTF
    exporter takes the whole file unless told otherwise.

    Left in, they arrive as a second model inside the first: one skinned and
    animated, one static and enormous. That is what this function exists to
    prevent, and it reports what it removed so the operator is never surprised
    by geometry that went missing.
    """
    hidden_by_collection = _objects_in_hidden_collections()
    dropped = []

    for obj in list(bpy.data.objects):
        reason = None

        if obj.name in hidden_by_collection:
            reason = "коллекция скрыта или исключена"
        elif obj.hide_render:
            reason = "скрыт в рендере"
        else:
            try:
                if not obj.visible_get():
                    reason = "скрыт во вьюпорте"
            except RuntimeError:
                # Not in this view layer at all, which is itself a hiding.
                reason = "не входит в слой вида"

        if reason is None:
            continue

        dropped.append({"name": obj.name, "type": obj.type, "reason": reason})
        bpy.data.objects.remove(obj, do_unlink=True)

    return dropped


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
