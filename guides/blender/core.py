"""The figure, posing, camera, render and landmark export behind Forma's guides (guides.py runs them).

A pose is a dict of joint-level instructions, worked out fresh for every frame and keyed:
  torso      4×4 rigid transform for the pelvis and spine (see moves.torso and friends)
  flex       spine flexion in radians, spread over the three spine bones (forward +; flex_w sets the shares)
  side       spine side bend in radians (toward the figure's right +)
  neck       neck pitch in radians (down +)
  shrug      shoulder-blade elevation in radians
  feet       per side: {"ankle": point, "rot": world rotation} for a planted foot, or {"follow": radians} for a foot
             carried by the shin (hanging, kicking), pointed by that much
  knee_hint  per side: the way the knee bends
  hands      per side: {"wrist", "fingers", "palm"} (+ optional "elbow", "grip")
  elbow_hint per side: the way the elbow bends
  grip       default finger curl in radians (0 open hand, ~1.3 a fist round a handle)
  props      {object name: world matrix} for equipment that moves
  cables     [(from, to)] straight cables, redrawn every frame; (from, to, radius) a band; (from, to, radius, "frame") a
             moving lever arm of a machine
"""

import json
import math
import os
import subprocess

import bpy
from mathutils import Matrix, Quaternion, Vector

from bl_ext.blender_org.mpfb.services.humanservice import HumanService
from bl_ext.blender_org.mpfb.services.targetservice import TargetService

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
FPS = 30
SIZE = 720
SAMPLES = 32  # EEVEE: 64 takes 2.2 s a frame, 16 shows grain in the floor shadow

X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
FWD = -Y  # the figure faces -Y; its left side is +X
SIDES = (("l", 1), ("r", -1))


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


def rad(d):
    return math.radians(d)


def material(name, rgb, rough=0.5, metal=0.0, coat=0.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*rgb, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    if coat:
        p.inputs["Coat Weight"].default_value = coat
    return m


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


class Poser:
    """Poses the game_engine rig from joint positions: rigid torso with a bending spine, two-bone IK limbs, swing-only
    bone aiming, hands set by finger and palm direction."""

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
    def about(point, q, m):
        """m rotated by quaternion q about `point`."""
        return Matrix.Translation(point) @ q.to_matrix().to_4x4() @ Matrix.Translation(-point) @ m

    @staticmethod
    def ik(a, c, l1, l2, hint):
        """Middle joint of a two-bone chain from a to c, bending toward `hint`."""
        d_vec = c - a
        d = max(1e-4, min(d_vec.length, (l1 + l2) * 0.9995))
        u = d_vec.normalized()
        v = hint - u * hint.dot(u)
        if v.length < 1e-3:  # hint along the limb: bend toward any perpendicular rather than divide by zero
            v = Z.cross(u) if abs(u.z) < 0.9 else X.cross(u)
        v = v.normalized()
        cos_a = max(-1.0, min(1.0, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)))
        sin_a = math.sqrt(max(0.0, 1 - cos_a * cos_a))
        return a + (u * cos_a + v * sin_a) * l1

    def shoulder(self, M, s):
        return (M[f"clavicle_{s}"] @ self.rest[f"clavicle_{s}"].inverted() @ self.rest[f"upperarm_{s}"]).translation

    def hip(self, M, s):
        return (M["pelvis"] @ self.rest["pelvis"].inverted() @ self.rest[f"thigh_{s}"]).translation

    def trunk(self, p):
        """Pelvis, spine, clavicles, neck and head (everything above the limbs) for pose p."""
        M = {"Root": self.rest["Root"].copy()}
        T = p["torso"]
        R = T.to_3x3()
        lat, fwd = R @ X, R @ FWD
        M["pelvis"] = T @ self.rest["pelvis"]
        flex, side = p.get("flex", 0.0), p.get("side", 0.0)
        prev = M["pelvis"]
        for n, w in zip(("spine_01", "spine_02", "spine_03"), p.get("flex_w", (0.3, 0.35, 0.35))):
            m = self.carried(n, prev)
            M[n] = self.about(m.translation.copy(), Quaternion(lat, flex * w) @ Quaternion(fwd, side * w), m)
            prev = M[n]
        shrug = p.get("shrug", 0.0)
        for s, sgn in SIDES:
            m = self.carried(f"clavicle_{s}", M["spine_03"])
            M[f"clavicle_{s}"] = self.about(m.translation.copy(), Quaternion(fwd, shrug * sgn), m)
        m = self.carried("neck_01", M["spine_03"])
        M["neck_01"] = self.about(m.translation.copy(), Quaternion(lat, p.get("neck", 0.0)), m)
        M["head"] = self.carried("head", M["neck_01"])
        return M

    def pose(self, p):
        M = self.trunk(p)
        grip = p.get("grip", 1.2)
        for s, sgn in SIDES:
            # Legs: hip carried by the pelvis, ankle on its target, knee by IK; the foot planted or carried by the shin.
            hip = self.hip(M, s)
            foot = p["feet"][s]
            ankle = foot["ankle"]
            knee = self.ik(hip, ankle, self.len[f"thigh_{s}"], self.len[f"calf_{s}"], p["knee_hint"][s])
            M[f"thigh_{s}"] = self.aimed(f"thigh_{s}", hip, knee - hip)
            M[f"calf_{s}"] = self.aimed(f"calf_{s}", knee, ankle - knee)
            if "follow" in foot:
                m = self.carried(f"foot_{s}", M[f"calf_{s}"])
                lat = M[f"calf_{s}"].to_3x3() @ self.rest[f"calf_{s}"].to_3x3().inverted() @ X
                M[f"foot_{s}"] = self.about(ankle, Quaternion(lat, foot["follow"]), m)
            else:
                M[f"foot_{s}"] = Matrix.Translation(ankle) @ foot["rot"].to_matrix().to_4x4() @ Matrix.Translation(-self.head0[f"foot_{s}"]) @ self.rest[f"foot_{s}"]
            M[f"ball_{s}"] = self.carried(f"ball_{s}", M[f"foot_{s}"])

            # Arms: shoulder carried by the clavicle, wrist on the grip, elbow by IK (or given), hand by fingers + palm.
            sh = self.shoulder(M, s)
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
            # Rotating about pinky→index's opposite curls each finger toward the palm, on either hand.
            curl = hand.get("grip", grip)
            axis = ((M[f"hand_{s}"] @ self.rest[f"hand_{s}"].inverted()).to_3x3() @ (self.head0[f"pinky_01_{s}"] - self.head0[f"index_01_{s}"])).normalized()
            for f in ("index", "middle", "ring", "pinky", "thumb"):
                prev = M[f"hand_{s}"]
                amount = curl * (0.45 if f == "thumb" else 1.0)
                for i in (1, 2, 3):
                    n = f"{f}_0{i}_{s}"
                    m = self.carried(n, prev)
                    M[n] = self.about(m.translation.copy(), Quaternion(axis, amount * (0.55 if i == 1 else 0.8)), m)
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
VIEWS = {"side": X, "front": -Y}  # direction from the figure toward the camera


def cyclorama(cam_dir, side):
    """A studio backdrop: floor curving up into a wall behind the figure, so there's no horizon line."""
    away = -cam_dir
    prof = [(-8.0, 0.0), (1.6, 0.0)]
    r = 1.6
    for i in range(1, 17):
        a = math.pi / 2 * i / 16
        prof.append((1.6 + r * math.sin(a), r - r * math.cos(a)))
    prof.append((1.6 + r, 8.0))
    verts, faces = [], []
    for w in (-10.0, 10.0):
        for d, z in prof:
            verts.append(tuple(away * d + side * w + Z * z))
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


def stage(cam):
    """cam: {"at": aim point, "from": direction toward the camera (a VIEWS name or a vector), "height": frame height in
    metres at the aim point}. Camera 4.6 m away with a 50 mm lens, like a phone a few metres off."""
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = SAMPLES
    scene.render.resolution_x = scene.render.resolution_y = SIZE
    scene.render.fps = FPS
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Base Contrast"
    world = bpy.data.worlds.new("World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (*BG, 1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.6
    scene.world = world
    target = Vector(cam["at"])
    look = VIEWS[cam["from"]] if isinstance(cam["from"], str) else Vector(cam["from"]).normalized()
    flat = Vector((look.x, look.y, 0)).normalized()
    side = Z.cross(flat).normalized()
    cyclorama(flat, side)

    def area(name, loc, energy, size):
        bpy.ops.object.light_add(type="AREA", location=loc)
        light = bpy.context.object
        light.name = name
        light.data.energy = energy
        light.data.size = size
        light.rotation_euler = (target - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        return light
    # Soft studio light: a big key above the camera side, a fill, and a rim from behind.
    area("Key", target + flat * 3.0 + side * 2.0 + Z * 2.8, 320, 3.5)
    area("Fill", target + flat * 3.5 - side * 2.5 + Z * 0.8, 90, 4.0)
    area("Rim", target - flat * 1.2 + side * 1.5 + Z * 2.6, 160, 2.0)
    dist = 4.6
    bpy.ops.object.camera_add(location=target + look * dist)
    cam_o = bpy.context.object
    cam_o.data.lens = 50
    cam_o.data.sensor_fit = "VERTICAL"
    cam_o.data.sensor_height = cam["height"] * cam_o.data.lens / dist
    cam_o.rotation_euler = (-look).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_o
    bpy.context.view_layer.update()  # the camera's world matrix, before projecting joints through it
    near = "l" if look.x > 0.5 else "r" if look.x < -0.5 else None
    return cam_o, near


def rod_matrix(a, b, radius):
    """World matrix for a unit cylinder (radius 1, depth 1, along Z) stretched from a to b."""
    d = b - a
    q = Z.rotation_difference(d.normalized()) if d.length > 1e-6 else Quaternion()
    return Matrix.Translation((a + b) / 2) @ q.to_matrix().to_4x4() @ Matrix.Diagonal((radius, radius, max(d.length, 1e-4), 1))


def timeline(phases):
    """Per frame (k, t): k the movement 0→1→0 with holds at each end, t the phase 0..1 of the loop. The frame after the
    last equals frame 0, so the loop has no jump."""
    hold0, down, hold1, up, hold2 = phases
    total = sum(phases)
    n = round(total * FPS)
    out = []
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
        out.append((k, i / n))
    return out


def render(slug, guide, move, phases, frames_only=None, out_dir=None, check_only=False, resume=False):
    """Poses every frame, writes the landmarks, renders, and encodes the guide (see guides.py for the outputs)."""
    body, rig = make_figure()
    poser = Poser(rig)
    props = guide["kit"]() if guide.get("kit") else {}
    cam, near = stage(guide["cam"])
    ks = timeline(phases)
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end = 0, len(ks) - 1
    cable_mat = material("Cable", (0.05, 0.05, 0.055), rough=0.5)
    cables = []
    frames33 = []
    for i, (k, t) in enumerate(ks):
        p = move(poser, k, t)
        M = poser.pose(p)
        poser.key(M, i)
        for name, m in p.get("props", {}).items():
            o = props[name]
            o.matrix_world = m
            o.keyframe_insert("location", frame=i)
            o.keyframe_insert("rotation_euler", frame=i)
        for j, cable in enumerate(p.get("cables", [])):
            a, b = cable[0], cable[1]
            if j == len(cables):
                bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=1, depth=1)
                c = bpy.context.object
                c.name = f"Cable{j}"
                kind = cable[3] if len(cable) > 3 else "band" if len(cable) > 2 else "cable"
                c.data.materials.append({"cable": cable_mat, "band": material("Band", (0.02, 0.07, 0.16), rough=0.6),
                                         "frame": material("Frame", (0.035, 0.035, 0.04), rough=0.45, metal=0.6),
                                         "strap": material("Strap", (0.03, 0.03, 0.035), rough=0.75)}[kind])
                cables.append(c)
            c = cables[j]
            c.matrix_world = rod_matrix(a, b, cable[2] if len(cable) > 2 else 0.004)
            for path in ("location", "rotation_euler", "scale"):
                c.keyframe_insert(path, frame=i)
        frames33.append(landmarks(poser, M, cam, near))

    os.makedirs(os.path.join(ROOT, "guides", "landmarks"), exist_ok=True)
    with open(os.path.join(ROOT, "guides", "landmarks", f"{slug}.json"), "w") as f:
        json.dump({"clip": slug, "title": guide["title"], "fps": FPS, "width": SIZE, "height": SIZE, "model": "lite", "delegate": "CPU",
                   "ms": 0, "people": 1, "frameM": guide["cam"]["height"], "frames": frames33}, f, separators=(",", ":"))
    if check_only:
        return
    out = out_dir or os.path.join(ROOT, "public", "guides")
    tmp = os.path.join(ROOT, "guides", "out", slug if SIZE == 720 else f"{slug}-preview")  # previews never mix into renders
    os.makedirs(tmp, exist_ok=True)
    os.makedirs(out, exist_ok=True)
    frames = frames_only if frames_only is not None else range(len(ks))
    for i in frames:
        path = os.path.join(tmp, f"{i:04d}.png")
        if resume and os.path.exists(path):  # --resume: keep frames an interrupted render already wrote
            continue
        scene.frame_set(i)
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
    if frames_only is None:
        frames_in = os.path.join(tmp, "%04d.png")
        # What the app shows: an animated WebP that loops forever like a GIF (an image, so iOS plays it in Low Power
        # Mode too, with nothing to tap), about 300 KB; and the first frame, shown instead under Reduce Motion.
        # Quality steps down until the file fits 350 KB (long or busy loops need it; 70 still looks clean).
        for quality in ("88", "82", "76", "70"):
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-framerate", str(FPS), "-i", frames_in, "-c:v",
                            "libwebp_anim", "-quality", quality, "-compression_level", "6", "-preset", "picture",
                            "-loop", "0", "-an", os.path.join(out, f"{slug}.webp")], check=True)
            if os.path.getsize(os.path.join(out, f"{slug}.webp")) <= 350 * 1024:
                break
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", os.path.join(tmp, "0000.png"), "-q:v", "4",
                        os.path.join(out, f"{slug}.jpg")], check=True)
        # The same frames as a video, for checking them with MediaPipe in a browser (e2e/guides.spec.ts). Not shipped.
        video_dir = os.path.join(ROOT, "guides", "video")
        os.makedirs(video_dir, exist_ok=True)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-framerate", str(FPS), "-i", frames_in, "-c:v", "libx264",
                        "-preset", "veryslow", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an",
                        os.path.join(video_dir, f"{slug}.mp4")], check=True)
