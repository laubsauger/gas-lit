"""
GAS-LIT Blender 5.1.2 Procedural High-Fidelity 3D Asset Generator.
Generates beveled, subdivided, multi-material PBR .glb assets into public/models/
matching the stylized industrial dark-comedy diorama art direction.

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/generate_blender_assets.py
"""

import math
import os
import bpy
from mathutils import Euler, Vector

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "public", "models"))
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, rgba, metallic=0.0, roughness=0.5, emission=None, emission_strength=0.0, coat=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if coat > 0 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.08
    if emission is not None and emission_strength > 0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = emission
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def shade_smooth(obj):
    if obj.type != "MESH":
        return
    for poly in obj.data.polygons:
        poly.use_smooth = True


def add_bevel(obj, width=0.02, segments=2):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(30)


def add_subsurf(obj, levels=2):
    mod = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    mod.levels = levels
    mod.render_levels = levels


def export_glb(filename):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
    )
    print(f"[BLENDER] Exported {path}")


# ---------------------------------------------------------------------------
# 1. SCULPTED CHUNKY OSHA WORKER — Concept A & B Fidelity (worker.glb)
# ---------------------------------------------------------------------------
def build_worker():
    clear_scene()
    m_suit = make_mat("Suit", (0.76, 0.30, 0.08, 1.0), metallic=0.04, roughness=0.72)
    m_vest = make_mat("HiVis", (0.86, 0.88, 0.86, 1.0), metallic=0.22, roughness=0.32)
    m_vest_orange = make_mat("VestBody", (0.88, 0.38, 0.06, 1.0), metallic=0.02, roughness=0.62)
    m_hat = make_mat("Hardhat", (0.94, 0.72, 0.08, 1.0), metallic=0.10, roughness=0.24, coat=0.65)
    m_skin = make_mat("Skin", (0.88, 0.65, 0.50, 1.0), metallic=0.0, roughness=0.56)
    m_boot = make_mat("Boot", (0.11, 0.11, 0.13, 1.0), metallic=0.10, roughness=0.45)
    m_sole = make_mat("Sole", (0.04, 0.04, 0.05, 1.0), metallic=0.04, roughness=0.84)
    m_belt = make_mat("Belt", (0.16, 0.12, 0.09, 1.0), metallic=0.12, roughness=0.52)
    m_pouch = make_mat("Pouch", (0.24, 0.16, 0.10, 1.0), metallic=0.06, roughness=0.66)
    m_buckle = make_mat("Buckle", (0.74, 0.60, 0.26, 1.0), metallic=0.86, roughness=0.28)
    m_knee = make_mat("KneePad", (0.14, 0.14, 0.16, 1.0), metallic=0.08, roughness=0.62)
    m_eye_w = make_mat("EyeWhite", (0.97, 0.97, 0.98, 1.0), roughness=0.12)
    m_pupil = make_mat("Pupil", (0.02, 0.02, 0.03, 1.0), roughness=0.08)
    m_mouth = make_mat("Mouth", (0.22, 0.06, 0.07, 1.0), roughness=0.55)
    m_brow = make_mat("Brow", (0.16, 0.10, 0.07, 1.0), roughness=0.75)

    # Chunky work boots + treaded soles + trousers + reinforced knee pads
    for side in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(side * 0.145, 0.045, 0.088))
        boot = bpy.context.active_object
        boot.scale = (0.145, 0.255, 0.135)
        add_bevel(boot, 0.038, 3)
        shade_smooth(boot)
        boot.data.materials.append(m_boot)

        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(side * 0.145, 0.05, 0.026))
        sole = bpy.context.active_object
        sole.scale = (0.16, 0.27, 0.046)
        add_bevel(sole, 0.012, 2)
        sole.data.materials.append(m_sole)

        bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.09, depth=0.28, location=(side * 0.14, 0.0, 0.255))
        leg = bpy.context.active_object
        shade_smooth(leg)
        leg.data.materials.append(m_suit)

        # Dark protective knee pad
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.068, location=(side * 0.14, 0.072, 0.25))
        kp = bpy.context.active_object
        kp.scale = (0.95, 0.55, 1.05)
        shade_smooth(kp)
        kp.data.materials.append(m_knee)

    # Sculpted coveralls torso + layered safety vest shell
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=0.285, location=(0, 0, 0.57))
    torso = bpy.context.active_object
    torso.scale = (1.03, 0.89, 1.18)
    shade_smooth(torso)
    torso.data.materials.append(m_suit)

    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.282, depth=0.34, location=(0, 0, 0.59))
    vest = bpy.context.active_object
    vest.scale = (1.03, 0.90, 1.0)
    add_bevel(vest, 0.015, 2)
    shade_smooth(vest)
    vest.data.materials.append(m_vest_orange)

    # Broad rounded shoulders + collar
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, radius=0.152, location=(0, 0, 0.78))
    sh = bpy.context.active_object
    sh.scale = (2.18, 1.06, 0.84)
    shade_smooth(sh)
    sh.data.materials.append(m_suit)

    # Reflective silver-white horizontal & vertical vest straps (Concept A & B iconic safety vest!)
    for hz in (0.49, 0.65):
        bpy.ops.mesh.primitive_torus_add(
            major_segments=28, minor_segments=10, major_radius=0.285, minor_radius=0.022, location=(0, 0, hz)
        )
        band = bpy.context.active_object
        band.scale = (1.03, 0.91, 1.0)
        shade_smooth(band)
        band.data.materials.append(m_vest)

    for side in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(side * 0.13, 0.0, 0.69))
        strap = bpy.context.active_object
        strap.scale = (0.065, 0.51, 0.34)
        add_bevel(strap, 0.014, 2)
        strap.data.materials.append(m_vest)

    # Heavy leather tool belt + brass buckle + side utility pouches
    bpy.ops.mesh.primitive_torus_add(
        major_segments=28, minor_segments=10, major_radius=0.288, minor_radius=0.032, location=(0, 0, 0.395)
    )
    belt = bpy.context.active_object
    belt.scale = (1.03, 0.91, 1.0)
    shade_smooth(belt)
    belt.data.materials.append(m_belt)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0.27, 0.395))
    buckle = bpy.context.active_object
    buckle.scale = (0.11, 0.04, 0.08)
    add_bevel(buckle, 0.01, 2)
    buckle.data.materials.append(m_buckle)

    for side in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(side * 0.28, 0.08, 0.37))
        pouch = bpy.context.active_object
        pouch.scale = (0.09, 0.14, 0.13)
        add_bevel(pouch, 0.02, 2)
        pouch.data.materials.append(m_pouch)

    # Neck + expressive Pixar-chunky head (faces +Y in Blender -> rotated to +Z in Three.js)
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.11, depth=0.12, location=(0, 0, 0.88))
    neck = bpy.context.active_object
    shade_smooth(neck)
    neck.data.materials.append(m_skin)

    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=0.245, location=(0, 0, 1.09))
    head = bpy.context.active_object
    head.scale = (0.98, 0.95, 1.07)
    shade_smooth(head)
    head.data.materials.append(m_skin)

    # Bulbous nose + open anxious mouth + ears + hair tufts
    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.056, location=(0, 0.242, 1.05))
    nose = bpy.context.active_object
    nose.scale = (1.0, 1.18, 0.85)
    shade_smooth(nose)
    nose.data.materials.append(m_skin)

    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.052, location=(0, 0.222, 0.975))
    mouth = bpy.context.active_object
    mouth.scale = (1.15, 0.45, 0.82)
    shade_smooth(mouth)
    mouth.data.materials.append(m_mouth)

    for side in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.056, location=(side * 0.235, -0.01, 1.07))
        ear = bpy.context.active_object
        ear.scale = (0.55, 0.85, 1.05)
        shade_smooth(ear)
        ear.data.materials.append(m_skin)

        # Hair sideburns peeking under hardhat
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(side * 0.22, 0.04, 1.13))
        hair = bpy.context.active_object
        hair.scale = (0.04, 0.08, 0.11)
        add_bevel(hair, 0.012, 2)
        hair.data.materials.append(m_brow)

        # Big anxious expressive eyes + dark pupils + worried angled eyebrows
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=12, radius=0.068, location=(side * 0.086, 0.202, 1.115))
        ew = bpy.context.active_object
        shade_smooth(ew)
        ew.data.materials.append(m_eye_w)

        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.031, location=(side * 0.086, 0.26, 1.115))
        ep = bpy.context.active_object
        shade_smooth(ep)
        ep.data.materials.append(m_pupil)

        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(side * 0.088, 0.228, 1.195))
        brow = bpy.context.active_object
        brow.scale = (0.10, 0.028, 0.025)
        brow.rotation_euler = Euler((0, side * -0.28, 0))
        add_bevel(brow, 0.007, 2)
        brow.data.materials.append(m_brow)

    # Sculpted Ribbed OSHA Hardhat (dome + raised crown ridge + side ribs + front visor brim + steel badge!)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=16, radius=0.278, location=(0, 0, 1.175))
    dome = bpy.context.active_object
    for v in dome.data.vertices:
        if v.co.z < -0.02:
            v.co.z = -0.02
    shade_smooth(dome)
    dome.data.materials.append(m_hat)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0.01, 1.40))
    ridge = bpy.context.active_object
    ridge.scale = (0.095, 0.36, 0.08)
    add_bevel(ridge, 0.025, 3)
    shade_smooth(ridge)
    ridge.data.materials.append(m_hat)

    bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.305, depth=0.034, location=(0, 0.058, 1.17))
    brim = bpy.context.active_object
    brim.scale = (1.0, 1.16, 1.0)
    add_bevel(brim, 0.01, 2)
    shade_smooth(brim)
    brim.data.materials.append(m_hat)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0.275, 1.27))
    badge = bpy.context.active_object
    badge.scale = (0.09, 0.025, 0.075)
    add_bevel(badge, 0.008, 2)
    badge.data.materials.append(m_buckle)

    export_glb("worker.glb")


# ---------------------------------------------------------------------------
# 2. HEAVY RIVETED SLIDING STEEL AIRLOCK DOOR (airlock-door.glb)
# Centered at X=0, width=1.0 (scaled per doorway in Three.js), height=2.25, depth=0.28
# ---------------------------------------------------------------------------
def build_airlock_door():
    clear_scene()
    m_steel = make_mat("AirlockSteel", (0.24, 0.25, 0.27, 1.0), metallic=0.78, roughness=0.44)
    m_rust = make_mat("RustFrame", (0.36, 0.22, 0.14, 1.0), metallic=0.58, roughness=0.62)
    m_bolt = make_mat("BoltSteel", (0.48, 0.50, 0.54, 1.0), metallic=0.9, roughness=0.28)
    m_warn = make_mat("HazardYellow", (0.88, 0.66, 0.08, 1.0), metallic=0.15, roughness=0.45)
    m_glass = make_mat("PortGlass", (0.06, 0.14, 0.18, 1.0), metallic=0.1, roughness=0.08, coat=1.0)

    # Main heavy armored slab (unit width=1.0 along X, height=2.25 along Z, depth=0.22 along Y)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 1.125))
    slab = bpy.context.active_object
    slab.scale = (1.0, 0.22, 2.25)
    add_bevel(slab, 0.018, 2)
    slab.data.materials.append(m_steel)

    # Outer bolted armored flange rails
    for rx in (-0.45, 0.45):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(rx, 0, 1.125))
        rail = bpy.context.active_object
        rail.scale = (0.10, 0.27, 2.24)
        add_bevel(rail, 0.01, 2)
        rail.data.materials.append(m_rust)

    # Horizontal structural cross-ribs
    for rz in (0.14, 0.72, 1.48, 2.12):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, rz))
        rib = bpy.context.active_object
        rib.scale = (0.94, 0.28, 0.11)
        add_bevel(rib, 0.01, 2)
        rib.data.materials.append(m_rust)

    # Yellow hazard kickplate band
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.42))
    band = bpy.context.active_object
    band.scale = (0.86, 0.25, 0.28)
    band.data.materials.append(m_warn)

    # Reinforced bolted porthole window on both faces
    for sy in (-0.13, 0.13):
        bpy.ops.mesh.primitive_torus_add(
            major_segments=24, minor_segments=10, major_radius=0.18, minor_radius=0.036, location=(0, sy, 1.72)
        )
        ring = bpy.context.active_object
        ring.rotation_euler = Euler((math.pi * 0.5, 0, 0))
        shade_smooth(ring)
        ring.data.materials.append(m_bolt)

        bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.16, depth=0.03, location=(0, sy, 1.72))
        gl = bpy.context.active_object
        gl.rotation_euler = Euler((math.pi * 0.5, 0, 0))
        gl.data.materials.append(m_glass)

        # Recessed vertical handle
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.022, depth=0.38, location=(0.30, sy * 1.35, 1.08))
        hdl = bpy.context.active_object
        shade_smooth(hdl)
        hdl.data.materials.append(m_bolt)

        # Perimeter hex bolts
        for bx in (-0.45, 0.45):
            for bz in (0.3, 0.9, 1.5, 2.0):
                bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.022, depth=0.04, location=(bx, sy * 1.1, bz))
                b = bpy.context.active_object
                b.rotation_euler = Euler((math.pi * 0.5, 0, 0))
                b.data.materials.append(m_bolt)

    export_glb("airlock-door.glb")


# ---------------------------------------------------------------------------
# 3. BRASS LEAKING PIPE MANIFOLD + 6-SPOKE CRANK VALVE (pipe-manifold.glb)
# ---------------------------------------------------------------------------
def build_pipe_manifold():
    clear_scene()
    m_brass = make_mat("AgedBrass", (0.64, 0.46, 0.22, 1.0), metallic=0.88, roughness=0.34)
    m_iron = make_mat("DarkIron", (0.16, 0.17, 0.19, 1.0), metallic=0.82, roughness=0.48)
    m_red = make_mat("ValveRed", (0.78, 0.12, 0.14, 1.0), metallic=0.35, roughness=0.32, coat=0.5)
    m_dial = make_mat("DialWhite", (0.92, 0.90, 0.84, 1.0), roughness=0.3)

    # Vertical riser + horizontal elbow + flange collars
    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.11, depth=1.15, location=(0, 0, 0.575))
    riser = bpy.context.active_object
    shade_smooth(riser)
    riser.data.materials.append(m_brass)

    # Base bolted flange plate
    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.22, depth=0.07, location=(0, 0, 0.035))
    flange = bpy.context.active_object
    add_bevel(flange, 0.01, 2)
    shade_smooth(flange)
    flange.data.materials.append(m_iron)

    # Mid collar & top elbow sphere + horizontal leak nozzle
    for fz in (0.45, 0.95):
        bpy.ops.mesh.primitive_torus_add(
            major_segments=20, minor_segments=10, major_radius=0.13, minor_radius=0.032, location=(0, 0, fz)
        )
        col = bpy.context.active_object
        shade_smooth(col)
        col.data.materials.append(m_iron)

    bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=12, radius=0.14, location=(0, 0, 1.15))
    elbow = bpy.context.active_object
    shade_smooth(elbow)
    elbow.data.materials.append(m_brass)

    bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.095, depth=0.52, location=(0, 0.26, 1.15))
    nozzle = bpy.context.active_object
    nozzle.rotation_euler = Euler((math.pi * 0.5, 0, 0))
    shade_smooth(nozzle)
    nozzle.data.materials.append(m_brass)

    # Pressure dial gauge mounted on top
    bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.11, depth=0.06, location=(0, 0, 1.38))
    gauge = bpy.context.active_object
    gauge.rotation_euler = Euler((math.pi * 0.42, 0, 0))
    shade_smooth(gauge)
    gauge.data.materials.append(m_iron)

    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.088, depth=0.066, location=(0, 0.005, 1.38))
    face = bpy.context.active_object
    face.rotation_euler = Euler((math.pi * 0.42, 0, 0))
    face.data.materials.append(m_dial)

    # 6-spoke red crank wheel mounted on side stem
    bpy.ops.mesh.primitive_torus_add(
        major_segments=24, minor_segments=10, major_radius=0.22, minor_radius=0.032, location=(0.24, 0, 0.82)
    )
    wheel = bpy.context.active_object
    wheel.rotation_euler = Euler((0, math.pi * 0.5, 0))
    shade_smooth(wheel)
    wheel.data.materials.append(m_red)

    for k in range(3):
        bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.018, depth=0.42, location=(0.24, 0, 0.82))
        sp = bpy.context.active_object
        sp.rotation_euler = Euler((k * math.pi / 3, 0, 0))
        sp.data.materials.append(m_red)

    export_glb("pipe-manifold.glb")


# ---------------------------------------------------------------------------
# 4. RECESSED CAGED EXHAUST FAN (exhaust-fan.glb)
# ---------------------------------------------------------------------------
def build_exhaust_fan():
    clear_scene()
    m_housing = make_mat("FanHousing", (0.18, 0.20, 0.23, 1.0), metallic=0.8, roughness=0.42)
    m_cage = make_mat("FanCage", (0.34, 0.36, 0.40, 1.0), metallic=0.88, roughness=0.3)

    # Square bolted wall mounting plate
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, -0.06, 0))
    plate = bpy.context.active_object
    plate.scale = (1.62, 0.10, 1.62)
    add_bevel(plate, 0.025, 2)
    plate.data.materials.append(m_housing)

    # Heavy circular duct shroud
    bpy.ops.mesh.primitive_torus_add(
        major_segments=32, minor_segments=14, major_radius=0.68, minor_radius=0.11, location=(0, 0.06, 0)
    )
    shroud = bpy.context.active_object
    shroud.rotation_euler = Euler((math.pi * 0.5, 0, 0))
    shade_smooth(shroud)
    shroud.data.materials.append(m_housing)

    # Concentric safety grille rings + 4 cross wires
    for gr in (0.24, 0.44, 0.62):
        bpy.ops.mesh.primitive_torus_add(
            major_segments=28, minor_segments=8, major_radius=gr, minor_radius=0.014, location=(0, 0.16, 0)
        )
        r = bpy.context.active_object
        r.rotation_euler = Euler((math.pi * 0.5, 0, 0))
        shade_smooth(r)
        r.data.materials.append(m_cage)

    for k in range(4):
        bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.015, depth=1.34, location=(0, 0.16, 0))
        bar = bpy.context.active_object
        bar.rotation_euler = Euler((0, k * math.pi / 4, 0))
        bar.data.materials.append(m_cage)

    # 4 corner mounting bolts
    for sx in (-0.68, 0.68):
        for sz in (-0.68, 0.68):
            bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.045, depth=0.06, location=(sx, 0.02, sz))
            b = bpy.context.active_object
            b.rotation_euler = Euler((math.pi * 0.5, 0, 0))
            b.data.materials.append(m_cage)

    export_glb("exhaust-fan.glb")


# ---------------------------------------------------------------------------
# 5. STAMPED 55-GALLON OIL DRUM (oil-drum.glb)
# ---------------------------------------------------------------------------
def build_oil_drum():
    clear_scene()
    m_drum = make_mat("DrumSteel", (0.14, 0.30, 0.42, 1.0), metallic=0.62, roughness=0.40)
    m_band = make_mat("DrumBand", (0.78, 0.56, 0.10, 1.0), metallic=0.35, roughness=0.45)
    m_rim = make_mat("DrumRim", (0.22, 0.24, 0.26, 1.0), metallic=0.82, roughness=0.35)
    m_bung = make_mat("BungBrass", (0.72, 0.56, 0.24, 1.0), metallic=0.88, roughness=0.28)

    bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.37, depth=1.08, location=(0, 0, 0.54))
    body = bpy.context.active_object
    shade_smooth(body)
    body.data.materials.append(m_drum)

    # Center warning band
    bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.375, depth=0.26, location=(0, 0, 0.54))
    band = bpy.context.active_object
    shade_smooth(band)
    band.data.materials.append(m_band)

    # Top/bottom chimes + twin rolling ribs
    for rz in (0.03, 0.35, 0.73, 1.06):
        bpy.ops.mesh.primitive_torus_add(
            major_segments=28, minor_segments=10, major_radius=0.378, minor_radius=0.026, location=(0, 0, rz)
        )
        rib = bpy.context.active_object
        shade_smooth(rib)
        rib.data.materials.append(m_rim)

    # Recessed top lid & twin threaded bung caps
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.048, depth=0.05, location=(0.16, 0.08, 1.09))
    b1 = bpy.context.active_object
    b1.data.materials.append(m_bung)

    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.028, depth=0.045, location=(-0.15, -0.09, 1.09))
    b2 = bpy.context.active_object
    b2.data.materials.append(m_bung)

    export_glb("oil-drum.glb")


# ---------------------------------------------------------------------------
# 6. FRAMED WOODEN SHIPPING CRATE WITH STEEL CORNERS (crate.glb)
# ---------------------------------------------------------------------------
def build_crate():
    clear_scene()
    m_plank = make_mat("CratePlank", (0.42, 0.27, 0.14, 1.0), metallic=0.02, roughness=0.84)
    m_frame = make_mat("CrateFrame", (0.30, 0.19, 0.10, 1.0), metallic=0.02, roughness=0.78)
    m_metal = make_mat("CornerSteel", (0.20, 0.22, 0.25, 1.0), metallic=0.85, roughness=0.42)

    # Recessed core planks
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.48))
    core = bpy.context.active_object
    core.scale = (0.84, 0.84, 0.84)
    core.data.materials.append(m_plank)

    # 12 chamfered outer structural frame beams
    for sx in (-0.43, 0.43):
        for sy in (-0.43, 0.43):
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sx, sy, 0.48))
            p = bpy.context.active_object
            p.scale = (0.11, 0.11, 0.96)
            add_bevel(p, 0.012, 2)
            p.data.materials.append(m_frame)

    for sz in (0.055, 0.905):
        for sy in (-0.43, 0.43):
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, sy, sz))
            bx = bpy.context.active_object
            bx.scale = (0.96, 0.11, 0.11)
            add_bevel(bx, 0.012, 2)
            bx.data.materials.append(m_frame)
        for sx in (-0.43, 0.43):
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sx, 0, sz))
            by = bpy.context.active_object
            by.scale = (0.11, 0.96, 0.11)
            add_bevel(by, 0.012, 2)
            by.data.materials.append(m_frame)

    # Diagonal braces on two sides + top
    for sy in (-0.43, 0.43):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, sy, 0.48))
        diag = bpy.context.active_object
        diag.scale = (1.02, 0.07, 0.09)
        diag.rotation_euler = Euler((0, math.pi * 0.25, 0))
        add_bevel(diag, 0.008, 2)
        diag.data.materials.append(m_frame)

    # Riveted steel corner brackets
    for sx in (-0.445, 0.445):
        for sy in (-0.445, 0.445):
            for sz in (0.06, 0.90):
                bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sx, sy, sz))
                br = bpy.context.active_object
                br.scale = (0.13, 0.13, 0.13)
                add_bevel(br, 0.01, 2)
                br.data.materials.append(m_metal)

    export_glb("crate.glb")


# ---------------------------------------------------------------------------
# 7. SPARKING HIGH-VOLTAGE BREAKER PANEL (breaker-panel.glb)
# ---------------------------------------------------------------------------
def build_breaker_panel():
    clear_scene()
    m_box = make_mat("PanelSteel", (0.22, 0.26, 0.30, 1.0), metallic=0.72, roughness=0.44)
    m_warn = make_mat("WarnYellow", (0.92, 0.72, 0.06, 1.0), metallic=0.1, roughness=0.4)
    m_copper = make_mat("CopperBus", (0.78, 0.42, 0.20, 1.0), metallic=0.92, roughness=0.25)
    m_arc = make_mat("ArcBlue", (0.4, 0.85, 1.0, 1.0), emission=(0.35, 0.82, 1.0, 1.0), emission_strength=6.0)

    # Heavy wall-mounted steel enclosure
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 1.15))
    box = bpy.context.active_object
    box.scale = (0.68, 0.32, 0.92)
    add_bevel(box, 0.02, 2)
    box.data.materials.append(m_box)

    # Half-open busted front door revealing glowing sparking copper busbars!
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-0.38, 0.24, 1.15))
    door = bpy.context.active_object
    door.scale = (0.58, 0.04, 0.86)
    door.rotation_euler = Euler((0, 0, math.radians(-58)))
    add_bevel(door, 0.01, 2)
    door.data.materials.append(m_warn)

    # Exposed copper busbars inside
    for bx in (-0.14, 0.0, 0.14):
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.028, depth=0.62, location=(bx, 0.15, 1.15))
        bar = bpy.context.active_object
        shade_smooth(bar)
        bar.data.materials.append(m_copper)

    # Glowing arc core
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.075, location=(0.04, 0.20, 1.18))
    arc = bpy.context.active_object
    arc.data.materials.append(m_arc)

    # Conduit pedestal down to floor
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.06, depth=0.72, location=(0, 0, 0.36))
    ped = bpy.context.active_object
    shade_smooth(ped)
    ped.data.materials.append(m_box)

    export_glb("breaker-panel.glb")


# ---------------------------------------------------------------------------
# 8. CONCEPT-B SUBMARINE / BUNKER WHEEL BULKHEAD DOOR (vault-door.glb)
# Unit width=1.0 along X, height=2.25 along Z, depth=0.28 along Y
# ---------------------------------------------------------------------------
def build_vault_door():
    clear_scene()
    m_steel = make_mat("VaultSteel", (0.26, 0.24, 0.22, 1.0), metallic=0.80, roughness=0.46)
    m_rust = make_mat("VaultRust", (0.42, 0.24, 0.14, 1.0), metallic=0.62, roughness=0.62)
    m_wheel = make_mat("VaultWheel", (0.48, 0.50, 0.53, 1.0), metallic=0.92, roughness=0.28)
    m_hinge = make_mat("VaultHinge", (0.16, 0.17, 0.18, 1.0), metallic=0.85, roughness=0.40)

    # Heavy rounded beveled bunker bulkhead slab
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 1.125))
    slab = bpy.context.active_object
    slab.scale = (0.98, 0.24, 2.24)
    add_bevel(slab, 0.08, 4)
    shade_smooth(slab)
    slab.data.materials.append(m_steel)

    # Heavy cross reinforcement beams (Concept B iconic X/+ ribs)
    for rz in (0.45, 1.125, 1.80):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, rz))
        rib = bpy.context.active_object
        rib.scale = (0.86, 0.30, 0.10)
        add_bevel(rib, 0.015, 2)
        rib.data.materials.append(m_rust)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 1.125))
    vrib = bpy.context.active_object
    vrib.scale = (0.12, 0.30, 1.98)
    add_bevel(vrib, 0.015, 2)
    vrib.data.materials.append(m_rust)

    # 3 Heavy cast-iron hinges on left edge
    for hz in (0.38, 1.125, 1.86):
        bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.055, depth=0.22, location=(-0.47, 0.0, hz))
        hg = bpy.context.active_object
        shade_smooth(hg)
        hg.data.materials.append(m_hinge)

    # Central 4-spoke spinning submarine pressure wheel on BOTH faces!
    for sy in (-0.21, 0.21):
        bpy.ops.mesh.primitive_torus_add(
            major_segments=24, minor_segments=10, major_radius=0.22, minor_radius=0.032, location=(0, sy, 1.125)
        )
        wheel = bpy.context.active_object
        wheel.rotation_euler = Euler((math.pi * 0.5, 0, 0))
        shade_smooth(wheel)
        wheel.data.materials.append(m_wheel)

        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.05, depth=0.14, location=(0, sy * 0.72, 1.125))
        hub = bpy.context.active_object
        hub.rotation_euler = Euler((math.pi * 0.5, 0, 0))
        shade_smooth(hub)
        hub.data.materials.append(m_hinge)

        for ang in (0, math.pi * 0.5):
            bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.02, depth=0.42, location=(0, sy, 1.125))
            sp = bpy.context.active_object
            sp.rotation_euler = Euler((0, ang, 0))
            shade_smooth(sp)
            sp.data.materials.append(m_wheel)

        # Perimeter rivets
        for rx in (-0.40, -0.20, 0.0, 0.20, 0.40):
            for rz in (0.18, 2.08):
                bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.022, depth=0.04, location=(rx, sy * 0.65, rz))
                rv = bpy.context.active_object
                rv.rotation_euler = Euler((math.pi * 0.5, 0, 0))
                rv.data.materials.append(m_wheel)

    export_glb("vault-door.glb")


# ---------------------------------------------------------------------------
# 9. INDUSTRIAL STEEL BAR SECURITY CAGE GATE (cage-gate.glb)
# Lets gas, airflow, and sight pass right through!
# ---------------------------------------------------------------------------
def build_cage_gate():
    clear_scene()
    m_steel = make_mat("GateSteel", (0.24, 0.27, 0.30, 1.0), metallic=0.84, roughness=0.38)
    m_warn = make_mat("GateWarn", (0.90, 0.68, 0.08, 1.0), metallic=0.18, roughness=0.42)

    # Outer tubular steel frame
    for rx in (-0.46, 0.46):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(rx, 0, 1.125))
        post = bpy.context.active_object
        post.scale = (0.08, 0.14, 2.25)
        add_bevel(post, 0.012, 2)
        post.data.materials.append(m_steel)

    for rz in (0.06, 0.46, 1.15, 2.18):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, rz))
        bar = bpy.context.active_object
        bar.scale = (0.96, 0.14, 0.08)
        add_bevel(bar, 0.01, 2)
        bar.data.materials.append(m_warn if rz == 0.46 else m_steel)

    # Vertical steel security bars (open air gaps so fumes & light pass through!)
    for i in range(-3, 4):
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.022, depth=2.14, location=(i * 0.12, 0, 1.12))
        vbar = bpy.context.active_object
        shade_smooth(vbar)
        vbar.data.materials.append(m_steel)

    # Lockbox plate on right edge
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.38, 0, 1.08))
    lbox = bpy.context.active_object
    lbox.scale = (0.14, 0.18, 0.24)
    add_bevel(lbox, 0.012, 2)
    lbox.data.materials.append(m_warn)

    export_glb("cage-gate.glb")


# ---------------------------------------------------------------------------
# 10. STOCKED INDUSTRIAL WORKSHOP SHELF RACK — Concept A Left Wall (shelf-rack.glb)
# ---------------------------------------------------------------------------
def build_shelf_rack():
    clear_scene()
    m_rack = make_mat("RackSteel", (0.20, 0.22, 0.25, 1.0), metallic=0.80, roughness=0.46)
    m_red = make_mat("CanRed", (0.76, 0.15, 0.14, 1.0), metallic=0.32, roughness=0.35)
    m_blue = make_mat("CanBlue", (0.16, 0.36, 0.64, 1.0), metallic=0.30, roughness=0.38)
    m_yellow = make_mat("JugYellow", (0.86, 0.64, 0.10, 1.0), metallic=0.08, roughness=0.42)
    m_wood = make_mat("ShelfBox", (0.48, 0.34, 0.20, 1.0), metallic=0.0, roughness=0.78)

    # 4 vertical corner posts
    for px in (-0.68, 0.68):
        for py in (-0.28, 0.28):
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(px, py, 0.92))
            p = bpy.context.active_object
            p.scale = (0.055, 0.055, 1.84)
            add_bevel(p, 0.008, 2)
            p.data.materials.append(m_rack)

    # 4 steel shelf decks
    for sz in (0.16, 0.68, 1.22, 1.76):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, sz))
        s = bpy.context.active_object
        s.scale = (1.42, 0.60, 0.045)
        add_bevel(s, 0.008, 2)
        s.data.materials.append(m_rack)

    # Stocked industrial clutter (paint cans, oil jugs, red toolbox, parts bin)
    for cx, cz, mat in [
        (-0.45, 0.84, m_red),
        (-0.22, 0.82, m_blue),
        (0.32, 0.85, m_yellow),
        (-0.36, 1.38, m_blue),
        (0.12, 1.36, m_red),
        (0.45, 1.38, m_yellow),
    ]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.095, depth=0.24, location=(cx, 0.02, cz))
        c = bpy.context.active_object
        shade_smooth(c)
        c.data.materials.append(mat)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.04, 0, 0.34))
    bin_box = bpy.context.active_object
    bin_box.scale = (0.58, 0.42, 0.28)
    add_bevel(bin_box, 0.015, 2)
    bin_box.data.materials.append(m_wood)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-0.12, 0, 1.90))
    tbox = bpy.context.active_object
    tbox.scale = (0.48, 0.26, 0.22)
    add_bevel(tbox, 0.015, 2)
    tbox.data.materials.append(m_red)

    export_glb("shelf-rack.glb")


if __name__ == "__main__":
    build_worker()
    build_airlock_door()
    build_pipe_manifold()
    build_exhaust_fan()
    build_oil_drum()
    build_crate()
    build_breaker_panel()
    build_vault_door()
    build_cage_gate()
    build_shelf_rack()
    print("[BLENDER] All 10 high-fidelity GAS-LIT .glb assets generated successfully!")
