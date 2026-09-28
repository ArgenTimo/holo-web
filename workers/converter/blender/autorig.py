"""A basic rig for a model that came without one (decision 0025).

The owner's scans and store models — the Hi3D girl, the Drow Archer — arrive
as static meshes. This fits the Mixamo skeleton (standard-skeletons.ts: all
62 bones, so the model lands on the "Mixamo" rig and every Mixamo animation
plays on it) to the mesh's silhouette and weights the mesh to it.

It is a heuristic for a standing humanoid in a T- or A-pose, facing -Y (what
glTF's +Z-forward becomes in Blender): proportions from the mesh's height,
the hands found as the farthest points of the upper body on each side, the
legs where the feet are. Weights by Blender's bone heat; a mesh the heat
solver cannot weight — a scan with holes — gets each vertex bound to its
nearest bone instead. The operator is told it is automatic.
"""

import bpy
from mathutils import Vector

P = "mixamorig:"


def _mesh_points():
    depsgraph = bpy.context.evaluated_depsgraph_get()
    points = []
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        mesh = obj.evaluated_get(depsgraph).to_mesh()
        matrix = obj.matrix_world
        step = max(1, len(mesh.vertices) // 60000)
        for index in range(0, len(mesh.vertices), step):
            points.append(matrix @ mesh.vertices[index].co)
        obj.evaluated_get(depsgraph).to_mesh_clear()
    return points


def _landmarks(points):
    zs = [p.z for p in points]
    low, high = min(zs), max(zs)
    height = high - low
    xs = [p.x for p in points]
    ys = [p.y for p in points]
    cx = (min(xs) + max(xs)) / 2
    cy = sum(ys) / len(ys)

    def z(fraction):
        return low + fraction * height

    upper = [p for p in points if p.z > z(0.45)]
    # The model's left is +X when it faces -Y.
    left_hand = max(upper, key=lambda p: p.x)
    right_hand = min(upper, key=lambda p: p.x)

    feet = [p for p in points if p.z < z(0.06)]
    left_feet = [p for p in feet if p.x > cx] or feet
    right_feet = [p for p in feet if p.x <= cx] or feet
    left_leg_x = sum(p.x for p in left_feet) / len(left_feet)
    right_leg_x = sum(p.x for p in right_feet) / len(right_feet)
    # Arms hanging straight down (A-pose past its limit) look like feet; keep
    # the legs under the hips.
    left_leg_x = min(max(left_leg_x, cx + 0.03 * height), cx + 0.12 * height)
    right_leg_x = max(min(right_leg_x, cx - 0.03 * height), cx - 0.12 * height)

    return {
        "low": low, "height": height, "cx": cx, "cy": cy, "z": z,
        "left_hand": left_hand, "right_hand": right_hand,
        "left_leg_x": left_leg_x, "right_leg_x": right_leg_x,
    }


def _bones(m):
    """(name, head, tail, parent) for the whole Mixamo skeleton."""
    h, cx, cy, z = m["height"], m["cx"], m["cy"], m["z"]
    v = lambda x, y, zz: Vector((x, y, zz))  # noqa: E731
    out = []

    def add(name, head, tail, parent):
        out.append((P + name, head, tail, parent and P + parent))

    add("Hips", v(cx, cy, z(0.53)), v(cx, cy, z(0.60)), None)
    add("Spine", v(cx, cy, z(0.60)), v(cx, cy, z(0.67)), "Hips")
    add("Spine1", v(cx, cy, z(0.67)), v(cx, cy, z(0.74)), "Spine")
    add("Spine2", v(cx, cy, z(0.74)), v(cx, cy, z(0.82)), "Spine1")
    add("Neck", v(cx, cy, z(0.82)), v(cx, cy, z(0.87)), "Spine2")
    add("Head", v(cx, cy, z(0.87)), v(cx, cy, z(1.0)), "Neck")

    for side, sign in (("Left", 1), ("Right", -1)):
        hand_tip = m["left_hand"] if sign > 0 else m["right_hand"]
        clavicle = v(cx + sign * 0.02 * h, cy, z(0.80))
        shoulder = v(cx + sign * 0.10 * h, cy, z(0.80))
        reach = hand_tip - shoulder
        if reach.length < 0.2 * h:  # arms not found: a standard T
            reach = Vector((sign * 0.42 * h, 0, 0))
            hand_tip = shoulder + reach
        direction = reach.normalized()
        wrist = hand_tip - direction * 0.10 * h
        elbow = shoulder + (wrist - shoulder) * 0.5 + Vector((0, 0.01 * h, 0))
        add(f"{side}Shoulder", clavicle, shoulder, "Spine2")
        add(f"{side}Arm", shoulder, elbow, f"{side}Shoulder")
        add(f"{side}ForeArm", elbow, wrist, f"{side}Arm")
        add(f"{side}Hand", wrist, wrist + direction * 0.045 * h, f"{side}ForeArm")

        # Fingers along the hand, spread across it; the thumb forward.
        across = direction.cross(Vector((0, 0, 1)))
        if across.length < 1e-6:
            across = Vector((0, 1, 0))
        across.normalize()
        base = wrist + direction * 0.045 * h
        for index, finger in enumerate(("Index", "Middle", "Ring", "Pinky")):
            offset = across * ((index - 1.5) * 0.012 * h * sign)
            start = base + offset
            parent = f"{side}Hand"
            for joint in range(1, 5):
                end = start + direction * 0.018 * h
                add(f"{side}Hand{finger}{joint}", start, end, parent)
                parent = f"{side}Hand{finger}{joint}"
                start = end
        start = wrist + direction * 0.015 * h + Vector((0, -0.02 * h, 0))
        parent = f"{side}Hand"
        for joint in range(1, 5):
            end = start + (direction + Vector((0, -0.6, 0))).normalized() * 0.016 * h
            add(f"{side}HandThumb{joint}", start, end, parent)
            parent = f"{side}HandThumb{joint}"
            start = end

        leg_x = m["left_leg_x"] if sign > 0 else m["right_leg_x"]
        add(f"{side}UpLeg", v(leg_x, cy, z(0.50)), v(leg_x, cy + 0.005 * h, z(0.28)), "Hips")
        add(f"{side}Leg", v(leg_x, cy + 0.005 * h, z(0.28)), v(leg_x, cy, z(0.05)), f"{side}UpLeg")
        add(f"{side}Foot", v(leg_x, cy, z(0.05)), v(leg_x, cy - 0.07 * h, z(0.015)), f"{side}Leg")
        add(f"{side}ToeBase", v(leg_x, cy - 0.07 * h, z(0.015)), v(leg_x, cy - 0.11 * h, z(0.015)), f"{side}Foot")
    return out


def _fill_weights(obj, armature, only_unweighted):
    """Weights from the two nearest bones, by inverse distance.

    For every vertex when bone heat failed on the whole mesh (a scan with
    holes), and for the vertices it left unweighted otherwise — which glTF
    would bind to an added `neutral_bone` that no animation moves (the Drow
    Archer, 2026-09-28).
    """
    from mathutils.geometry import intersect_point_line

    segments = [
        (bone.name, armature.matrix_world @ bone.head_local, armature.matrix_world @ bone.tail_local)
        for bone in armature.data.bones
        # Fingers are too small for a guess to land on them usefully.
        if "Hand" not in bone.name or bone.name.endswith("Hand")
    ]
    groups = {name: obj.vertex_groups.get(name) or obj.vertex_groups.new(name=name) for name, _, _ in segments}
    # Only a group named after a bone is a weight: a mesh brings its own groups
    # (particle density, masks), and the Drow Archer's body did.
    bone_groups = {
        group.index for group in obj.vertex_groups if group.name in armature.data.bones
    }
    for vertex in obj.data.vertices:
        if only_unweighted and any(g.weight > 0 and g.group in bone_groups for g in vertex.groups):
            continue
        world = obj.matrix_world @ vertex.co
        distances = []
        for name, head, tail in segments:
            _point, factor = intersect_point_line(world, head, tail)
            factor = min(1.0, max(0.0, factor))
            distances.append(((world - (head + (tail - head) * factor)).length, name))
        distances.sort()
        (d1, b1), (d2, b2) = distances[0], distances[1]
        w1, w2 = 1.0 / max(d1, 1e-5), 1.0 / max(d2, 1e-5)
        # The second bone only near a joint, where the two are about as close.
        if d2 > d1 * 2.0:
            w2 = 0.0
        total = w1 + w2
        groups[b1].add([vertex.index], w1 / total, "REPLACE")
        if w2 > 0:
            groups[b2].add([vertex.index], w2 / total, "REPLACE")


def _has_weights(obj, armature):
    bone_groups = {group.index for group in obj.vertex_groups if group.name in armature.data.bones}
    for vertex in obj.data.vertices:
        if any(g.weight > 0 and g.group in bone_groups for g in vertex.groups):
            return True
    return False


def add_basic_rig():
    """Builds the rig and skins every mesh to it. Returns what it did."""
    points = _mesh_points()
    if not points:
        return {"ok": False, "reason": "нет геометрии"}
    marks = _landmarks(points)

    data = bpy.data.armatures.new("Armature")
    armature = bpy.data.objects.new("Armature", data)
    bpy.context.scene.collection.objects.link(armature)
    bpy.context.view_layer.objects.active = armature
    for obj in bpy.context.view_layer.objects:
        obj.select_set(obj == armature)
    bpy.ops.object.mode_set(mode="EDIT")
    made = {}
    for name, head, tail, parent in _bones(marks):
        bone = data.edit_bones.new(name)
        bone.head, bone.tail = head, tail
        if parent:
            bone.parent = made[parent]
        made[name] = bone
    bpy.ops.object.mode_set(mode="OBJECT")

    meshes = [obj for obj in bpy.data.objects if obj.type == "MESH"]
    heat, nearest = [], []
    for obj in meshes:
        for other in bpy.context.view_layer.objects:
            other.select_set(other in (obj, armature))
        bpy.context.view_layer.objects.active = armature
        try:
            bpy.ops.object.parent_set(type="ARMATURE_AUTO")
        except RuntimeError:
            pass
        if obj.parent != armature:
            obj.parent = armature
            obj.matrix_parent_inverse = armature.matrix_world.inverted()
        if not any(m.type == "ARMATURE" for m in obj.modifiers):
            modifier = obj.modifiers.new("Armature", "ARMATURE")
            modifier.object = armature
        if _has_weights(obj, armature):
            heat.append(obj.name)
            _fill_weights(obj, armature, only_unweighted=True)
        else:
            _fill_weights(obj, armature, only_unweighted=False)
            nearest.append(obj.name)

    return {
        "ok": True,
        "bones": len(data.bones),
        "height_m": marks["height"],
        "heat_weighted": heat,
        "nearest_weighted": nearest,
    }
