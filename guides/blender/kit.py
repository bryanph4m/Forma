"""Equipment for the guides, built from primitives (nothing modelled or downloaded). Builders return objects at their
place in the scene; movable ones (bars, dumbbells, handles) are built at the origin and posed per frame by the move."""

import math

import bpy
from mathutils import Vector

from core import X, Y, Z, material


def steel():
    return material("Steel", (0.32, 0.32, 0.33), rough=0.3, metal=1.0)


def rubber():
    return material("Rubber", (0.06, 0.06, 0.065), rough=0.8)


def frame():
    return material("Frame", (0.035, 0.035, 0.04), rough=0.45, metal=0.6)


def pad():
    return material("Pad", (0.09, 0.09, 0.1), rough=0.65)


def wood():
    return material("Wood", (0.30, 0.22, 0.15), rough=0.7)


def _done(o, mat, smooth=True):
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    o.data.materials.append(mat)
    if smooth:
        bpy.ops.object.shade_smooth()
    return o


def cyl(radius, length, mat, axis="X", at=(0, 0, 0), verts=48):
    """A cylinder along axis X, Y or Z, centred on `at`."""
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=length, location=at)
    o = bpy.context.object
    o.rotation_euler = {"X": (0, math.pi / 2, 0), "Y": (math.pi / 2, 0, 0), "Z": (0, 0, 0)}[axis]
    return _done(o, mat)


def rod(a, b, radius, mat, verts=24):
    """A cylinder from point a to point b."""
    a, b = Vector(a), Vector(b)
    d = b - a
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=d.length, location=(a + b) / 2)
    o = bpy.context.object
    o.rotation_euler = Z.rotation_difference(d.normalized()).to_euler()
    return _done(o, mat)


def box(size, at, mat, bevel=0.0, tilt=None):
    """A box of size (x, y, z) centred on `at`; tilt = (axis, radians) rotates it about its centre."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=at)
    o = bpy.context.object
    o.scale = size
    if tilt:
        o.rotation_euler = {"X": (tilt[1], 0, 0), "Y": (0, tilt[1], 0), "Z": (0, 0, tilt[1])}[tilt[0]]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if bevel:
        m = o.modifiers.new("Round", "BEVEL")
        m.width, m.segments = bevel, 3
    o.data.materials.append(mat)
    return o


def sphere(radius, at, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=40, ring_count=20, radius=radius, location=at)
    return _done(bpy.context.object, mat)


def join(name, parts):
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    o = bpy.context.object
    o.name = name
    return o


# ---------------------------------------------------------------- free weights (built at the origin)

def barbell(plate_d=0.30, name="Barbell"):
    """Olympic bar along X, centred on the origin, one plate a side (0.45 m is a full-size bumper)."""
    parts = [cyl(0.014, 2.2, steel())]
    for s in (-1, 1):
        parts.append(cyl(0.025, 0.40, steel(), at=(s * 0.88, 0, 0)))
        parts.append(cyl(0.032, 0.03, steel(), at=(s * 0.665, 0, 0)))
        parts.append(cyl(plate_d / 2, 0.06, rubber(), at=(s * 0.72, 0, 0), verts=64))
    return join(name, parts)


def dumbbell(name="Dumbbell", head=0.055):
    """Round dumbbell along X, handle centred on the origin."""
    parts = [cyl(0.016, 0.15, steel())]
    for s in (-1, 1):
        parts.append(cyl(head, 0.075, rubber(), at=(s * 0.112, 0, 0), verts=40))
    return join(name, parts)


def ez_bar(name="EZ"):
    """An EZ curl bar along X: the shaft zig-zags where the hands go (an angled grip), one small plate a side."""
    pts = [(-0.36, 0, 0), (-0.21, 0, 0), (-0.15, 0.03, 0), (-0.09, 0, 0), (0.09, 0, 0), (0.15, 0.03, 0), (0.21, 0, 0), (0.36, 0, 0)]
    parts = [rod(a, b, 0.014, steel()) for a, b in zip(pts, pts[1:])]
    parts += [sphere(0.0145, p, steel()) for p in pts[1:-1]]
    for s in (-1, 1):
        parts.append(cyl(0.025, 0.22, steel(), at=(s * 0.47, 0, 0)))
        parts.append(cyl(0.032, 0.03, steel(), at=(s * 0.37, 0, 0)))
        parts.append(cyl(0.13, 0.04, rubber(), at=(s * 0.41, 0, 0), verts=64))
    return join(name, parts)


def hex_dumbbell(name="Dumbbell", head=0.06):
    """A dumbbell with six-sided heads (a hex dumbbell), handle along X."""
    parts = [cyl(0.016, 0.15, steel())]
    for s in (-1, 1):
        parts.append(cyl(head, 0.075, rubber(), at=(s * 0.112, 0, 0), verts=6))
    return join(name, parts)


def decline_bench(pelvis, angle, back=0.115):
    """A decline bench under a body lying head-down `angle` radians with its pelvis at `pelvis` (spine `back` m above the
    pad), with a padded roller over the ankles at the high end."""
    p = Vector(pelvis)
    along = Vector((0, math.cos(angle), -math.sin(angle)))  # toward the head, downhill
    normal = Vector((0, math.sin(angle), math.cos(angle)))
    c = p + along * 0.30 - normal * (back + 0.035)
    parts = [box((0.28, 1.30, 0.07), tuple(c), pad(), 0.025, tilt=("X", -angle))]
    for d in (-0.45, 0.52):
        q = c + along * d - normal * 0.04
        parts.append(box((0.06, 0.06, q.z), (0, q.y, q.z / 2), steel()))
        parts.append(box((0.42, 0.06, 0.04), (0, q.y, 0.02), steel()))
    knee = p - along * 0.62
    parts.append(cyl(0.05, 0.42, pad(), at=(0, knee.y - 0.05, 0.42)))
    parts.append(box((0.05, 0.05, 0.42), (0, knee.y - 0.05, 0.21), steel()))
    parts.append(rod((0, knee.y - 0.05, 0.30), (0, c.y - along.y * 0.45, 0.30), 0.02, steel()))
    return join("Bench", parts)


def trap_bar(name="Trap"):
    """A trap (hex) bar centred on the origin: a hexagonal frame around the lifter, handles along Y at x = ±0.29, sleeves
    along X with one plate a side."""
    r = 0.42
    pts = [(r * math.cos(math.radians(a)), 0.8 * r * math.sin(math.radians(a)), 0) for a in range(0, 360, 60)]
    parts = [rod(a, b, 0.016, steel()) for a, b in zip(pts, pts[1:] + pts[:1])]
    parts += [sphere(0.017, p, steel()) for p in pts]
    for s in (-1, 1):
        parts.append(cyl(0.017, 0.22, steel(), axis="Y", at=(s * 0.29, 0, 0)))
        parts.append(rod((s * 0.29, -0.11, 0), (s * 0.21, -0.29, 0), 0.016, steel()))
        parts.append(rod((s * 0.29, 0.11, 0), (s * 0.21, 0.29, 0), 0.016, steel()))
        parts.append(cyl(0.025, 0.32, steel(), at=(s * 0.60, 0, 0)))
        parts.append(cyl(0.225, 0.06, rubber(), at=(s * 0.56, 0, 0), verts=64))
    return join(name, parts)


def rack(pin_z, y=0.0, half=0.62):
    """A power rack's front uprights at x = ±half with safety pins at `pin_z` running front to back."""
    parts = []
    for s in (-1, 1):
        for dy in (-0.30, 0.45):
            parts.append(box((0.07, 0.07, 2.2), (s * half, y + dy, 1.1), frame()))
        parts.append(cyl(0.016, 0.85, steel(), axis="Y", at=(s * (half - 0.02), y + 0.07, pin_z)))
        parts.append(box((0.09, 0.95, 0.05), (s * half, y + 0.07, 0.025), frame()))
    return join("Rack", parts)


def ring(name="Ring"):
    """A gymnastics ring in the YZ plane (seen face-on from the side), its bottom grip at the origin."""
    bpy.ops.mesh.primitive_torus_add(major_radius=0.09, minor_radius=0.014, major_segments=48, minor_segments=12,
                                     location=(0, 0, 0.09), rotation=(0, math.pi / 2, 0))
    o = bpy.context.object
    o.name = name
    return _done(o, wood())


def assist_frame(knee_y, height, half=0.40):
    """The static part of an assisted pull-up/dip machine: two uprights beside the kneeling pad's track."""
    parts = []
    for s in (-1, 1):
        parts.append(box((0.07, 0.07, height), (s * half, knee_y + 0.25, height / 2), frame()))
        parts.append(box((0.09, 0.6, 0.05), (s * half, knee_y + 0.25, 0.025), frame()))
    parts += stack_parts(0, knee_y + 0.55, min(height, 1.9))
    return join("Assist", parts)


def landmine_bar(name="Landmine", length=2.0, plate_d=0.40):
    """A barbell along +X from its pivot (the origin), loaded only at the far end."""
    return join(name, [cyl(0.014, length - 0.35, steel(), at=((length - 0.35) / 2, 0, 0)),
                       cyl(0.025, 0.40, steel(), at=(length - 0.20, 0, 0)),
                       cyl(0.032, 0.03, steel(), at=(length - 0.42, 0, 0)),
                       cyl(plate_d / 2, 0.06, rubber(), at=(length - 0.36, 0, 0), verts=64)])


def landmine_base(at=(0, 0, 0)):
    x, y, z = at
    return join("Pivot", [box((0.30, 0.30, 0.04), (x, y, 0.02), frame()), cyl(0.04, 0.12, steel(), axis="Z", at=(x, y, 0.08))])


def sandbag(name="Sandbag"):
    """A canvas sandbag: a soft cylinder along X with rounded ends, centred on the origin."""
    canvas = material("Canvas", (0.16, 0.15, 0.10), rough=0.9)
    return join(name, [cyl(0.13, 0.42, canvas, verts=40)] + [sphere(0.13, (s * 0.21, 0, 0), canvas) for s in (-1, 1)])


def kettlebell(name="Kettlebell"):
    """Bell below the origin, handle (along X) through it."""
    parts = [sphere(0.1, (0, 0, -0.14), rubber()), cyl(0.014, 0.14, steel())]
    for s in (-1, 1):
        parts.append(rod((s * 0.07, 0, 0), (s * 0.075, 0, -0.07), 0.014, steel()))
    return join(name, parts)


def plate(diameter=0.45, name="Plate"):
    """A weight plate in the XZ plane (its face toward -Y), centred on the origin, with a grip hole."""
    return join(name, [cyl(diameter / 2, 0.05, rubber(), axis="Y", verts=64), cyl(0.03, 0.052, steel(), axis="Y")])


def handle(kind="d", name="Handle"):
    """A cable attachment centred on the origin: "d" a D-handle (grip along X), "bar" a short straight bar, "v" a V-bar,
    "rope"."""
    if kind == "bar":
        parts = [cyl(0.014, 0.5, steel())]
    elif kind == "v":  # a V-bar: two short grips sloping down and out from the cable's hook
        parts = [rod((-0.07, 0, -0.04), (0, 0, 0.05), 0.014, steel()), rod((0.07, 0, -0.04), (0, 0, 0.05), 0.014, steel())]
    elif kind == "rope":
        parts = [rod((-0.15, 0, -0.18), (0, 0, 0), 0.015, rubber()), rod((0.15, 0, -0.18), (0, 0, 0), 0.015, rubber())]
    else:
        parts = [cyl(0.016, 0.12, rubber()), rod((-0.07, 0, 0), (0, 0, 0.09), 0.006, steel()), rod((0.07, 0, 0), (0, 0, 0.09), 0.006, steel())]
    return join(name, parts)


# ---------------------------------------------------------------- stations (built in place)

def bench(top=0.44, length=1.2, y0=0.0, incline=0.0):
    """Flat bench along +Y from y0 (padded top `top` m high); `incline` tilts the back pad up toward +Y (radians)."""
    parts = []
    if incline:
        seat = 0.45
        parts.append(box((0.28, seat, 0.07), (0, y0 + seat / 2, top - 0.035), pad(), 0.025))
        back = length - seat
        c, s = math.cos(incline), math.sin(incline)
        parts.append(box((0.28, back, 0.07), (0, y0 + seat + c * back / 2, top - 0.035 + s * back / 2), pad(), 0.025, tilt=("X", incline)))
        foot = y0 + seat + c * back * 0.6
        parts.append(rod((0, y0 + seat, top - 0.07), (0, foot, 0.02), 0.03, frame()))
        parts.append(box((0.42, 0.06, 0.04), (0, foot, 0.02), steel()))
    else:
        parts.append(box((0.28, length, 0.07), (0, y0 + length / 2, top - 0.035), pad(), 0.025))
    for y in (y0 + 0.12,) if incline else (y0 + 0.12, y0 + length - 0.12):
        parts.append(box((0.06, 0.06, top - 0.07), (0, y, (top - 0.07) / 2), steel()))
        parts.append(box((0.42, 0.06, 0.04), (0, y, 0.02), steel()))
    return join("Bench", parts)


def pullup_station(height=2.3, back=0.55, half=0.62):
    """A pull-up bar along X at `height` (y = 0), held by uprights `back` m behind it so a side view stays clear."""
    parts = [cyl(0.016, 2 * half + 0.1, steel(), at=(0, 0, height))]
    for s in (-1, 1):
        parts.append(box((0.07, 0.07, height + 0.1), (s * half, back, (height + 0.1) / 2), frame()))
        parts.append(box((0.07, back + 0.05, 0.07), (s * half, back / 2, height + 0.06), frame()))
        parts.append(box((0.09, 0.9, 0.05), (s * half, back, 0.025), frame()))
    return join("Station", parts)


def dip_station(height=1.15, half=0.27, length=0.9):
    """Two parallel bars along Y at x = ±half, `height` m up, on posts at their ends."""
    parts = []
    for s in (-1, 1):
        parts.append(cyl(0.02, length, steel(), axis="Y", at=(s * half, 0, height)))
        for y in (-length / 2 + 0.05, length / 2 - 0.05):
            parts.append(box((0.06, 0.06, height), (s * half, y, height / 2), frame()))
        parts.append(box((0.08, length + 0.2, 0.04), (s * half, 0, 0.02), frame()))
    return join("Dip bars", parts)


def step_box(height=0.45, at=(0, -0.45, 0), size=(0.6, 0.45)):
    return box((size[0], size[1], height), (at[0], at[1], height / 2), wood(), 0.01)


def smith(bar_y=0.0, half=0.62, height=2.3, name="Smith"):
    """A Smith machine: guide rods at x = ±half through the bar's line, posts and a top beam behind them (+Y)."""
    parts = [box((2 * half + 0.36, 0.08, 0.08), (0, bar_y + 0.35, height), frame())]
    for s in (-1, 1):
        parts.append(cyl(0.018, height, steel(), axis="Z", at=(s * half, bar_y, height / 2)))
        parts.append(box((0.08, 0.08, height + 0.04), (s * (half + 0.14), bar_y + 0.35, (height + 0.04) / 2), frame()))
        parts.append(box((0.10, 0.9, 0.05), (s * (half + 0.14), bar_y + 0.1, 0.025), frame()))
        parts.append(box((0.30, 0.40, 0.06), (s * (half + 0.03), bar_y + 0.17, height), frame()))
    return join(name, parts)


def platforms(height=0.25, half=0.22, rail=None):
    """Two raised foot platforms either side of the middle (a belt squat), and a hand rail (y, z) in front."""
    parts = [box((0.34, 0.5, height), (s * half, 0.0, height / 2), frame(), 0.01) for s in (-1, 1)]
    if rail:
        y, z = rail
        parts.append(cyl(0.018, 0.8, steel(), at=(0, y, z)))
        parts += [box((0.06, 0.06, z), (s * 0.40, y, z / 2), frame()) for s in (-1, 1)]
    return join("Platforms", parts)


def wall(y=0.12, height=2.4, width=2.4):
    """A wall behind the figure (at +y), seen edge-on from the side."""
    return box((width, 0.12, height), (0, y + 0.06, height / 2), material("Wall", (0.22, 0.22, 0.23), rough=0.9))


def cable_tower(at, pulley_z, name="Tower"):
    """A cable column at `at` (x, y) with its pulley at height `pulley_z`. Returns (object, pulley point)."""
    x, y = at
    toward = Vector((-x, -y, 0)).normalized() * 0.1  # the pulley sits on the column's side facing the figure
    pulley = Vector((x, y, pulley_z)) + toward
    parts = [box((0.14, 0.14, 2.3), (x, y, 1.15), frame()), box((0.5, 0.5, 0.05), (x, y, 0.025), frame()),
             cyl(0.045, 0.03, steel(), axis="X" if abs(toward.y) > abs(toward.x) else "Y", at=tuple(pulley))]
    return join(name, parts), pulley


def bench_across(y, top=0.44, length=1.2):
    """A flat bench lying across the figure (along X) at `y`, e.g. for the upper back in a hip thrust."""
    parts = [box((length, 0.28, 0.07), (0, y, top - 0.035), pad(), 0.025)]
    for x in (-length / 2 + 0.12, length / 2 - 0.12):
        parts.append(box((0.06, 0.06, top - 0.07), (x, y, (top - 0.07) / 2), steel()))
        parts.append(box((0.06, 0.42, 0.04), (x, y, 0.02), steel()))
    return join("Bench", parts)


def preacher_bench(seat_y, seat_z, pad_center, pad_angle):
    """A preacher bench: a seat at (seat_y, seat_z) and an arm pad centred on `pad_center`, sloping down toward -Y at
    `pad_angle` radians below horizontal."""
    parts = [box((0.34, 0.34, 0.06), (0, seat_y, seat_z - 0.03), pad(), 0.02),
             box((0.06, 0.06, seat_z - 0.06), (0, seat_y, (seat_z - 0.06) / 2), steel()),
             box((0.5, 0.06, 0.04), (0, seat_y, 0.02), steel()),
             box((0.48, 0.36, 0.06), tuple(pad_center), pad(), 0.02, tilt=("X", pad_angle))]
    c = Vector(pad_center)
    parts.append(rod((0, c.y + 0.05, c.z - 0.1), (0, seat_y - 0.05, 0.03), 0.025, steel()))
    return join("Preacher", parts)


def knee_pad_roller(knee_y, ankle_y):
    """A kneeling pad and a padded roller over the ankles (Nordic curl)."""
    parts = [box((0.5, 0.5, 0.04), (0, (knee_y + ankle_y) / 2, 0.02), pad(), 0.015),
             cyl(0.05, 0.42, pad(), axis="X", at=(0, ankle_y + 0.02, 0.17)),
             box((0.05, 0.05, 0.15), (0.26, ankle_y + 0.02, 0.1), steel()),
             box((0.05, 0.05, 0.15), (-0.26, ankle_y + 0.02, 0.1), steel())]
    return join("Nordic pad", parts)


def ab_wheel(name="Wheel"):
    """An ab wheel along X, centred on its axle."""
    return join(name, [cyl(0.09, 0.07, rubber(), verts=48), cyl(0.016, 0.34, steel())])


# ---------------------------------------------------------------- machines (static parts; moving pads are posed per frame)

def seat_parts(y, z, size=(0.42, 0.40)):
    return [box((size[0], size[1], 0.07), (0, y, z - 0.035), pad(), 0.02),
            box((0.07, 0.07, z - 0.07), (0, y, (z - 0.07) / 2), frame()), box((0.55, 0.5, 0.04), (0, y, 0.02), frame())]


def back_parts(base_y, base_z, tilt, length=0.62, width=0.40):
    """A backrest rising from (base_y, base_z), leaning back (toward +Y) `tilt` radians from vertical."""
    c = (0, base_y + 0.05 + math.sin(tilt) * length / 2, base_z + math.cos(tilt) * length / 2)
    return [box((width, 0.07, length), c, pad(), 0.02, tilt=("X", -tilt)),
            rod((0, base_y + 0.12, base_z), (0, base_y + 0.25, 0.03), 0.03, frame())]


def stack_parts(x, y, height=2.0):
    """A weight stack: two guide rods, a top plate and a pile of plates."""
    parts = [box((0.05, 0.05, height), (x - 0.18, y, height / 2), frame()), box((0.05, 0.05, height), (x + 0.18, y, height / 2), frame()),
             box((0.46, 0.14, 0.05), (x, y, height), frame()), box((0.55, 0.35, 0.04), (x, y, 0.02), frame())]
    parts += [box((0.30, 0.10, 0.034), (x, y, 0.08 + i * 0.04), steel()) for i in range(12)]
    return parts


def machine(name, parts):
    return join(name, parts)


def pad_roller(name="Pad", width=0.36, r=0.055):
    """A padded roller along X, centred on the origin (moved per frame)."""
    return join(name, [cyl(r, width, pad(), verts=32)])


def flat_pad(name, size):
    """A flat pad (a box of `size`) centred on the origin, moved per frame."""
    return box(size, (0, 0, 0), pad(), 0.015)


def lat_bar(name="Handle"):
    """A wide lat-pulldown bar along X with its ends bent down."""
    parts = [cyl(0.014, 0.9, steel())]
    for s in (-1, 1):
        parts.append(rod((s * 0.45, 0, 0), (s * 0.60, 0, -0.08), 0.014, steel()))
    return join(name, parts)


def sled(name="Sled"):
    """The leg press carriage: a foot plate (facing -Y) on a frame, centred on the origin."""
    return join(name, [box((0.78, 0.05, 0.62), (0, 0, 0), material("Plate", (0.10, 0.10, 0.11), rough=0.5), 0.01),
                       box((0.9, 0.14, 0.08), (0, 0.09, -0.27), frame()), box((0.9, 0.14, 0.08), (0, 0.09, 0.27), frame())])
