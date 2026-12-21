# SpriteSheet（motion/techniques/sprite-sheet。2026-12-18 の Task 9C）の 24 枚の絵を Blender で焼く。
#
# atelier.blend（アトリエの正本）から thanks_tea（無料相談の完了の場所のお茶の道具）を「写して」（append。link ではない）
# 一時のシーンに置き、Z 軸のまわりの回転・持ち上がり・潰れと伸びのキーフレームを 12 個打って、ベジェで補った 24 コマを
# 正射のカメラで 512×512 の透過の PNG に描く。atelier.blend は読むだけで、保存しない。終わったら一時のシーンと写したものを消す。
#
# 使い方（Blender 5.2 の Python。MCP の execute_blender_code か、Blender の Text Editor で）:
#   1. ROOT と TEXTURE を合わせる。TEXTURE は atelier.glb の baked_thanks_tea の色の絵（WebP を PNG にしたもの）。
#      atelier.blend の bake_thanks_tea は「生成」（黒）のままで、焼いた色は glb にだけ入っているため。
#   2. 実行すると OUT に hi_00.png 〜 hi_23.png ができる。
#   3. frontend/verdant-virgo で node scripts/make-sprite-sheet.mjs --frames <OUT> を実行して assets/tea-turn.webp を作る。
#   4. キーフレームを変えたときは、下の print の値で frames.json の frames を書き直す（machine.ts の単体テストが読む）。
import math
import os

import bpy

ROOT = r"C:\Users\kamegin\ComeGin-atelier"
BLEND = os.path.join(ROOT, "atelier.blend")
TEXTURE = os.path.join(ROOT, "t9c", "tea_base.png")
OUT = os.path.join(ROOT, "t9c")

# (コマ, 持ち上がり m, Z の回転 度, 横の倍率, 縦の倍率)。0〜6 が振り向き、7〜23 が跳ね（潰れ → 伸び → 1 回転 → 着地の揺れの減衰）
KEYS = [
    (0, 0, 0, 1, 1), (6, 0, 75, 1, 1),
    (7, 0, 0, 1, 1), (8, 0, 0, 1.08, 0.86), (9, 0, 0, 1.12, 0.80),
    (11, 0.10, 60, 0.92, 1.16), (13, 0.16, 180, 1, 1), (15, 0.08, 300, 0.94, 1.10),
    (16, 0, 345, 1.12, 0.82), (18, 0, 360, 0.97, 1.05), (20, 0, 360, 1.02, 0.98), (23, 0, 360, 1, 1),
]


def fcurves_of(action):
    try:
        return list(action.fcurves)
    except AttributeError:  # Blender 5 の層つきの action
        return [fc for layer in action.layers for strip in layer.strips for bag in strip.channelbags for fc in bag.fcurves]


with bpy.data.libraries.load(BLEND, link=False) as (_src, dst):
    dst.objects = ["thanks_tea"]
tea = dst.objects[0]
scene = bpy.data.scenes.new("t9c_sprite")
image = bpy.data.images.load(TEXTURE)
tea.data.materials[0].node_tree.nodes["TEX"].image = image

pivot = bpy.data.objects.new("t9c_pivot", None)
scene.collection.objects.link(pivot)
scene.collection.objects.link(tea)
tea.parent = pivot
tea.matrix_parent_inverse.identity()
tea.location = (0.0, 0.0546, 0.0002)  # 道具の底の中心を pivot の原点に

camera_data = bpy.data.cameras.new("t9c_cam")
camera_data.type = "ORTHO"
camera_data.ortho_scale = 0.70
camera = bpy.data.objects.new("t9c_cam", camera_data)
scene.collection.objects.link(camera)
elevation = math.radians(26)
camera.location = (0, -3.0 * math.cos(elevation), 0.16 + 3.0 * math.sin(elevation))
camera.rotation_euler = (math.radians(90) - elevation, 0, 0)
scene.camera = camera

sun_data = bpy.data.lights.new("t9c_sun", "SUN")
sun_data.energy = 2.2
sun_data.angle = math.radians(12)
sun = bpy.data.objects.new("t9c_sun", sun_data)
sun.rotation_euler = (math.radians(20), math.radians(-10), 0)
scene.collection.objects.link(sun)

world = bpy.data.worlds.new("t9c_world")
world.use_nodes = True
for node in world.node_tree.nodes:
    if node.type == "BACKGROUND":
        node.inputs[0].default_value = (0.85, 0.88, 0.95, 1)
        node.inputs[1].default_value = 1.7
scene.world = world

render = scene.render
render.engine = "BLENDER_EEVEE"
render.resolution_x = render.resolution_y = 512
render.resolution_percentage = 100
render.film_transparent = True
render.image_settings.file_format = "PNG"
render.image_settings.color_mode = "RGBA"
scene.view_settings.view_transform = "Standard"

# キーフレームを打ち、ベジェ（auto clamped）で補った値をコマごとに読む（焼く）
for frame, lift, rotate, scale_xy, scale_z in KEYS:
    pivot.location = (0, 0, lift)
    pivot.rotation_euler = (0, 0, math.radians(rotate))
    pivot.scale = (scale_xy, scale_xy, scale_z)
    for path in ("location", "rotation_euler", "scale"):
        pivot.keyframe_insert(path, frame=frame)
action = pivot.animation_data.action
curves = {(fc.data_path, fc.array_index): fc for fc in fcurves_of(action)}
for fc in curves.values():
    for point in fc.keyframe_points:
        point.interpolation = "BEZIER"
        point.handle_left_type = point.handle_right_type = "AUTO_CLAMPED"
    fc.update()
baked = [
    (f, curves[("location", 2)].evaluate(f), curves[("rotation_euler", 2)].evaluate(f),
     curves[("scale", 0)].evaluate(f), curves[("scale", 2)].evaluate(f))
    for f in range(24)
]
pivot.animation_data_clear()
bpy.data.actions.remove(action)

# 一時のシーンはウィンドウのシーンではないので、frame_set ではなく焼いた値を直接置いて描く
os.makedirs(OUT, exist_ok=True)
for frame, lift, rotate, scale_xy, scale_z in baked:
    pivot.location = (0, 0, lift)
    pivot.rotation_euler = (0, 0, rotate)
    pivot.scale = (scale_xy, scale_xy, scale_z)
    scene.render.filepath = os.path.join(OUT, "hi_%02d.png" % frame)
    bpy.ops.render.render(write_still=True, scene=scene.name)
    print([frame, round(lift, 4), round(math.degrees(rotate), 2), round(scale_xy, 4), round(scale_z, 4)])

# 後片付け（atelier.blend は保存していない。写したものと一時のシーンを消す）
for obj in (tea, tea.parent and pivot, camera, sun):
    if obj and obj.name in bpy.data.objects:
        bpy.data.objects.remove(obj)
contact = bpy.data.objects.get("prop_contact")  # thanks_tea の親（append で一緒に来る）
if contact:
    bpy.data.objects.remove(contact)
bpy.data.scenes.remove(scene)
for collection, name in ((bpy.data.cameras, "t9c_cam"), (bpy.data.lights, "t9c_sun"), (bpy.data.worlds, "t9c_world")):
    if collection.get(name):
        collection.remove(collection[name])
bpy.data.images.remove(image)
