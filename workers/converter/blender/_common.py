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


def _find_by_basename(root, basename):
    """Every file under `root` whose name is `basename`, ignoring case."""
    wanted = basename.lower()
    found = []
    for directory, _dirs, files in os.walk(root):
        for name in files:
            if name.lower() == wanted:
                found.append(os.path.join(directory, name))
    return sorted(found)


def relink_images(search_root):
    """Points unresolved images at a file of the same name under `search_root`.

    An FBX stores the path the texture had on the artist's machine. Blender's
    importer then looks for it only *below the FBX's own folder*, so a `.zip`
    laid out as `model/hero.fbx` + `textures/skin.png` arrives white although
    the texture was sent (measured, 2026-09-22). Searching the whole unpacked
    archive by file name finds it. More than one candidate is ambiguous and is
    left alone — `pack_images` will then name it as missing.

    Returns `[{image, path}]` for what was relinked, for the job log.
    """
    relinked = []
    if not search_root or not os.path.isdir(search_root):
        return relinked
    for image in bpy.data.images:
        if image.source != "FILE" or image.packed_file is not None:
            continue
        current = bpy.path.abspath(image.filepath) if image.filepath else ""
        if current and os.path.exists(current):
            continue
        basename = bpy.path.basename(image.filepath or image.name)
        if not basename:
            continue
        candidates = _find_by_basename(search_root, basename)
        if len(candidates) != 1:
            continue
        image.filepath = candidates[0]
        image.reload()
        relinked.append({"image": image.name, "path": os.path.relpath(candidates[0], search_root)})
    return relinked


END_BONE_SUFFIXES = ("_end", ".end")


def _weighted_group_names():
    """Vertex-group names that carry any weight on any mesh."""
    names = set()
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        used = set()
        for vertex in obj.data.vertices:
            for group in vertex.groups:
                if group.weight > 0.0:
                    used.add(group.group)
        for group in obj.vertex_groups:
            if group.index in used:
                names.add(group.name)
    return names


def _action_fcurves(action):
    """F-curves of an action, for both the legacy and the layered action API."""
    curves = list(getattr(action, "fcurves", None) or [])
    for layer in getattr(action, "layers", []) or []:
        for strip in getattr(layer, "strips", []) or []:
            for bag in getattr(strip, "channelbags", []) or []:
                curves.extend((bag, curve) for curve in bag.fcurves)
    return curves


def _remove_bone_curves(bone_names):
    for action in bpy.data.actions:
        for entry in _action_fcurves(action):
            owner, curve = entry if isinstance(entry, tuple) else (action, entry)
            for name in bone_names:
                if f'pose.bones["{name}"]' in curve.data_path:
                    try:
                        owner.fcurves.remove(curve)
                    except (RuntimeError, ReferenceError):
                        pass
                    break


def drop_end_bones():
    """Removes the leaf bones an FBX round trip adds to every chain.

    Blender's FBX exporter appends `Head_end` and friends (`add_leaf_bones`,
    default on), and the importer brings them back as real bones — so a model
    that went through FBX carries a bone the rig never declared and raises
    `BONES_EXTRA` every time. A bone is dropped only when all three hold: its
    name ends in `_end`/`.end`, it has no children, and no vertex is weighted to
    it. A deforming bone that happens to be named `*_end` is kept.
    """
    weighted = _weighted_group_names()
    dropped = []
    for arm in [obj for obj in bpy.data.objects if obj.type == "ARMATURE"]:
        doomed = [
            bone.name
            for bone in arm.data.bones
            if bone.name.lower().endswith(END_BONE_SUFFIXES)
            and len(bone.children) == 0
            and bone.name not in weighted
        ]
        if not doomed:
            continue
        bpy.context.view_layer.objects.active = arm
        for obj in bpy.context.view_layer.objects:
            obj.select_set(obj == arm)
        bpy.ops.object.mode_set(mode="EDIT")
        for name in doomed:
            edit_bone = arm.data.edit_bones.get(name)
            if edit_bone is not None:
                arm.data.edit_bones.remove(edit_bone)
        bpy.ops.object.mode_set(mode="OBJECT")
        _remove_bone_curves(doomed)
        dropped.extend({"armature": arm.name, "bone": name} for name in doomed)
    return dropped


def _root(obj):
    while obj.parent is not None:
        obj = obj.parent
    return obj


def _skinning_armatures(mesh):
    return [
        modifier.object
        for modifier in mesh.modifiers
        if modifier.type == "ARMATURE" and modifier.object is not None
    ]


def drop_detached_meshes():
    """Removes meshes that are not part of the character, whatever the format.

    `drop_non_runtime_objects` can only act on what the file says is hidden,
    and only a `.blend` says so: exported to `.glb`, `.fbx` or `.usdz`, the
    hidden high-poly arrives as an ordinary visible mesh (measured 2026-09-22 —
    the same file gave 44 triangles as a `.blend` and 2252 as its exports). The
    triangle budget has to come out the same whatever the input format, so
    this rule uses what every format keeps: whether a mesh belongs to the
    skeleton.

    A mesh is kept when it is skinned, or when it sits in the same hierarchy
    as a skinned mesh's armature — a hat parented to the head bone, which USD
    turns into a plain child of the rig's root. Everything else is dropped and
    reported. Applies only when the file has a skinned mesh at all: without
    one there is no character to belong to, and `NO_SKIN` says so.
    """
    skinned = [obj for obj in bpy.data.objects if obj.type == "MESH" and _skinning_armatures(obj)]
    if not skinned:
        return []

    character_roots = set()
    for mesh in skinned:
        character_roots.add(_root(mesh).name)
        for armature in _skinning_armatures(mesh):
            character_roots.add(_root(armature).name)

    dropped = []
    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or obj in skinned:
            continue
        if _root(obj).name in character_roots:
            continue
        dropped.append(
            {"name": obj.name, "type": obj.type, "reason": "не привязан к скелету персонажа"}
        )
        bpy.data.objects.remove(obj, do_unlink=True)
    return dropped


def drop_leaf_empties():
    """Removes empties that parent nothing — end markers some exporters write.

    An empty with children is structure (an FBX root, a group) and stays.
    """
    dropped = []
    for obj in list(bpy.data.objects):
        if obj.type == "EMPTY" and len(obj.children) == 0:
            dropped.append({"name": obj.name, "type": obj.type, "reason": "пустышка без потомков"})
            bpy.data.objects.remove(obj, do_unlink=True)
    return dropped


def normalise_action_names():
    """`Rig|Rig|Idle_Breathe` -> `Idle_Breathe` (11 §11.7).

    The FBX importer prefixes every action with the armature's name, once per
    round trip. The clip name reaches the catalog as `clips[].name` and is what
    the phone looks a clip up by, so it is fixed here — in the file — rather
    than on the wire, where it would stop matching the GLB.

    Returns `[{from, to}]` for what was renamed.
    """
    renamed = []
    for action in list(bpy.data.actions):
        if "|" not in action.name:
            continue
        target = action.name.split("|")[-1].strip()
        if not target:
            continue
        original = action.name
        action.name = target
        renamed.append({"from": original, "to": action.name})
    return renamed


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
