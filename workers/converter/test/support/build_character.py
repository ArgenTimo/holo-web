"""One character, handed over in every format an artist might use.

Run by the format matrix (T4):

    blender -b --factory-startup --python build_character.py -- <out_dir>

Writes `<out_dir>/<case>/...` for every case in CASES below, built from a
single scene so every format describes the same character:

  - a rig: Hips, Spine, Head
  - a skinned 1.7 m body (12 triangles) with a 64x64 PNG texture
  - a hat parented to the head bone (62 triangles)
  - two actions: Idle_Breathe, Sit_Down
  - what a working file also carries: a hidden 960-triangle high-poly and
    rig widgets on a collection excluded from the view layer

The texture's original folder is deleted at the end, so no format can resolve
it by the absolute path it was authored at: a texture either travels with the
file or it is lost — which is the distinction the matrix exists to check.

No binary fixture is committed (04 §4.3): this script is the fixture.
"""

import os
import shutil
import sys
import zipfile

import bpy

OUT = sys.argv[sys.argv.index("--") + 1]
TEX_DIR = os.path.join(OUT, "_authoring_textures")


def case_dir(name):
    path = os.path.join(OUT, name)
    os.makedirs(path, exist_ok=True)
    return path


def build_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    arm_data = bpy.data.armatures.new("Rig")
    arm = bpy.data.objects.new("Rig", arm_data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    prev = None
    for name, head, tail in (
        ("Hips", (0, 0, 0), (0, 0, 0.8)),
        ("Spine", (0, 0, 0.8), (0, 0, 1.3)),
        ("Head", (0, 0, 1.3), (0, 0, 1.7)),
    ):
        bone = arm_data.edit_bones.new(name)
        bone.head, bone.tail = head, tail
        if prev:
            bone.parent = prev
            bone.use_connect = True
        prev = bone
    bpy.ops.object.mode_set(mode="OBJECT")

    bpy.ops.mesh.primitive_cube_add(size=1.7, location=(0, 0, 0.85))
    body = bpy.context.active_object
    body.name = "Body"
    body.modifiers.new("Armature", "ARMATURE").object = arm
    body.parent = arm
    for name in ("Hips", "Spine", "Head"):
        body.vertex_groups.new(name=name)
    for vertex in body.data.vertices:
        body.vertex_groups["Hips"].add([vertex.index], 1.0, "REPLACE")

    os.makedirs(TEX_DIR, exist_ok=True)
    tex_path = os.path.join(TEX_DIR, "skin_diffuse.png")
    image = bpy.data.images.new("skin_diffuse", 64, 64)
    image.filepath_raw = tex_path
    image.file_format = "PNG"
    image.save()
    image.filepath = tex_path
    image.source = "FILE"
    image.reload()
    material = bpy.data.materials.new("Skin")
    material.use_nodes = True
    node = material.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = image
    material.node_tree.links.new(
        material.node_tree.nodes["Principled BSDF"].inputs["Base Color"], node.outputs["Color"]
    )
    body.data.materials.append(material)

    bpy.ops.mesh.primitive_cone_add(radius1=0.1, depth=0.3, location=(0, 0.3, 1.5))
    hat = bpy.context.active_object
    hat.name = "Hat"
    hat.parent = arm
    hat.parent_type = "BONE"
    hat.parent_bone = "Head"

    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.9, location=(0, 0, 0.85))
    high = bpy.context.active_object
    high.name = "Body_HighPoly"
    high.hide_set(True)
    widgets = bpy.data.collections.new("WGT-rig")
    bpy.context.scene.collection.children.link(widgets)
    for index in range(3):
        bpy.ops.mesh.primitive_circle_add(radius=0.2, location=(index, 0, 0))
        widget = bpy.context.active_object
        widget.name = f"WGT-rig_bone_{index}"
        for collection in list(widget.users_collection):
            collection.objects.unlink(widget)
        widgets.objects.link(widget)
    bpy.context.view_layer.layer_collection.children["WGT-rig"].exclude = True

    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    for action_name, bone, angle in (("Idle_Breathe", "Spine", -0.2), ("Sit_Down", "Spine", -1.0)):
        action = bpy.data.actions.new(action_name)
        action.use_fake_user = True
        arm.animation_data_create()
        arm.animation_data.action = action
        pose_bone = arm.pose.bones[bone]
        pose_bone.rotation_mode = "XYZ"
        pose_bone.rotation_euler = (0, 0, 0)
        pose_bone.keyframe_insert("rotation_euler", frame=1)
        pose_bone.rotation_euler = (angle, 0, 0)
        pose_bone.keyframe_insert("rotation_euler", frame=49)
    bpy.ops.object.mode_set(mode="OBJECT")
    return image


def zip_dir(source_dir, zip_path):
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as archive:
        for directory, _dirs, files in os.walk(source_dir):
            for name in files:
                full = os.path.join(directory, name)
                archive.write(full, os.path.relpath(full, source_dir))


def main():
    image = build_scene()

    # .glb — the exporter embeds the texture it can read.
    bpy.ops.export_scene.gltf(filepath=os.path.join(case_dir("glb"), "character.glb"))

    # .fbx with the texture embedded — the way to send an FBX on its own.
    bpy.ops.export_scene.fbx(
        filepath=os.path.join(case_dir("fbx"), "character.fbx"),
        path_mode="COPY",
        embed_textures=True,
    )

    # .usdz — textures travel inside the package.
    # export_animation defaults to False; an artist exporting a character
    # with its animation turns it on.
    bpy.ops.wm.usd_export(
        filepath=os.path.join(case_dir("usdz"), "character.usdz"), export_animation=True
    )

    # .zip of an FBX whose texture sits in a sibling folder: the measured
    # failure from T2, where Blender's importer looks only below the FBX.
    staging = case_dir("_stage_zip_fbx")
    os.makedirs(os.path.join(staging, "model"), exist_ok=True)
    os.makedirs(os.path.join(staging, "textures"), exist_ok=True)
    bpy.ops.export_scene.fbx(filepath=os.path.join(staging, "model", "character.fbx"))
    shutil.copy(os.path.join(TEX_DIR, "skin_diffuse.png"), os.path.join(staging, "textures"))
    zip_dir(staging, os.path.join(case_dir("zip_fbx"), "character.zip"))

    # .gltf with its .bin and texture — alone (refused) and zipped (accepted).
    staging = case_dir("_stage_gltf")
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(staging, "character.gltf"), export_format="GLTF_SEPARATE"
    )
    shutil.copy(os.path.join(staging, "character.gltf"), case_dir("gltf"))
    zip_dir(staging, os.path.join(case_dir("zip_gltf"), "character.zip"))

    # .obj — refused: no skeleton.
    bpy.ops.wm.obj_export(filepath=os.path.join(case_dir("obj"), "character.obj"))

    # .zip of a .blend that refers to its texture by relative path.
    staging = case_dir("_stage_zip_blend")
    shutil.copy(os.path.join(TEX_DIR, "skin_diffuse.png"), staging)
    image.filepath = os.path.join(staging, "skin_diffuse.png")
    image.reload()
    bpy.ops.wm.save_as_mainfile(
        filepath=os.path.join(staging, "character.blend"), relative_remap=True, copy=True
    )
    zip_dir(staging, os.path.join(case_dir("zip_blend"), "character.zip"))

    # .blend on its own, texture packed inside.
    image.pack()
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(case_dir("blend"), "character.blend"), copy=True)

    # Nothing may resolve the texture by where it was authored.
    shutil.rmtree(TEX_DIR)
    for name in os.listdir(OUT):
        if name.startswith("_stage"):
            shutil.rmtree(os.path.join(OUT, name))


main()
