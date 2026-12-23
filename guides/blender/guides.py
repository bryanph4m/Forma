"""Forma's exercise guide videos: a grey MPFB mannequin doing one controlled rep, rendered in Blender.

Run:  blender -b --python guides/blender/guides.py -- <slug> [<slug> ...] [--frames 0,40] [--out DIR]
Out:  public/guides/<slug>.webp (animated, loops forever like a GIF, 720 px, 30 fps) and public/guides/<slug>.jpg
      (first frame); guides/video/<slug>.mp4 (the same frames, for the MediaPipe check); guides/landmarks/<slug>.json
      (the figure's joints as MediaPipe's 33 points on every frame, checked by src/analysis/guides.test.ts).

Everything is original: the figure is MPFB's base human (CC0), the motion is key poses written here, the equipment is
built from primitives. Nothing is traced or copied from Hevy's animations.

How a guide is put together: an exercise = movement (key poses over one rep) + equipment + grip + body position + view.
Every frame is posed by computing joint positions directly (rigid torso, two-bone IK for each limb with feet planted and
hands on the equipment's grip points) and keying the result, so feet never slide and hands never leave the bar.
"""

import json
import math
import os
import subprocess
import sys

import bpy
from mathutils import Matrix, Quaternion, Vector

from bl_ext.blender_org.mpfb.services.humanservice import HumanService
from bl_ext.blender_org.mpfb.services.targetservice import TargetService

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
FPS = 30
SIZE = 720

X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
FWD = -Y  # the figure faces -Y; its left side is +X


def ease(t):
    """Eased 0→1: slow out of each end, no jump."""
    t = min(1.0, max(0.0, t))
    return 0.5 - 0.5 * math.cos(math.pi * t)


def lerp(a, b, t):
    if isinstance(a, dict):
        return {k: lerp(a[k], b[k], t) for k in a}
    if isinstance(a, (tuple, list)):
        return type(a)(lerp(x, y, t) for x, y in zip(a, b))
    return a + (b - a) * t


# ---------------------------------------------------------------- figure

def make_figure():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    macro = TargetService.get_default_macro_info_dict()
    macro.update({"gender": 1.0, "age": 0.5, "muscle": 0.78, "weight": 0.55, "height": 0.55, "proportions": 0.7})
    body = HumanService.create_human(macro_detail_dict=macro)
    rig = HumanService.add_builtin_rig(body, "game_engine")
    sub = body.modifiers.new("Smooth", "SUBSURF")
    sub.levels = sub.render_levels = 1
    body.data.materials.clear()
    body.data.materials.append(material("Mannequin", (0.42, 0.42, 0.44), rough=0.5, coat=0.1))
    for f in body.data.polygons:
        f.use_smooth = True
    for pb in rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return body, rig


def material(name, rgb, rough=0.5, metal=0.0, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*rgb, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    if coat:
        p.inputs["Coat Weight"].default_value = coat
    return m


# ---------------------------------------------------------------- equipment (built at the origin, posed per frame)

def cylinder(name, radius, length, mat, axis="X", verts=48):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=length)
    o = bpy.context.object
    o.name = name
    if axis == "X":
        o.rotation_euler = (0, math.pi / 2, 0)
    elif axis == "Y":
        o.rotation_euler = (math.pi / 2, 0, 0)
    bpy.ops.object.transform_apply(rotation=True)
    o.data.materials.append(mat)
    bpy.ops.object.shade_smooth()
    return o


def join(name, parts):
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    o = bpy.context.object
    o.name = name
    return o


STEEL = None
RUBBER = None


def mats():
    global STEEL, RUBBER
    STEEL = STEEL or material("Steel", (0.32, 0.32, 0.33), rough=0.3, metal=1.0)
    RUBBER = RUBBER or material("Rubber", (0.06, 0.06, 0.065), rough=0.8)
    return STEEL, RUBBER


def barbell(plate_d=0.30):
    """Olympic bar along X, centred on the origin, with one bumper plate a side."""
    steel, rubber = mats()
    parts = [cylinder("bar", 0.014, 2.2, steel)]
    for s in (-1, 1):
        parts.append(cylinder("sleeve", 0.025, 0.40, steel))
        parts[-1].location.x = s * 0.88
        parts.append(cylinder("collar", 0.032, 0.03, steel))
        parts[-1].location.x = s * 0.665
        parts.append(cylinder("plate", plate_d / 2, 0.06, rubber, verts=64))
        parts[-1].location.x = s * 0.72
    for p in parts:
        bpy.context.view_layer.objects.active = p
        p.select_set(True)
        bpy.ops.object.transform_apply(location=True)
    return join("Barbell", parts)


def dumbbell():
    """Hex-free round dumbbell along X, handle centred on the origin."""
    steel, rubber = mats()
    parts = [cylinder("handle", 0.016, 0.15, steel)]
    for s in (-1, 1):
        parts.append(cylinder("head", 0.055, 0.075, rubber, verts=40))
        parts[-1].location.x = s * 0.112
    for p in parts:
        bpy.context.view_layer.objects.active = p
        p.select_set(True)
        bpy.ops.object.transform_apply(location=True)
    return join("Dumbbell", parts)


def bench(top=0.44, length=1.2):
    """Flat bench along Y: padded top `top` m high, from y=0 toward +Y."""
    steel, rubber = mats()
    pad = material("Pad", (0.09, 0.09, 0.1), rough=0.65)
    bpy.ops.mesh.primitive_cube_add(size=1)
    top_o = bpy.context.object
    top_o.scale = (0.28, length, 0.07)
    top_o.location = (0, length / 2, top - 0.035)
    bpy.ops.object.transform_apply(location=True, scale=True)
    bev = top_o.modifiers.new("Round", "BEVEL")
    bev.width, bev.segments = 0.025, 4
    top_o.data.materials.append(pad)
    parts = [top_o]
    for y in (0.12, length - 0.12):
        bpy.ops.mesh.primitive_cube_add(size=1)
        leg = bpy.context.object
        leg.scale = (0.06, 0.06, top - 0.07)
        leg.location = (0, y, (top - 0.07) / 2)
        bpy.ops.object.transform_apply(location=True, scale=True)
        leg.data.materials.append(steel)
        parts.append(leg)
        bpy.ops.mesh.primitive_cube_add(size=1)
        foot = bpy.context.object
        foot.scale = (0.42, 0.06, 0.04)
        foot.location = (0, y, 0.02)
        bpy.ops.object.transform_apply(location=True, scale=True)
        foot.data.materials.append(steel)
        parts.append(foot)
    return join("Bench", parts)


# ---------------------------------------------------------------- posing

class Poser:
    """Poses the game_engine rig from joint positions: rigid torso, two-bone IK limbs, swing-only bone aiming."""

    def __init__(self, rig):
        self.rig = rig
        self.rest = {b.name: b.matrix_local.copy() for b in rig.data.bones}
        self.parent = {b.name: (b.parent.name if b.parent else None) for b in rig.data.bones}
        self.order = [b.name for b in rig.data.bones]  # parents come first
        self.len = {b.name: b.length for b in rig.data.bones}
        self.head0 = {n: m.translation.copy() for n, m in self.rest.items()}
        self.tail0 = {b.name: (b.matrix_local @ Vector((0, b.length, 0))) for b in rig.data.bones}

    def aimed(self, name, head, direction, twist=0.0):
        """Rest orientation swung onto `direction` (no added twist), then `twist` radians about the bone."""
        r = self.rest[name].to_3x3()
        q = r.col[1].rotation_difference(direction.normalized())
        if twist:
            q = Quaternion(direction.normalized(), twist) @ q
        m = (q.to_matrix() @ r).to_4x4()
        m.translation = head
        return m

    def palm0(self, s):
        """At rest: the direction the fingers point (wrist to middle knuckle) and the way the palm faces."""
        f = (self.head0[f"middle_01_{s}"] - self.head0[f"hand_{s}"]).normalized()
        return f, f.cross(self.head0[f"index_01_{s}"] - self.head0[f"pinky_01_{s}"]).normalized()

    def hand(self, s, wrist, fingers, palm):
        """The hand at `wrist`, fingers pointing along `fingers`, palm facing `palm`."""
        def frame(f, n):
            f = f.normalized()
            n = (n - f * n.dot(f)).normalized()
            return Matrix((f, n, f.cross(n))).transposed()
        R = frame(fingers, palm) @ frame(*self.palm0(s)).transposed()
        m = (R @ self.rest[f"hand_{s}"].to_3x3()).to_4x4()
        m.translation = wrist
        return m

    def carried(self, name, parent_new):
        """Moves rigidly with its parent."""
        p = self.parent[name]
        return parent_new @ self.rest[p].inverted() @ self.rest[name]

    @staticmethod
    def ik(a, c, l1, l2, hint):
        """Middle joint of a two-bone chain from a to c, bending toward `hint`."""
        d_vec = c - a
        d = min(d_vec.length, (l1 + l2) * 0.9995)
        u = d_vec.normalized()
        v = (hint - u * hint.dot(u)).normalized()
        cos_a = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)
        sin_a = math.sqrt(max(0.0, 1 - cos_a * cos_a))
        return a + (u * cos_a + v * sin_a) * l1

    def pose(self, p):
        """p: torso (pivot, translation, rotation), neck tilt, feet, knee hints, hands, elbow hints, finger curl."""
        M = {}
        T = Matrix.Translation(p["torso_move"]) @ Matrix.Translation(p["torso_pivot"]) @ p["torso_rot"].to_matrix().to_4x4() @ Matrix.Translation(-p["torso_pivot"])
        for n in ("Root",):
            M[n] = self.rest[n].copy()
        for n in ("pelvis", "spine_01", "spine_02", "spine_03", "clavicle_l", "clavicle_r"):
            M[n] = T @ self.rest[n]
        neck = Quaternion(X, p.get("neck", 0.0)).to_matrix().to_4x4()
        M["neck_01"] = self.carried("neck_01", M["spine_03"])
        piv = M["neck_01"].translation.copy()
        M["neck_01"] = Matrix.Translation(piv) @ neck @ Matrix.Translation(-piv) @ M["neck_01"]
        M["head"] = self.carried("head", M["neck_01"])

        for s in ("l", "r"):
            # Legs: hip carried by the pelvis, ankle planted, knee by IK, foot flat at its stance angle.
            hip = (M["pelvis"] @ self.rest["pelvis"].inverted() @ self.rest[f"thigh_{s}"]).translation
            ankle = p["feet"][s]["ankle"]
            knee = self.ik(hip, ankle, self.len[f"thigh_{s}"], self.len[f"calf_{s}"], p["knee_hint"][s])
            M[f"thigh_{s}"] = self.aimed(f"thigh_{s}", hip, knee - hip)
            M[f"calf_{s}"] = self.aimed(f"calf_{s}", knee, ankle - knee)
            foot_rot = p["feet"][s]["rot"]
            M[f"foot_{s}"] = Matrix.Translation(ankle) @ foot_rot.to_matrix().to_4x4() @ Matrix.Translation(-self.head0[f"foot_{s}"]) @ self.rest[f"foot_{s}"]
            M[f"ball_{s}"] = self.carried(f"ball_{s}", M[f"foot_{s}"])

            # Arms: shoulder carried by the clavicle, wrist on the grip, elbow by IK, hand aimed at the grip.
            sh = (M[f"clavicle_{s}"] @ self.rest[f"clavicle_{s}"].inverted() @ self.rest[f"upperarm_{s}"]).translation
            hand = p["hands"][s]
            wrist = hand["wrist"]
            elbow = hand.get("elbow") or self.ik(sh, wrist, self.len[f"upperarm_{s}"], self.len[f"lowerarm_{s}"], p["elbow_hint"][s])
            M[f"hand_{s}"] = self.hand(s, wrist, hand["fingers"], hand["palm"])
            # Pronation and supination happen in the forearm: turn it by most of the palm's roll about it, so the
            # wrist doesn't twist like a sweet wrapper (the rig has no twist bones).
            fore = (wrist - elbow).normalized()
            plain = self.aimed(f"lowerarm_{s}", elbow, fore)
            n0 = self.palm0(s)[1]
            v_f = (plain.to_3x3() @ self.rest[f"lowerarm_{s}"].to_3x3().inverted()) @ n0
            v_h = (M[f"hand_{s}"].to_3x3() @ self.rest[f"hand_{s}"].to_3x3().inverted()) @ n0
            v_f, v_h = (v_f - fore * v_f.dot(fore)).normalized(), (v_h - fore * v_h.dot(fore)).normalized()
            roll = math.atan2(fore.dot(v_f.cross(v_h)), v_f.dot(v_h))
            M[f"upperarm_{s}"] = self.aimed(f"upperarm_{s}", sh, elbow - sh, roll * 0.2)
            M[f"lowerarm_{s}"] = self.aimed(f"lowerarm_{s}", elbow, fore, roll * 0.75)
            curl = p.get("curl", 1.2)
            # Rotating about pinky→index's opposite curls each finger toward the palm, on either hand.
            axis = ((M[f"hand_{s}"] @ self.rest[f"hand_{s}"].inverted()).to_3x3() @ (self.head0[f"pinky_01_{s}"] - self.head0[f"index_01_{s}"])).normalized()
            for f in ("index", "middle", "ring", "pinky", "thumb"):
                prev = M[f"hand_{s}"]
                amount = curl * (0.45 if f == "thumb" else 1.0)
                for i in (1, 2, 3):
                    n = f"{f}_0{i}_{s}"
                    m = self.carried(n, prev)
                    head = m.translation.copy()
                    bend = Quaternion(axis, amount * (0.55 if i == 1 else 0.8)).to_matrix().to_4x4()
                    M[n] = Matrix.Translation(head) @ bend @ Matrix.Translation(-head) @ m
                    prev = M[n]
        return M

    def key(self, M, frame):
        for n in self.order:
            pb = self.rig.pose.bones[n]
            par = self.parent[n]
            if par is None:
                basis = self.rest[n].inverted() @ M[n]
            else:
                basis = (self.rest[par].inverted() @ self.rest[n]).inverted() @ M[par].inverted() @ M[n]
            loc, rot, _ = basis.decompose()
            pb.rotation_quaternion = rot
            pb.keyframe_insert("rotation_quaternion", frame=frame)
            if n in ("Root", "pelvis"):
                pb.location = loc
                pb.keyframe_insert("location", frame=frame)


# ---------------------------------------------------------------- body positions, grips and movements

def stance(poser, width, toe_out_deg, forward=0.0, ankle_z=None):
    """Feet planted `width` m either side of the middle, toes turned out, ankles at their standing height."""
    a = poser.head0["foot_l"]
    return {s: {"ankle": Vector((sgn * width, a.y - forward, ankle_z or a.z)), "rot": Quaternion(Z, sgn * math.radians(toe_out_deg))}
            for s, sgn in (("l", 1), ("r", -1))}


def torso(poser, lean_deg=0.0, move=(0, 0, 0), lie=False):
    """The rigid torso: leaned forward `lean_deg` about the pelvis and moved by `move`; `lie` puts the figure on its
    back, head toward +Y. Returns the pose fields and the torso's transform."""
    pivot = poser.head0["pelvis"]
    rot = Quaternion(X, -math.pi / 2) if lie else Quaternion(X, math.radians(lean_deg))
    move = Vector(move)
    T = Matrix.Translation(move) @ Matrix.Translation(pivot) @ rot.to_matrix().to_4x4() @ Matrix.Translation(-pivot)
    return {"torso_pivot": pivot, "torso_move": move, "torso_rot": rot}, T


PALM = 0.075, 0.028  # a handle held in the fist sits this far along the fingers and off the palm from the wrist


def wrist_for(grip, fingers, palm):
    """Where the wrist goes for the hand to hold `grip` with fingers and palm facing these ways."""
    f = fingers.normalized()
    n = (palm - f * palm.dot(f)).normalized()
    return grip - f * PALM[0] - n * PALM[1]


def grip_at(wrist, fingers, palm):
    f = fingers.normalized()
    n = (palm - f * palm.dot(f)).normalized()
    return wrist + f * PALM[0] + n * PALM[1]


def bar_grip(bar, half_width, fingers, palm):
    """Both hands on a bar along X, `half_width` from its middle."""
    return {s: {"wrist": wrist_for(bar + X * (sgn * half_width), fingers, palm), "fingers": fingers, "palm": palm}
            for s, sgn in (("l", 1), ("r", -1))}


SIDES = (("l", 1), ("r", -1))


def squat(poser, k, eq):
    """k: 0 standing .. 1 bottom. Bar high on the back; hips back and down, chest leaning to 45°, thighs below parallel."""
    p, T = torso(poser, lean_deg=lerp(4, 45, k), move=(0, lerp(0.0, 0.21, k), lerp(0.0, -0.56, k)))
    R = T.to_3x3()
    up, back = R @ Z, R @ Y
    bar = T @ poser.head0["neck_01"] + R @ Vector((0, 0.07, -0.06))  # on the upper back, below the base of the neck
    hands = bar_grip(bar, 0.33, up, -back)  # fingers up over the bar, palms facing forward
    p.update({
        "neck": -math.radians(lerp(4, 45, k)) * 0.55,
        "feet": stance(poser, 0.21, 14), "knee_hint": {"l": FWD + X * 0.35, "r": FWD - X * 0.35},
        "hands": hands, "elbow_hint": {s: -up + back * 0.6 + X * (0.3 * sgn) for s, sgn in SIDES},
        "curl": 1.25, "props": {"Barbell": Matrix.Translation(bar)},
    })
    return p


BENCH_TOP = 0.44


def bench_press(poser, k, eq):
    """k: 0 lockout .. 1 bar on the lower chest. On the back on a flat bench, head toward +Y, feet flat on the floor."""
    lie_at = Vector((0, 0.27, BENCH_TOP + 0.115))  # pelvis over the bench, back resting on the pad
    p, T = torso(poser, move=lie_at - poser.head0["pelvis"], lie=True)
    sh = T @ poser.head0["upperarm_l"]
    fingers, palm = Z + Y * 0.35, -Y + Z * 0.35            # wrists a little bent back, palms toward the feet
    top = Vector((0, sh.y - 0.01, sh.z + 0.575))            # stacked over the shoulders, elbows locked
    bottom = Vector((0, sh.y - 0.11, lie_at.z + 0.145))     # touching the lower chest
    bar = lerp(top, bottom, k)
    hands = bar_grip(bar, 0.40, fingers, palm)
    p.update({
        "neck": math.radians(8),
        "feet": stance(poser, 0.32, 20, forward=0.15), "knee_hint": {s: Z - Y * 0.3 + X * (0.3 * sgn) for s, sgn in SIDES},
        "hands": hands, "elbow_hint": {s: X * sgn - Y * 0.45 - Z * 0.5 for s, sgn in SIDES},
        "curl": 1.3, "props": {"Barbell": Matrix.Translation(bar), "Bench": Matrix.Identity(4)},
    })
    return p


def curl(poser, k, eq):
    """k: 0 arms down .. 1 top. Upper arms stay by the sides; only the forearms move. Dumbbells, barbell or cable bar."""
    p, T = torso(poser, lean_deg=1.5)
    upper, fore = math.radians(lerp(2, 10, k)), math.radians(lerp(20, 135, k))
    hands, props = {}, {}
    out = 0.0 if eq == "dumbbells" else -0.03  # a bar pulls the hands to shoulder width
    for s, sgn in SIDES:
        sh = T @ poser.head0[f"upperarm_{s}"]
        d_up = Vector((sgn * math.sin(math.radians(6)), -math.sin(upper), -math.cos(upper))).normalized()
        elbow = sh + d_up * poser.len[f"upperarm_{s}"]
        d_f = Vector((sgn * (math.sin(math.radians(9)) + out), -math.sin(fore), -math.cos(fore))).normalized()
        wrist = elbow + d_f * poser.len[f"lowerarm_{s}"]
        palm = d_f.cross(X)  # supinated: palms forward at the bottom, toward the shoulders at the top
        hands[s] = {"wrist": wrist, "elbow": elbow, "fingers": d_f, "palm": palm}
        if eq == "dumbbells":
            props[f"Dumbbell.{s.upper()}"] = Matrix.Translation(grip_at(wrist, d_f, palm))
    if eq == "barbell":
        g = [grip_at(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"]) for s in ("l", "r")]
        props["Barbell"] = Matrix.Translation((g[0] + g[1]) / 2)
    p.update({
        "feet": stance(poser, 0.14, 8), "knee_hint": {"l": FWD, "r": FWD},
        "hands": hands, "elbow_hint": {"l": Y, "r": Y}, "curl": 1.35, "props": props,
    })
    return p


# Timeline per movement, seconds: hold at the start, move, hold at the turn, return, hold before the loop.
MOVES = {
    "squat": (squat, (0.45, 1.35, 0.25, 1.15, 0.35)),
    "bench_press": (bench_press, (0.45, 1.35, 0.25, 1.05, 0.35)),
    "curl": (curl, (0.4, 1.0, 0.25, 1.25, 0.3)),
}

# Exercise guides: movement + equipment + view, and the camera (aim point y, z and the frame's height, metres).
# Slugs are file names under public/guides/; titles are Hevy's.
GUIDES = {
    "squat-barbell": {"title": "Squat (Barbell)", "move": "squat", "equipment": "barbell_back", "view": "side", "cam": (0.05, 0.92, 2.2)},
    "bench-press-barbell": {"title": "Bench Press (Barbell)", "move": "bench_press", "equipment": "barbell_bench", "view": "side", "cam": (0.42, 0.6, 1.8)},
    "bicep-curl-dumbbell": {"title": "Bicep Curl (Dumbbell)", "move": "curl", "equipment": "dumbbells", "view": "side", "cam": (0.0, 0.95, 2.15)},
}


def timeline(phases):
    """Depth k over the rep, from frame 0 to the frame before the loop point (that frame equals frame 0)."""
    hold0, down, hold1, up, hold2 = phases
    n = round(sum(phases) * FPS)
    ks = []
    for i in range(n):
        t = i / FPS
        if t < hold0:
            k = 0.0
        elif t < hold0 + down:
            k = ease((t - hold0) / down)
        elif t < hold0 + down + hold1:
            k = 1.0
        elif t < hold0 + down + hold1 + up:
            k = 1 - ease((t - hold0 - down - hold1) / up)
        else:
            k = 0.0
        ks.append(k)
    return ks


# ---------------------------------------------------------------- the figure's joints as MediaPipe's 33 landmarks

def landmarks(poser, M, cam, near=None):
    """One frame in PoseRun form (33 × x, y, z, visibility; x right, y down, 0..1), projected through the render camera.
    The joints are the skeleton's own; face points are placed on the head. The far side gets a lower visibility, as
    MediaPipe gives it, so Forma reads the side facing the camera."""
    from bpy_extras.object_utils import world_to_camera_view
    scene = bpy.context.scene

    def rot(n):
        return M[n].to_3x3() @ poser.rest[n].to_3x3().inverted()

    def at(n):
        return M[n].translation

    head, hr = at("head"), rot("head")
    fwd, up, left = hr @ FWD, hr @ Z, hr @ X
    face = lambda u, f, l: head + up * u + fwd * f + left * l
    pts = {
        0: face(0.08, 0.10, 0), 1: face(0.11, 0.085, 0.015), 2: face(0.11, 0.085, 0.032), 3: face(0.11, 0.08, 0.045),
        4: face(0.11, 0.085, -0.015), 5: face(0.11, 0.085, -0.032), 6: face(0.11, 0.08, -0.045),
        7: face(0.09, 0.0, 0.075), 8: face(0.09, 0.0, -0.075), 9: face(0.04, 0.09, 0.025), 10: face(0.04, 0.09, -0.025),
    }
    for s, o in (("l", 0), ("r", 1)):
        fr = rot(f"foot_{s}")
        pts[11 + o] = at(f"upperarm_{s}")
        pts[13 + o] = at(f"lowerarm_{s}")
        pts[15 + o] = at(f"hand_{s}")
        pts[17 + o] = at(f"pinky_01_{s}")
        pts[19 + o] = at(f"index_01_{s}")
        pts[21 + o] = at(f"thumb_02_{s}")
        pts[23 + o] = at(f"thigh_{s}")
        pts[25 + o] = at(f"calf_{s}")
        pts[27 + o] = at(f"foot_{s}")
        pts[29 + o] = at(f"foot_{s}") + fr @ Vector((0, 0.05, -0.06))
        pts[31 + o] = M[f"ball_{s}"] @ Vector((0, poser.len[f"ball_{s}"], 0))
    out = []
    for i in range(33):
        v = world_to_camera_view(scene, cam, pts[i])
        far = near is not None and i >= 11 and (i % 2 == (0 if near == "l" else 1))
        out += [round(v.x, 4), round(1 - v.y, 4), round(v.z, 3), 0.8 if far else 0.99]
    return out


# ---------------------------------------------------------------- scene, camera, render

BG = (0.16, 0.16, 0.17)  # linear; a mid grey after AgX, reads on white and on black


def cyclorama(cam_dir, side):
    """A studio backdrop: floor curving up into a wall behind the figure, so there's no horizon line."""
    away = -cam_dir
    prof = [(-8.0, 0.0), (1.2, 0.0)]
    r = 1.6
    for i in range(1, 17):
        a = math.pi / 2 * i / 16
        prof.append((1.2 + r * math.sin(a), r - r * math.cos(a)))
    prof.append((1.2 + r, 8.0))
    verts, faces = [], []
    for w in (-10.0, 10.0):
        for d, z in prof:
            v = away * d + side * w + Z * z
            verts.append(tuple(v))
    n = len(prof)
    for i in range(n - 1):
        faces.append((i, i + 1, n + i + 1, n + i))
    mesh = bpy.data.meshes.new("Cyc")
    mesh.from_pydata(verts, [], faces)
    o = bpy.data.objects.new("Cyc", mesh)
    bpy.context.scene.collection.objects.link(o)
    for f in mesh.polygons:
        f.use_smooth = True
    o.data.materials.append(material("Backdrop", BG, rough=0.95))
    return o


def stage(view, target, height):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = scene.render.resolution_y = SIZE
    scene.render.fps = FPS
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Base Contrast"
    world = bpy.data.worlds.new("World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (*BG, 1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.6
    scene.world = world
    cam_dir = Vector((1, 0, 0)) if view == "side" else Vector((0, -1, 0))
    side = Vector((0, 1, 0)) if view == "side" else Vector((1, 0, 0))
    cyclorama(cam_dir, side)

    # Soft studio light: a big key above the camera side, a fill, and a rim from behind.
    def area(name, loc, energy, size):
        bpy.ops.object.light_add(type="AREA", location=loc)
        l = bpy.context.object
        l.name = name
        l.data.energy = energy
        l.data.size = size
        l.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        return l
    area("Key", Vector(target) + cam_dir * 3.0 + side * 2.0 + Z * 2.8, 320, 3.5)
    area("Fill", Vector(target) + cam_dir * 3.5 - side * 2.5 + Z * 0.8, 90, 4.0)
    area("Rim", Vector(target) - cam_dir * 1.2 + side * 1.5 + Z * 2.6, 160, 2.0)
    bpy.ops.object.camera_add(location=Vector(target) + cam_dir * 4.6)
    cam = bpy.context.object
    cam.data.lens = 50
    cam.data.sensor_fit = "VERTICAL"
    cam.data.sensor_height = height * cam.data.lens / 4.6
    cam.rotation_euler = (-cam_dir).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    bpy.context.view_layer.update()  # the camera's world matrix, before projecting joints through it
    return cam


def render(slug, frames_only=None, out_dir=None):
    g = GUIDES[slug]
    body, rig = make_figure()
    poser = Poser(rig)
    eq = g["equipment"]
    props = {}
    if eq.startswith("barbell"):
        props["Barbell"] = barbell()
    if eq == "dumbbells":
        props["Dumbbell.L"], props["Dumbbell.R"] = dumbbell(), dumbbell()
    if eq.endswith("bench"):
        props["Bench"] = bench()
    fn, phases = MOVES[g["move"]]
    ks = timeline(phases)
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end = 0, len(ks) - 1
    cy, cz, ch = g["cam"]
    cam = stage(g["view"], (0, cy, cz), ch)
    frames33 = []
    for i, k in enumerate(ks):
        p = fn(poser, k, eq)
        M = poser.pose(p)
        poser.key(M, i)
        for name, m in p["props"].items():
            o = props[name]
            o.matrix_world = m
            o.keyframe_insert("location", frame=i)
            o.keyframe_insert("rotation_euler", frame=i)
        frames33.append(landmarks(poser, M, cam, near="l" if g["view"] == "side" else None))

    out = out_dir or os.path.join(ROOT, "public", "guides")
    tmp = os.path.join(ROOT, "guides", "out", slug)
    os.makedirs(tmp, exist_ok=True)
    os.makedirs(out, exist_ok=True)
    os.makedirs(os.path.join(ROOT, "guides", "landmarks"), exist_ok=True)
    with open(os.path.join(ROOT, "guides", "landmarks", f"{slug}.json"), "w") as f:
        json.dump({"clip": slug, "title": g["title"], "fps": FPS, "width": SIZE, "height": SIZE, "model": "lite", "delegate": "CPU",
                   "ms": 0, "people": 1, "frames": frames33}, f, separators=(",", ":"))
    frames = frames_only if frames_only is not None else range(len(ks))
    for i in frames:
        scene.frame_set(i)
        scene.render.filepath = os.path.join(tmp, f"{i:04d}.png")
        bpy.ops.render.render(write_still=True)
    if frames_only is None:
        frames_in = os.path.join(tmp, "%04d.png")
        # What the app shows: an animated WebP that loops forever like a GIF (an image, so iOS plays it in Low Power
        # Mode too, with nothing to tap), about 300 KB; and the first frame, shown instead under Reduce Motion.
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-framerate", str(FPS), "-i", frames_in, "-c:v", "libwebp_anim",
                        "-quality", "88", "-compression_level", "6", "-preset", "picture", "-loop", "0", "-an",
                        os.path.join(out, f"{slug}.webp")], check=True)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", os.path.join(tmp, "0000.png"), "-q:v", "4",
                        os.path.join(out, f"{slug}.jpg")], check=True)
        # The same frames as a video, for checking them with MediaPipe in a browser (e2e/guides.spec.ts). Not shipped.
        video_dir = os.path.join(ROOT, "guides", "video")
        os.makedirs(video_dir, exist_ok=True)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-framerate", str(FPS), "-i", frames_in, "-c:v", "libx264",
                        "-preset", "veryslow", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an",
                        os.path.join(video_dir, f"{slug}.mp4")], check=True)

if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    only = None
    out_dir = None
    if "--frames" in argv:
        i = argv.index("--frames")
        only = [int(x) for x in argv[i + 1].split(",")]
        del argv[i:i + 2]
    if "--out" in argv:
        i = argv.index("--out")
        out_dir = argv[i + 1]
        del argv[i:i + 2]
    for slug in argv or list(GUIDES):
        render(slug, only, out_dir)
