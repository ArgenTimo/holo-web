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

    # An armature is what an artist hides first — it clutters the viewport —
    # and it is the one object the model cannot lose: the Neeloo robot came
    # out static because its hidden armature was dropped (2026-09-28). And a
    # hidden object that a visible one hangs from stays, or the visible one
    # would fall off its parent.
    def keep_anyway(obj):
        if obj.type == "ARMATURE":
            return True
        return any(_is_shown(child) for child in obj.children_recursive)

    for obj in list(bpy.data.objects):
        reason = None
        if keep_anyway(obj):
            continue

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


def _is_shown(obj):
    try:
        return obj.visible_get() and not obj.hide_render
    except RuntimeError:
        return False


def _find_by_basename(root, basename):
    """Every file under `root` whose name is `basename`, ignoring case."""
    wanted = basename.lower()
    found = []
    for directory, _dirs, files in os.walk(root):
        for name in files:
            if name.lower() == wanted:
                found.append(os.path.join(directory, name))
    return sorted(found)


_IMAGE_EXTENSIONS = (".png", ".jpg", ".jpeg", ".tga", ".bmp", ".tif", ".tiff", ".webp")


def _image_key(name):
    """`T_Eye_Normal_png.png`, `T_Eye_Normal.png.001` -> `t_eye_normal`.

    Exporters leave the old extension in the name (`_png`), and Blender adds
    `.001` to a duplicate — both seen in the Universal Base Characters pack,
    whose glTF points at `T_Eye_Normal_png.png` beside a `T_Eye_Normal.png`.
    """
    stem = name.lower()
    stem = _re.sub(r"\.\d{3}$", "", stem)
    for extension in _IMAGE_EXTENSIONS:
        if stem.endswith(extension):
            stem = stem[: -len(extension)]
            break
    stem = _re.sub(r"[._-](png|jpe?g|tga|bmp|tiff?|webp)$", "", stem)
    return stem


def _closest(candidates, near):
    """The candidate nearest `near`: the longest shared folder prefix, then the shortest path."""
    if not near:
        return candidates[0] if len(candidates) == 1 else None
    def score(path):
        common = os.path.commonpath([os.path.dirname(path), near])
        return (-len(common), len(path), path)
    return sorted(candidates, key=score)[0]


def _find_images(root, name):
    """Image files under `root` whose name, or key (`_image_key`), matches."""
    wanted_name = name.lower()
    wanted_key = _image_key(name)
    exact, similar = [], []
    for directory, _dirs, files in os.walk(root):
        for file in files:
            lower = file.lower()
            if not lower.endswith(_IMAGE_EXTENSIONS):
                continue
            if lower == wanted_name:
                exact.append(os.path.join(directory, file))
            elif _image_key(file) == wanted_key:
                similar.append(os.path.join(directory, file))
    return sorted(exact) or sorted(similar)


def relink_images(search_root, near=None):
    """Points unresolved images at a file of the same name under `search_root`.

    An FBX stores the path the texture had on the artist's machine. Blender's
    importer then looks for it only *below the FBX's own folder*, so a `.zip`
    laid out as `model/hero.fbx` + `textures/skin.png` arrives white although
    the texture was sent (measured, 2026-09-22). Searching the whole unpacked
    archive by file name finds it. A pack that ships a texture in several
    folders (one per engine) gets the copy nearest `near`, the model's own
    folder; a name that differs only by a leftover `_png` or `.001` still
    matches (`_image_key`).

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
        candidates = _find_images(search_root, basename) or _find_images(search_root, image.name)
        chosen = _closest(candidates, near) if candidates else None
        if not chosen:
            continue
        image.filepath = chosen
        image.reload()
        relinked.append({"image": image.name, "path": os.path.relpath(chosen, search_root)})
    return relinked


_COLOR_WORDS = ("diff", "diffuse", "albedo", "basecolor", "base_color", "color", "col")
_NORMAL_WORDS = ("norm", "normal", "nrm", "nor")


def autolink_textures(search_root, near=None):
    """Gives a material with no texture the files named after it.

    An OBJ from 3ds Max may ship its textures beside it without one line in
    the `.mtl` naming them — the sci-fi girl pack: materials `body`, `cloth`,
    files `body_diff_01.jpg`, `cloth_norm_01.jpg`. A file whose name starts
    with the material's and says `diff`/`albedo`/`color` becomes its base
    colour; one that says `norm` its normal map.
    """
    linked = []
    if not search_root or not os.path.isdir(search_root):
        return linked
    files = [
        os.path.join(directory, file)
        for directory, _dirs, names in os.walk(search_root)
        for file in names
        if file.lower().endswith(_IMAGE_EXTENSIONS)
    ]
    if not files:
        return linked

    for material in bpy.data.materials:
        if not material.use_nodes or material.node_tree is None:
            continue
        nodes = material.node_tree.nodes
        if any(node.type == "TEX_IMAGE" for node in nodes):
            continue
        bsdf = next((node for node in nodes if node.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            continue
        prefix = _re.sub(r"[^a-z0-9]", "", material.name.lower().split(".")[0])
        if not prefix:
            continue

        def pick(words):
            matches = []
            for path in files:
                stem = os.path.splitext(os.path.basename(path))[0].lower()
                if not _re.sub(r"[^a-z0-9]", "", stem).startswith(prefix):
                    continue
                tokens = set(_re.split(r"[^a-z]+", stem))
                if tokens & set(words):
                    matches.append(path)
            return _closest(sorted(matches), near) if matches else None

        color = pick(_COLOR_WORDS)
        if color:
            node = nodes.new("ShaderNodeTexImage")
            node.image = bpy.data.images.load(color, check_existing=True)
            material.node_tree.links.new(bsdf.inputs["Base Color"], node.outputs["Color"])
            linked.append({"material": material.name, "base_color": os.path.relpath(color, search_root)})
        normal = pick(_NORMAL_WORDS)
        if normal:
            image = bpy.data.images.load(normal, check_existing=True)
            image.colorspace_settings.name = "Non-Color"
            node = nodes.new("ShaderNodeTexImage")
            node.image = image
            normal_map = nodes.new("ShaderNodeNormalMap")
            material.node_tree.links.new(normal_map.inputs["Color"], node.outputs["Color"])
            material.node_tree.links.new(bsdf.inputs["Normal"], normal_map.outputs["Normal"])
            linked.append({"material": material.name, "normal": os.path.relpath(normal, search_root)})
    return linked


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
    used = images_in_use()
    for image in bpy.data.images:
        if image.source != "FILE" or image.packed_file is not None:
            continue
        # A world HDR, a leftover duplicate: nothing the model draws with.
        if image.name not in used:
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


# --- 2026-09-28: what the owner's asset packs needed ------------------------

import re as _re
from mathutils import Vector as _Vector

_MIXAMO_NUMBERED = _re.compile(r"^mixamorig\d+:")


def normalise_bone_prefixes():
    """`mixamorig1:Hips` -> `mixamorig:Hips`.

    Mixamo numbers the prefix when a scene held several characters (Ch26 in
    the owner's pack). The skeleton is the same one; with the number it
    matches no Mixamo animation (04 §4.6). Renaming a bone renames the vertex
    groups and the animation channels that use it — Blender does both.
    """
    renamed = []
    for arm in armatures():
        for bone in arm.data.bones:
            if _MIXAMO_NUMBERED.match(bone.name):
                new = _MIXAMO_NUMBERED.sub("mixamorig:", bone.name)
                renamed.append({"from": bone.name, "to": new})
                bone.name = new
    return renamed


def drop_trivial_actions(min_seconds=0.1):
    """Removes clips too short to be motion: Mixamo's one-frame `mixamo.com`.

    A character downloaded from Mixamo carries a single-frame T-pose "clip".
    Extracted as an animation (11 §11.7) it is an animation that does nothing.
    Only for models: an animation upload may be a deliberate one-frame pose.
    """
    fps = bpy.context.scene.render.fps or 24
    dropped = []
    for action in list(bpy.data.actions):
        start, end = action.frame_range
        if (end - start) / fps < min_seconds:
            dropped.append(action.name)
            for arm in armatures():
                if arm.animation_data and arm.animation_data.action == action:
                    arm.animation_data.action = None
                if arm.animation_data:
                    for track in list(arm.animation_data.nla_tracks):
                        if any(strip.action == action for strip in track.strips):
                            arm.animation_data.nla_tracks.remove(track)
            bpy.data.actions.remove(action)
    return dropped


# Names exporters give a clip, not people: Mixamo's `mixamo.com`, FBX's
# `Layer0` (what `Lisa|mixamo.com|Layer0` becomes), `Take 001`.
_GENERIC_ACTION = _re.compile(r"^(mixamo\.com.*|layer0|take \d+|default take|animation|action)$", _re.IGNORECASE)


def name_generic_actions(display_name):
    """A clip called only `mixamo.com` takes the record's name.

    Every Mixamo download names its clip `mixamo.com` (CONTENT-GUIDE): in the
    catalog that is a name that says nothing, and a command that collides.
    """
    if not display_name:
        return []
    clean = _re.sub(r"[^A-Za-z0-9_.-]+", "_", display_name).strip("_") or "clip"
    generic = [a for a in bpy.data.actions if _GENERIC_ACTION.match(a.name)]
    renamed = []
    for index, action in enumerate(generic):
        new = clean if index == 0 else f"{clean}_{index + 1}"
        renamed.append({"from": action.name, "to": new})
        action.name = new
    return renamed


def _bare(name):
    return name.split(":")[-1].split("|")[-1].lower()


def is_humanoid():
    """A skeleton with a hips or pelvis bone and a head bone."""
    names = {_bare(b.name) for arm in armatures() for b in arm.data.bones}
    rigify = any(n.startswith("def-spine") for n in names)
    return ("hips" in names or "pelvis" in names or rigify) and "head" in names


def rest_height():
    """Height of every mesh in the rest pose, in metres, or `None`."""
    saved = []
    for arm in armatures():
        saved.append((arm, arm.data.pose_position))
        arm.data.pose_position = "REST"
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    low, high = None, None
    for obj in meshes():
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        for vertex in mesh.vertices:
            z = (obj.matrix_world @ vertex.co).z
            low = z if low is None or z < low else low
            high = z if high is None or z > high else high
        evaluated.to_mesh_clear()
    for arm, position in saved:
        arm.data.pose_position = position
    bpy.context.view_layer.update()
    return None if low is None else high - low


HUMAN_RANGE_M = (1.2, 2.3)
HUMAN_DEFAULT_M = 1.75
PLAUSIBLE_RANGE_M = (0.3, 3.0)


def scale_factor(height, humanoid, target_height_m, keep_file_scale):
    """How much to scale the scene, and why (04 §4.4 HEIGHT_IMPLAUSIBLE).

    - an explicit target height wins;
    - "keep the file's scale" keeps it;
    - a humanoid outside 1.2–2.3 m is made 1.75 m: Medea arrived 0.165 m tall
      and the Pirate 0.647 m (the owner's Mixamo downloads);
    - anything else outside 0.3–3 m is off by a power of ten — centimetres or
      decimetres read as metres: the sci-fi girl OBJ arrived 19.2 m tall —
      and is put back in the range, by that power only.
    """
    if not height or height <= 0:
        return 1.0, "нет геометрии"
    if target_height_m:
        return target_height_m / height, f"рост задан вручную: {target_height_m:.2f} м"
    if keep_file_scale:
        return 1.0, "масштаб файла сохранён по выбору"
    if humanoid and not (HUMAN_RANGE_M[0] <= height <= HUMAN_RANGE_M[1]):
        return HUMAN_DEFAULT_M / height, f"персонаж {height:.2f} м приведён к {HUMAN_DEFAULT_M} м"
    if not humanoid and not (PLAUSIBLE_RANGE_M[0] <= height <= PLAUSIBLE_RANGE_M[1]):
        best = None
        for power in range(-4, 5):
            factor = 10.0 ** power
            scaled = height * factor
            if PLAUSIBLE_RANGE_M[0] <= scaled <= PLAUSIBLE_RANGE_M[1]:
                if best is None or abs(power) < abs(best):
                    best = power
        if best is not None and best != 0:
            return 10.0 ** best, f"{height:.2f} м похоже на ошибку единиц — ×{10.0 ** best:g}"
    return 1.0, None


def scale_scene(factor):
    """Scales every top-level object about the origin.

    Object scale, not applied transforms: an armature's animation moves its
    bones in the armature's own space, so a clip made for the unscaled
    skeleton still fits the scaled one (04 §4.6).
    """
    if abs(factor - 1.0) < 1e-6:
        return
    for obj in bpy.data.objects:
        if obj.parent is None:
            obj.location = obj.location * factor
            obj.scale = obj.scale * factor
    bpy.context.view_layer.update()


# VALIDATION_THRESHOLDS.triangleCount: a decimated mesh must not be the one
# TRI_HIGH then warns about.
STATIC_TRIANGLE_BUDGET = 100_000


def triangle_count():
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total = 0
    for obj in meshes():
        mesh = obj.evaluated_get(depsgraph).to_mesh()
        mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles)
        obj.evaluated_get(depsgraph).to_mesh_clear()
    return total


def decimate_static(budget=STATIC_TRIANGLE_BUDGET):
    """Reduces unskinned meshes to `budget` triangles in all.

    A scanned or generated model arrives with two million triangles (the
    "Hi3D" girl) — a phone renders a tenth of that. A skinned character is left
    alone: collapsing it would tear its weights; TRI_HIGH says so instead.
    """
    static = [obj for obj in meshes() if not any(m.type == "ARMATURE" for m in obj.modifiers)]
    if not static:
        return None
    before = triangle_count()
    if before <= budget:
        return None
    ratio = max(0.01, budget / before)
    for obj in static:
        modifier = obj.modifiers.new("holo_decimate", "DECIMATE")
        modifier.decimate_type = "COLLAPSE"
        modifier.ratio = ratio
        bpy.context.view_layer.objects.active = obj
        for other in bpy.context.view_layer.objects:
            other.select_set(other == obj)
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    return {"before": before, "after": triangle_count()}


# A phone renders 2K textures; 4K ones made Ch26 (eight of them) a 60 MB GLB.
TEXTURE_MAX_PX = 2048


def downscale_textures(limit=TEXTURE_MAX_PX):
    """Images above `limit` px on a side are scaled down to fit."""
    changed = []
    for image in bpy.data.images:
        if image.type != "IMAGE":
            continue
        width, height = image.size  # reads the header; loads nothing else
        if width == 0 or height == 0:
            continue
        if max(width, height) <= limit:
            continue
        factor = limit / max(width, height)
        image.scale(int(width * factor), int(height * factor))
        changed.append({"name": image.name, "from": [width, height], "to": list(image.size)})
    return changed


def images_in_use():
    """Names of images some mesh's material actually samples."""
    names = set()
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        for slot in obj.material_slots:
            material = slot.material
            if material and material.use_nodes and material.node_tree:
                for node in material.node_tree.nodes:
                    if node.type == "TEX_IMAGE" and node.image:
                        names.add(node.image.name)
    return names


def _downstream_inputs(node, seen=None):
    """Names of the BSDF inputs a node's outputs end up in."""
    seen = seen if seen is not None else set()
    if node.name in seen:
        return set()
    seen.add(node.name)
    found = set()
    for output in node.outputs:
        for link in output.links:
            target = link.to_node
            if target.type == "BSDF_PRINCIPLED":
                found.add(link.to_socket.name)
            elif target.type == "VALTORGB":
                # Through a colour ramp a texture is a mask: the ramp makes the
                # colour (the Drow Archer's boots: AO -> ramp -> Base Color).
                found.add("mask")
            else:
                found |= _downstream_inputs(target, seen)
    return found


def _resolvable(image):
    if image.packed_file is not None or image.source != "FILE":
        return True
    path = bpy.path.abspath(image.filepath) if image.filepath else ""
    return bool(path) and os.path.exists(path)


def drop_missing_aux_textures():
    """Removes texture nodes whose file is missing, unless they give colour.

    The Drow Archer's boots AO, boots normal and jacket bump were never
    shipped (2026-09-28). A missing normal or AO map makes the model a little
    flatter, not wrong: the node goes, the model is converted, and the
    operator gets a warning naming the files. A missing *base colour* keeps
    its node — that one is TEXTURES_MISSING, an error: the model would be
    white.
    """
    dropped = []
    for material in bpy.data.materials:
        if not material.use_nodes or material.node_tree is None:
            continue
        tree = material.node_tree
        # Another texture that is there and gives colour: then a missing one
        # mixed into it — the AO the Drow Archer's boots multiply in — is
        # shading, not the colour itself.
        colour_present = any(
            node.type == "TEX_IMAGE"
            and node.image is not None
            and _resolvable(node.image)
            and "Base Color" in _downstream_inputs(node)
            for node in tree.nodes
        )
        for node in list(tree.nodes):
            if node.type != "TEX_IMAGE" or node.image is None or _resolvable(node.image):
                continue
            inputs = _downstream_inputs(node)
            if "Base Color" in inputs and not colour_present:
                continue
            dropped.append(
                {
                    "material": material.name,
                    "image": bpy.path.basename(node.image.filepath or node.image.name),
                    "input": ", ".join(sorted(inputs)) or "ни к чему не подключена",
                }
            )
            tree.nodes.remove(node)
    return dropped


def _has_real_alpha(image):
    """Whether any pixel of `image` is see-through. Four channels is not
    enough: most PNGs carry an alpha channel that is 1 everywhere."""
    if image is None or image.channels != 4 or image.alpha_mode == "NONE":
        return False
    try:
        import numpy

        pixels = numpy.empty(len(image.pixels), dtype=numpy.float32)
        image.pixels.foreach_get(pixels)
        return bool(pixels.size) and float(pixels[3::4].min()) < 0.98
    except Exception:  # noqa: BLE001 — an image that cannot be read has no usable alpha
        return False


def fix_texture_alpha():
    """Opacity wired from a texture's colour is not opacity.

    FBX exports from DAZ and Mixamo carry a transparency map that Blender's
    importer connects from the diffuse texture's *Color* to Alpha: the
    model's opacity becomes its brightness, and the whole character is
    see-through (Lisa, 2026-09-28). An Alpha fed by an image's Color output
    is re-wired to that image's Alpha output when the image has an alpha
    channel — eyelashes, hair cards — and cut, making the material opaque,
    when it has none.
    """
    fixed = []
    for material in bpy.data.materials:
        if not material.use_nodes or material.node_tree is None:
            continue
        tree = material.node_tree
        bsdf = next((node for node in tree.nodes if node.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            continue
        alpha = bsdf.inputs["Alpha"]
        for link in list(alpha.links):
            source = link.from_node
            if source.type != "TEX_IMAGE" or link.from_socket.name != "Color":
                continue
            image = source.image
            has_alpha = _has_real_alpha(image)
            tree.links.remove(link)
            if has_alpha:
                tree.links.new(alpha, source.outputs["Alpha"])
                fixed.append({"material": material.name, "fix": "альфа из альфа-канала текстуры"})
            else:
                alpha.default_value = 1.0
                fixed.append({"material": material.name, "fix": "непрозрачный: у текстуры нет альфа-канала"})
        if not alpha.links and alpha.default_value >= 0.999:
            if hasattr(material, "surface_render_method"):
                material.surface_render_method = "DITHERED"
            if hasattr(material, "blend_method"):
                material.blend_method = "OPAQUE"
    return fixed


def bone_parents_to_skin():
    """A mesh hung on a bone becomes a mesh skinned to it, fully.

    Mechanical rigs — the Neeloo robot — parent each rigid part to a bone
    instead of weighting it. glTF has no bone parenting for meshes that the
    viewer and the phone treat as a skin, so the part is given a vertex
    group of that bone at weight 1 and an armature modifier: it moves
    exactly as before, and the file is a skinned character.
    """
    converted = []
    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or obj.parent is None or obj.parent.type != "ARMATURE":
            continue
        if obj.parent_type != "BONE" or not obj.parent_bone:
            continue
        if any(m.type == "ARMATURE" for m in obj.modifiers):
            continue
        armature, bone = obj.parent, obj.parent_bone
        world = obj.matrix_world.copy()
        obj.parent_type = "OBJECT"
        obj.parent_bone = ""
        obj.matrix_world = world
        group = obj.vertex_groups.get(bone) or obj.vertex_groups.new(name=bone)
        group.add([v.index for v in obj.data.vertices], 1.0, "REPLACE")
        modifier = obj.modifiers.new("Armature", "ARMATURE")
        modifier.object = armature
        converted.append({"mesh": obj.name, "bone": bone})
    return converted


def ground_to_floor():
    """Stands the model on the floor: its lowest rest-pose point at z = 0.

    A scan arrives centred on its middle and half of it below the viewer's
    floor (the Hi3D girl, 2026-09-28). Moved by object location, which an
    armature's animation does not touch.
    """
    saved = []
    for arm in armatures():
        saved.append((arm, arm.data.pose_position))
        arm.data.pose_position = "REST"
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    low = None
    for obj in meshes():
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        for vertex in mesh.vertices:
            z = (obj.matrix_world @ vertex.co).z
            low = z if low is None or z < low else low
        evaluated.to_mesh_clear()
    for arm, position in saved:
        arm.data.pose_position = position
    if low is None or abs(low) < 0.01:
        return 0.0
    for obj in bpy.data.objects:
        if obj.parent is None:
            obj.location.z -= low
    bpy.context.view_layer.update()
    return -low
