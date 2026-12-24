"""Forma's guides: one movement per pattern (key poses over k = 0 → 1, the turn of the rep), plus the equipment and
camera for each exercise. A move is f(poser, k, t) → pose (see core.py); t is the phase of the loop, for movements that
aren't the same out and back (a thruster) or holds (breathing). All lengths in metres, the figure facing -Y."""

import math

from mathutils import Matrix, Quaternion, Vector

import kit
from core import FWD, SIDES, X, Y, Z, ease, lerp, rad

DOWN = -Z
BACK = Y


# ---------------------------------------------------------------- body helpers

def rotx(deg):
    return Quaternion(X, rad(deg))


def torso(poser, lean=0.0, move=(0, 0, 0), rot=None, pivot="pelvis"):
    """The rigid torso: turned by `rot` (default: leaned forward `lean` degrees) about a rest joint, then moved."""
    piv = poser.head0[pivot]
    q = rot if rot is not None else rotx(lean)
    return Matrix.Translation(Vector(move)) @ Matrix.Translation(piv) @ q.to_matrix().to_4x4() @ Matrix.Translation(-piv)


def torso_to(poser, joint, target, rot):
    """The torso turned by `rot` and moved so that rest joint `joint` (a bone head carried by the torso) lands on target."""
    piv = poser.head0["pelvis"]
    T0 = Matrix.Translation(piv) @ rot.to_matrix().to_4x4() @ Matrix.Translation(-piv)
    return Matrix.Translation(Vector(target) - T0 @ poser.head0[joint]) @ T0


def at(T, poser, joint):
    """Where rest joint `joint` (carried rigidly by the torso) is with torso transform T."""
    return T @ poser.head0[joint]


def stance(poser, width=0.14, toe_out=8, forward=0.0):
    """Feet planted `width` m either side of the middle, toes turned out, ankles at standing height."""
    a = poser.head0["foot_l"]
    return {s: {"ankle": Vector((sgn * width, a.y - forward, a.z)), "rot": Quaternion(Z, sgn * rad(toe_out))} for s, sgn in SIDES}


def planted(poser, s, ankle, toe_out=8, heel=0.0):
    """One planted foot with its ankle at `ankle`; heel > 0 lifts the heel by that many degrees (toes stay put only if
    the ankle is placed by on_toes)."""
    sgn = 1 if s == "l" else -1
    return {"ankle": Vector(ankle), "rot": Quaternion(Z, sgn * rad(toe_out)) @ rotx(heel)}


def on_toes(poser, s, ball, heel_deg, toe_out=8):
    """A foot on the ball of the foot at `ball`, heel lifted `heel_deg` degrees: returns the foot with its ankle."""
    sgn = 1 if s == "l" else -1
    q = Quaternion(Z, sgn * rad(toe_out)) @ rotx(heel_deg)
    d = poser.head0[f"ball_{s}"] - poser.head0[f"foot_{s}"]
    return {"ankle": Vector(ball) - q.to_matrix() @ d, "rot": q}


def ball_of(poser, s, width, toe_out=8, forward=0.0):
    """Where the ball of a planted foot is for stance(width, toe_out, forward)."""
    f = stance(poser, width, toe_out, forward)[s]
    return f["ankle"] + f["rot"].to_matrix() @ (poser.head0[f"ball_{s}"] - poser.head0[f"foot_{s}"])


def hanging_foot(ankle, point=0.4):
    return {"ankle": Vector(ankle), "follow": point}


PALM = 0.075, 0.028  # a handle in the fist sits this far along the fingers and off the palm from the wrist


def _fn(fingers, palm):
    f = fingers.normalized()
    return f, (palm - f * palm.dot(f)).normalized()


def wrist_for(grip, fingers, palm):
    """Where the wrist goes for the hand to hold `grip` with fingers and palm facing these ways."""
    f, n = _fn(fingers, palm)
    return Vector(grip) - f * PALM[0] - n * PALM[1]


def grip_at(wrist, fingers, palm):
    f, n = _fn(fingers, palm)
    return Vector(wrist) + f * PALM[0] + n * PALM[1]


def held(wrist, fingers, palm):
    """World matrix for something held in the fist (a dumbbell, a handle): its X axis across the palm, at the grip."""
    f, n = _fn(fingers, palm)
    a = f.cross(n)
    m = Matrix((a, f, n)).transposed().to_4x4()
    m.translation = grip_at(wrist, fingers, palm)
    return m


def hand(wrist, fingers, palm, **kw):
    return {"wrist": Vector(wrist), "fingers": Vector(fingers), "palm": Vector(palm), **kw}


def arm_dir(sh, d, length=0.53):
    return Vector(sh) + Vector(d).normalized() * length


def reach_z(sh, wrist_xy, length=0.53, up=False):
    """The wrist height that puts a straight arm (length) from shoulder `sh` at wrist (x, y)."""
    dx, dy = wrist_xy[0] - sh.x, wrist_xy[1] - sh.y
    dz = math.sqrt(max(0.0, length * length - dx * dx - dy * dy))
    return sh.z + dz if up else sh.z - dz


def straight_grip(poser, M, s, grip, fingers_hint, palm_of, hint):
    """A hand holding `grip` with a straight wrist (fingers along the forearm): settles the elbow and wrist together."""
    sh = poser.shoulder(M, s)
    wrist = Vector(grip)
    for _ in range(4):
        elbow = poser.ik(sh, wrist, poser.len[f"upperarm_{s}"], poser.len[f"lowerarm_{s}"], hint)
        f = (Vector(grip) - elbow).normalized() if (Vector(grip) - elbow).length > 1e-6 else fingers_hint
        wrist = wrist_for(grip, f, palm_of(f))
    return hand(wrist, f, palm_of(f))


def relaxed(poser, M, s, lift=0.0, out=0.04):
    """An arm hanging relaxed at the side, hand open, palm toward the thigh."""
    sgn = 1 if s == "l" else -1
    sh = poser.shoulder(M, s)
    wrist = sh + Vector((sgn * out, -0.03 - lift, -0.51 + lift))
    return hand(wrist, DOWN + FWD * 0.15, -sgn * X, grip=0.35)


def on_hips(poser, M, s):
    """Hand resting on the hip, fingers forward, elbow out."""
    sgn = 1 if s == "l" else -1
    pel = M["pelvis"] @ poser.rest["pelvis"].inverted()
    wrist = pel @ Vector((sgn * 0.19, 0.02, 1.0))
    R = pel.to_3x3()
    return hand(wrist, R @ (FWD + DOWN * 0.3), R @ (-sgn * X), grip=0.25)


def base(T, feet, hands=None, knees=None, elbows=None, **kw):
    p = {"torso": T, "feet": feet, "knee_hint": knees or {"l": FWD + X * 0.1, "r": FWD - X * 0.1},
         "elbow_hint": elbows or kw.pop("elbow_hint", None) or {"l": BACK + X * 0.3, "r": BACK - X * 0.3}, "props": {}}
    if hands:
        p["hands"] = hands
    p.update(kw)
    return p


def with_hands(poser, p, fn):
    """Fill p["hands"] from the trunk's real shoulders: fn(M, side, sign) → hand."""
    M = poser.trunk(p)
    p["hands"] = {s: fn(M, s, sgn) for s, sgn in SIDES}
    return p


def path(points, k):
    """A smooth curve through points (Catmull-Rom), k from 0 to 1."""
    pts = [Vector(p) for p in points]
    n = len(pts) - 1
    x = min(max(k, 0.0), 1.0) * n
    i = min(int(x), n - 1)
    u = x - i
    p0, p1, p2, p3 = pts[max(i - 1, 0)], pts[i], pts[i + 1], pts[min(i + 2, n)]
    return 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u)


def segment(t, a, b):
    """0 before a, 1 after b, eased in between: for movements built from phases of the loop."""
    return ease((t - a) / (b - a)) if b > a else float(t >= b)


def bump(k, a, b):
    """0 outside a..b, rising to 1 in the middle."""
    if k <= a or k >= b:
        return 0.0
    return math.sin(math.pi * (k - a) / (b - a))


# ---------------------------------------------------------------- pilot movements

def squat(poser, k, t):
    """Back squat: bar high on the back; hips back and down, chest leaning to 45°, thighs below parallel."""
    T = torso(poser, lean=lerp(4, 45, k), move=(0, lerp(0.0, 0.21, k), lerp(0.0, -0.56, k)))
    R = T.to_3x3()
    up, back = R @ Z, R @ Y
    bar = at(T, poser, "neck_01") + R @ Vector((0, 0.07, -0.06))
    hands = {s: hand(wrist_for(bar + X * (0.33 * sgn), up, -back), up, -back) for s, sgn in SIDES}
    return base(T, stance(poser, 0.21, 14), hands, knees={"l": FWD + X * 0.35, "r": FWD - X * 0.35},
                elbows={s: -up + back * 0.6 + X * (0.3 * sgn) for s, sgn in SIDES}, neck=-rad(lerp(4, 45, k)) * 0.55,
                grip=1.25, props={"Barbell": Matrix.Translation(bar)})


BENCH_TOP = 0.44


def lying(poser, y=0.27, z=BENCH_TOP + 0.115):
    """On the back, head toward +Y, pelvis at (0, y, z): resting on a bench (default) or the floor (z ≈ 0.12)."""
    return torso(poser, rot=Quaternion(X, -math.pi / 2), move=Vector((0, y, z)) - poser.head0["pelvis"])


def bench_press(poser, k, t):
    """Flat bench press: bar from over the shoulders (elbows locked) to the lower chest, feet flat."""
    T = lying(poser)
    sh = at(T, poser, "upperarm_l")
    fingers, palm = Z + Y * 0.35, -Y + Z * 0.35
    top = Vector((0, sh.y - 0.01, sh.z + 0.575))
    bottom = Vector((0, sh.y - 0.11, BENCH_TOP + 0.115 + 0.145))
    bar = lerp(top, bottom, k)
    hands = {s: hand(wrist_for(bar + X * (0.40 * sgn), fingers, palm), fingers, palm) for s, sgn in SIDES}
    return base(T, stance(poser, 0.32, 20, forward=0.15), hands, knees={s: Z - Y * 0.3 + X * (0.3 * sgn) for s, sgn in SIDES},
                elbows={s: X * sgn - Y * 0.45 - Z * 0.5 for s, sgn in SIDES}, neck=rad(8), grip=1.3,
                props={"Barbell": Matrix.Translation(bar)})


def curl(poser, k, t):
    """Standing curl: upper arms stay by the sides, only the forearms move. Dumbbells, or a barbell at shoulder width."""
    T = torso(poser, lean=1.5)
    upper, fore = rad(lerp(2, 10, k)), rad(lerp(20, 135, k))
    hands, props = {}, {}
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        d_up = Vector((sgn * math.sin(rad(6)), -math.sin(upper), -math.cos(upper))).normalized()
        elbow = sh + d_up * poser.len[f"upperarm_{s}"]
        d_f = Vector((sgn * math.sin(rad(9)), -math.sin(fore), -math.cos(fore))).normalized()
        wrist = elbow + d_f * poser.len[f"lowerarm_{s}"]
        palm = d_f.cross(X)  # supinated: palms forward at the bottom, toward the shoulders at the top
        hands[s] = hand(wrist, d_f, palm, elbow=elbow)
        props[f"Dumbbell.{s.upper()}"] = held(wrist, d_f, palm)
    return base(T, stance(poser, 0.14, 8), hands, knees={"l": FWD, "r": FWD}, grip=1.35, props=props)


# ---------------------------------------------------------------- batch 1: standing free weights and bodyweight

def deadlift(poser, k, t):
    """Conventional deadlift from the floor: shoulders just ahead of the bar, bar dragging up the shins and thighs;
    hips and knees lock out together at the top with the bar against the thighs."""
    feet = stance(poser, 0.14, 8)
    ankle = feet["l"]["ankle"]
    fingers, palm = DOWN, BACK  # overhand: palms toward the legs
    bar_y = ankle.y - 0.10  # over the midfoot, against the shins at the floor
    wy = bar_y - PALM[1]
    sh0 = poser.head0["upperarm_l"]
    # Start: bar on the floor (0.45 m plates), shoulders just ahead of it, arms straight.
    w0 = wrist_for(Vector((0.25, bar_y, 0.225)), fingers, palm)
    sh_start = Vector((sh0.x, w0.y - 0.025, 0))
    sh_start.z = reach_z(Vector((sh0.x, sh_start.y, w0.z)), (w0.x, w0.y), 0.533, up=True)
    m0 = torso_to(poser, "upperarm_l", sh_start, rotx(64)).translation - torso(poser, lean=64).translation
    # The chest stays over the bar until it passes the knees, then the hips come through.
    lean = lerp(64, 52, min(1.0, k / 0.42)) if k < 0.42 else lerp(52, -1.0, ease((k - 0.42) / 0.58))
    T = torso(poser, lean=lean, move=lerp(m0, Vector((0, 0.0, 0.009)), ease(k)))  # +9 mm: knees fully straight
    sh = at(T, poser, "upperarm_l")
    wz = reach_z(sh, (0.25, wy), 0.533)
    bar = Vector((0, bar_y, wz - PALM[0]))
    hands = {s: hand(Vector((0.25 * sgn, wy, wz)), fingers, palm) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": FWD + X * 0.2, "r": FWD - X * 0.2}, elbows={"l": BACK + X * 0.4, "r": BACK - X * 0.4},
                neck=-rad(lean) * 0.45, grip=1.3, props={"Barbell": Matrix.Translation(bar)})


def romanian_deadlift(poser, k, t):
    """Romanian deadlift: soft knees, hips pushed back until the torso is about 65° forward, bar close to the legs."""
    feet = stance(poser, 0.14, 8)
    lean = lerp(3, 66, k)
    T = torso(poser, lean=lean, move=(0, lerp(0.0, 0.20, k), lerp(0.0, -0.06, k)))
    sh = at(T, poser, "upperarm_l")
    fingers, palm = DOWN, BACK
    wy = lerp(-0.145, -0.135, k)
    wz = reach_z(sh, (0.25, wy), 0.532)
    hands = {s: hand(Vector((0.25 * sgn, wy, wz)), fingers, palm) for s, sgn in SIDES}
    bar = grip_at(hands["l"]["wrist"], fingers, palm) - X * 0.25
    return base(T, feet, hands, knees={"l": FWD + X * 0.15, "r": FWD - X * 0.15}, elbows={"l": BACK + X * 0.4, "r": BACK - X * 0.4},
                neck=-rad(lean) * 0.45, grip=1.3, props={"Barbell": Matrix.Translation(bar)})


def bent_over_row(poser, k, t):
    """Bent-over row: hinged about 60° forward with soft knees; the bar rows from hanging to the lower ribs."""
    feet = stance(poser, 0.15, 8)
    lean = 60
    T = torso(poser, lean=lean, move=(0, 0.17, -0.07))
    R = T.to_3x3()
    sh = at(T, poser, "upperarm_l")
    fingers, palm = DOWN, BACK
    hang = Vector((0, sh.y - 0.02, reach_z(sh, (0.24, sh.y - 0.02), 0.532) - 0.075))
    ribs = T @ Vector((0, poser.head0["pelvis"].y - 0.16, poser.head0["pelvis"].z + 0.22))
    bar = lerp(hang, ribs + R @ (FWD * 0.03), ease(k))
    hands = {s: hand(wrist_for(bar + X * (0.24 * sgn), fingers, palm), fingers, palm) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": FWD + X * 0.15, "r": FWD - X * 0.15},
                elbows={s: Z * 0.5 + BACK * 0.8 + X * (0.35 * sgn) for s, sgn in SIDES},
                neck=-rad(lean) * 0.5, grip=1.3, props={"Barbell": Matrix.Translation(bar)})


def overhead_press(poser, k, t):
    """Standing overhead press: bar from the front of the shoulders to locked out over the head; the head moves back
    to let it past."""
    T = torso(poser, lean=-2)
    sh = at(T, poser, "upperarm_l")
    fingers, palm = Z, FWD  # palms forward under the bar
    half = 0.27
    top_w = Vector((half, sh.y + 0.01, reach_z(sh, (half, sh.y + 0.01), 0.534, up=True)))
    top = grip_at(top_w, fingers, palm) - X * half
    bar = path([(0, -0.155, 1.43), (0, -0.19, 1.63), (0, -0.14, 1.83), (0, top.y, top.z)], k)
    hands = {s: hand(wrist_for(bar + X * (half * sgn), fingers, palm), fingers, palm) for s, sgn in SIDES}
    return base(T, stance(poser, 0.15, 8), hands, elbows={s: FWD * 0.7 + DOWN * 0.6 + X * (0.5 * sgn) for s, sgn in SIDES},
                neck=-rad(16) * bump(k, 0.05, 0.8), grip=1.3, props={"Barbell": Matrix.Translation(bar)})


def lateral_raise(poser, k, t):
    """Lateral raise: arms out to the sides to shoulder height, elbows slightly bent, palms turning down."""
    T = torso(poser, lean=2)
    hands, props = {}, {}
    a = rad(lerp(10, 88, k))
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((sgn * math.sin(a), -0.12, -math.cos(a))).normalized()
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        af = a - rad(14)
        f = Vector((sgn * math.sin(af), -0.2, -math.cos(af))).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        palm = Vector((-sgn * math.cos(af), 0, -math.sin(af)))
        hands[s] = hand(wrist, f, palm, elbow=elbow)
        props[f"Dumbbell.{s.upper()}"] = held(wrist, f, palm)
    return base(T, stance(poser, 0.15, 8), hands, grip=1.35, props=props)


def front_raise(poser, k, t):
    """Front raise: straight arms forward to shoulder height, palms down."""
    T = torso(poser, lean=1)
    hands, props = {}, {}
    a = rad(lerp(6, 90, k))
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((-sgn * 0.08, -math.sin(a), -math.cos(a))).normalized()
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        f = Vector((-sgn * 0.08, -math.sin(a + rad(4)), -math.cos(a + rad(4)))).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        palm = Vector((0, math.cos(a), -math.sin(a)))
        hands[s] = hand(wrist, f, palm, elbow=elbow)
        props[f"Dumbbell.{s.upper()}"] = held(wrist, f, palm)
    return base(T, stance(poser, 0.15, 8), hands, grip=1.35, props=props)


def shrug(poser, k, t):
    """Shrug: straight arms holding dumbbells at the sides, shoulders lifted toward the ears and lowered."""
    p = base(torso(poser, lean=1), stance(poser, 0.15, 8), shrug=rad(lerp(0, 26, k)), grip=1.35)

    def arm(M, s, sgn):
        sh = poser.shoulder(M, s)
        return hand(sh + Vector((sgn * 0.05, -0.04, -0.528)), DOWN, -sgn * X)
    with_hands(poser, p, arm)
    p["props"] = {f"Dumbbell.{s.upper()}": held(p["hands"][s]["wrist"], DOWN, -sgn * X) for s, sgn in SIDES}
    return p


def upright_row(poser, k, t):
    """Upright row: narrow overhand grip, the bar from the thighs up the body to the chest, elbows leading high."""
    T = torso(poser, lean=1)
    fingers, palm = DOWN, BACK
    bar = path([(0, -0.125, 0.84), (0, -0.15, 1.06), (0, -0.16, 1.27)], ease(k))
    hands = {s: hand(wrist_for(bar + X * (0.12 * sgn), fingers, palm), fingers, palm) for s, sgn in SIDES}
    return base(T, stance(poser, 0.15, 8), hands, elbows={s: X * sgn + Z * 0.35 + BACK * 0.2 for s, sgn in SIDES}, grip=1.3,
                props={"Barbell": Matrix.Translation(bar)})


def calf_raise(poser, k, t):
    """Standing calf raise: up onto the balls of both feet, knees straight, then all the way down."""
    heel = lerp(0, 30, k)
    feet = {s: on_toes(poser, s, ball_of(poser, s, 0.14, 8), heel) for s, sgn in SIDES}
    rise = feet["l"]["ankle"].z - poser.head0["foot_l"].z
    p = base(torso(poser, lean=1, move=(0, feet["l"]["ankle"].y - poser.head0["foot_l"].y, rise)), feet)
    return with_hands(poser, p, lambda M, s, sgn: relaxed(poser, M, s))


def one_leg_calf_raise(poser, k, t):
    """Single-leg calf raise: on the near (left) foot, the other knee bent behind; up onto the ball and down."""
    heel = lerp(0, 32, k)
    left = on_toes(poser, "l", ball_of(poser, "l", 0.12, 8), heel)
    rise = left["ankle"].z - poser.head0["foot_l"].z
    T = torso(poser, lean=2, move=(0.035, left["ankle"].y - poser.head0["foot_l"].y, rise))
    hip_r = T @ poser.head0["thigh_r"]
    feet = {"l": left, "r": hanging_foot(hip_r + Vector((-0.02, 0.24, -0.58)), 0.5)}
    p = base(T, feet, knees={"l": FWD, "r": FWD})
    return with_hands(poser, p, lambda M, s, sgn: on_hips(poser, M, s))


def lunge(poser, k, t):
    """Stationary lunge with dumbbells: near (left) foot forward, back foot on its toes; straight down until the front
    thigh is level and the back knee nearly touches the floor."""
    a = poser.head0["foot_l"]
    front = planted(poser, "l", (0.12, -0.42, a.z), toe_out=5)
    back_heel = lerp(32, 52, k)
    back = on_toes(poser, "r", (-0.12, 0.50, 0.012), back_heel, toe_out=5)
    T = torso(poser, lean=lerp(3, 6, k), move=(0, lerp(0.02, 0.02, k), lerp(-0.13, -0.42, k)))
    p = base(T, {"l": front, "r": back}, knees={"l": FWD, "r": FWD}, grip=1.35)

    def arm(M, s, sgn):
        sh = poser.shoulder(M, s)
        return hand(sh + Vector((sgn * 0.06, -0.02, -0.528)), DOWN, -sgn * X)
    with_hands(poser, p, arm)
    p["props"] = {f"Dumbbell.{s.upper()}": held(p["hands"][s]["wrist"], DOWN, -sgn * X) for s, sgn in SIDES}
    return p


def thruster(poser, k, t):
    """Thruster: front squat to parallel, then drive up and press the bar overhead in one move; lower it to the
    shoulders and repeat."""
    down = segment(t, 0.10, 0.38)
    up = segment(t, 0.44, 0.66)
    press = segment(t, 0.52, 0.76)
    lower = segment(t, 0.84, 0.96)
    depth = down - up
    T = torso(poser, lean=lerp(3, 24, depth), move=(0, lerp(0, 0.13, depth), lerp(0, -0.50, depth)))
    sh = at(T, poser, "upperarm_l")
    fingers, palm = Z, FWD
    half = 0.27
    rack = T @ Vector((0, poser.head0["upperarm_l"].y - 0.14, poser.head0["upperarm_l"].z + 0.0))
    top_w = Vector((half, sh.y + 0.01, reach_z(sh, (half, sh.y + 0.01), 0.534, up=True)))
    top = grip_at(top_w, fingers, palm) - X * half
    lift = press - lower
    bar = path([rack, rack + Vector((0, -0.04, 0.2)), (0, -0.14, max(rack.z + 0.4, 1.83)), top], lift) if lift > 0 else rack
    hands = {s: hand(wrist_for(bar + X * (half * sgn), fingers, palm), fingers, palm) for s, sgn in SIDES}
    return base(T, stance(poser, 0.20, 14), hands, knees={"l": FWD + X * 0.3, "r": FWD - X * 0.3},
                elbows={s: FWD * 0.7 + DOWN * 0.6 + X * (0.5 * sgn) for s, sgn in SIDES},
                neck=-rad(14) * bump(lift, 0.05, 0.8) - rad(lerp(3, 24, depth)) * 0.4, grip=1.3, props={"Barbell": Matrix.Translation(bar)})


def side_bend(poser, k, t):
    """Side bend: a dumbbell in the right hand, bending straight sideways toward it and back up; left hand on the hip."""
    p = base(torso(poser, lean=0, move=(lerp(0, 0.05, k), 0, 0)), stance(poser, 0.16, 8), side=rad(lerp(0, 40, k)), grip=1.35)

    def arm(M, s, sgn):
        if s == "l":
            return on_hips(poser, M, s)
        sh = poser.shoulder(M, s)
        return hand(sh + Vector((-0.03, -0.02, -0.53)), DOWN, X)
    with_hands(poser, p, arm)
    p["props"] = {"Dumbbell.R": held(p["hands"]["r"]["wrist"], DOWN, X)}
    return p


def drag_curl(poser, k, t):
    """Drag curl: the bar stays against the body all the way up, elbows travelling back."""
    T = torso(poser, lean=1)
    bar = path([(0, -0.125, 0.84), (0, -0.15, 1.08), (0, -0.165, 1.30)], ease(k))
    M = poser.trunk({"torso": T})
    hands = {s: straight_grip(poser, M, s, bar + X * (0.2 * sgn), DOWN, lambda f: f.cross(X), BACK + DOWN * 0.3)
             for s, sgn in SIDES}
    return base(T, stance(poser, 0.15, 8), hands, elbows={"l": BACK + DOWN * 0.3, "r": BACK + DOWN * 0.3}, grip=1.3,
                props={"Barbell": Matrix.Translation(bar)})


def plate_press(poser, k, t):
    """Plate press: a plate squeezed between the palms at the chest, pressed straight out to arm's length."""
    T = torso(poser, lean=1)
    sh = at(T, poser, "upperarm_l")
    hw = 0.06
    far_y = sh.y - math.sqrt(0.533 ** 2 - (sh.x - hw) ** 2 - 0.02 ** 2)
    wy = lerp(-0.25, far_y, ease(k))
    center = Vector((0, wy - 0.07, sh.z - 0.13))
    hands = {s: hand(Vector((sgn * hw, wy, sh.z - 0.13)), FWD + Z * 0.15, -sgn * X, grip=0.4) for s, sgn in SIDES}
    return base(T, stance(poser, 0.15, 8), hands, elbows={s: DOWN + X * (0.6 * sgn) for s, sgn in SIDES},
                props={"Plate": Matrix.Translation(center) @ Quaternion(Z, math.pi / 2).to_matrix().to_4x4()})


def overhead_plate_raise(poser, k, t):
    """Overhead plate raise: a plate held by its sides at the thighs, raised on straight arms all the way overhead."""
    T = torso(poser, lean=-1)
    a = rad(lerp(12, 168, k))
    hands = {}
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        d = Vector((-sgn * 0.08, -math.sin(a), -math.cos(a))).normalized()
        wrist = sh + d * 0.53
        hands[s] = hand(wrist, d, -sgn * X, grip=0.9)
    mid = (hands["l"]["wrist"] + hands["r"]["wrist"]) / 2 + (hands["l"]["fingers"].normalized() * 0.07)
    return base(T, stance(poser, 0.15, 8), hands, elbows={"l": BACK + X * 0.3, "r": BACK - X * 0.3},
                neck=-rad(8) * k, props={"Plate": Matrix.Translation(mid)})


def triceps_kickback(poser, k, t):
    """Triceps kickback: hinged forward, upper arms pinned along the body; forearms swing from hanging to straight back."""
    lean = 68
    T = torso(poser, lean=lean, move=(0, 0.16, -0.08))
    R = T.to_3x3()
    hands, props = {}, {}
    along = -(R @ Z)  # down the torso, toward the hips
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        elbow = sh + (along + X * (sgn * 0.08)).normalized() * poser.len[f"upperarm_{s}"]
        f = Quaternion().slerp(DOWN.rotation_difference(along), ease(k)) @ DOWN
        wrist = elbow + f.normalized() * poser.len[f"lowerarm_{s}"]
        hands[s] = hand(wrist, f, -sgn * X, elbow=elbow)
        props[f"Dumbbell.{s.upper()}"] = held(wrist, f, -sgn * X)
    return base(T, stance(poser, 0.16, 8), hands, knees={"l": FWD + X * 0.15, "r": FWD - X * 0.15},
                neck=-rad(lean) * 0.5, grip=1.35, props=props)


def rear_delt_fly(poser, k, t):
    """Bent-over reverse fly: hinged nearly flat, arms swing out to the sides from hanging, elbows soft."""
    lean = 72
    T = torso(poser, lean=lean, move=(0, 0.17, -0.09))
    hands, props = {}, {}
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        a = rad(lerp(8, 82, k))
        u = Vector((sgn * math.sin(a), -0.15, -math.cos(a))).normalized()
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        af = a - rad(18)
        f = Vector((sgn * math.sin(af), -0.2, -math.cos(af))).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        palm = Vector((-sgn * math.cos(af), 0, -math.sin(af)))
        hands[s] = hand(wrist, f, palm, elbow=elbow)
        props[f"Dumbbell.{s.upper()}"] = held(wrist, f, palm)
    return base(T, stance(poser, 0.16, 8), hands, knees={"l": FWD + X * 0.15, "r": FWD - X * 0.15},
                neck=-rad(lean) * 0.55, grip=1.35, props=props)


def single_leg_rdl(poser, k, t):
    """Single-leg Romanian deadlift: on the near (left) leg, knee soft; the torso tips forward as the back leg rises in
    line with it; a dumbbell in the right hand hangs straight down."""
    lean = lerp(2, 76, k)
    hip_l = poser.head0["thigh_l"]
    T = torso(poser, rot=rotx(lean), pivot="thigh_l", move=(0.04, 0.0, lerp(0, -0.04, k)))
    R = T.to_3x3()
    feet = {"l": planted(poser, "l", stance(poser, 0.12, 6)["l"]["ankle"], 6)}
    hip_r = T @ poser.head0["thigh_r"]
    leg = -(R @ Z)  # continues the torso line backward
    feet["r"] = hanging_foot(hip_r + (leg + DOWN * 0.15 * (1 - k)).normalized() * 0.86 + Vector((0, 0, 0.0)), 0.5)
    p = base(T, feet, knees={"l": FWD, "r": FWD + DOWN}, neck=-rad(lean) * 0.5, grip=1.35)

    def arm(M, s, sgn):
        sh = poser.shoulder(M, s)
        if s == "r":
            return hand(sh + Vector((-0.02, -0.02, -0.53)), DOWN, X)
        return relaxed(poser, M, s)
    with_hands(poser, p, arm)
    p["props"] = {"Dumbbell.R": held(p["hands"]["r"]["wrist"], DOWN, X)}
    return p


BOX_H = 0.45


def step_up(poser, k, t):
    """Step-up with dumbbells: near (left) foot on a box, drive up until standing tall on it, the other knee coming up
    beside it; then back down to the floor."""
    a = poser.head0["foot_l"]
    left = planted(poser, "l", (0.11, -0.36, BOX_H + a.z), 6)
    floor_r = Vector((-0.12, 0.10, a.z))
    top_r = Vector((-0.12, -0.24, BOX_H + a.z + 0.12))
    right_ankle = path([floor_r, floor_r + Vector((0, -0.05, 0.12)), top_r], ease(min(1.0, k * 1.15)))
    right = planted(poser, "r", right_ankle, 6)
    T = torso(poser, lean=lerp(14, 2, k), move=(lerp(0.0, 0.03, k), lerp(-0.07, -0.33, k), lerp(-0.05, BOX_H - 0.01, k)))
    p = base(T, {"l": left, "r": right}, knees={"l": FWD, "r": FWD}, grip=1.35)

    def arm(M, s, sgn):
        sh = poser.shoulder(M, s)
        return hand(sh + Vector((sgn * 0.06, -0.02, -0.528)), DOWN, -sgn * X)
    with_hands(poser, p, arm)
    p["props"] = {f"Dumbbell.{s.upper()}": held(p["hands"][s]["wrist"], DOWN, -sgn * X) for s, sgn in SIDES}
    return p


def pistol_squat(poser, k, t):
    """Pistol squat: on the near (left) leg, the other leg held straight out in front; down until the hips are below
    the knee, arms reaching forward."""
    left = planted(poser, "l", stance(poser, 0.10, 4)["l"]["ankle"], 4)
    T = torso(poser, lean=lerp(4, 36, k), move=(0.05, lerp(0.0, 0.13, k), lerp(0.0, -0.58, k)))
    R = T.to_3x3()
    hip_r = T @ poser.head0["thigh_r"]
    reach = lerp(Vector((0, -0.35, -0.80)).normalized(), Vector((0, -0.97, 0.10)).normalized(), ease(k))
    feet = {"l": left, "r": hanging_foot(hip_r + reach.normalized() * 0.86 + X * -0.02, 0.35)}
    p = base(T, feet, knees={"l": FWD + X * 0.05, "r": Z}, neck=-rad(lerp(4, 36, k)) * 0.5)

    def arm(M, s, sgn):
        sh = poser.shoulder(M, s)
        d = lerp(Vector((sgn * 0.1, -0.15, -1)), Vector((-sgn * 0.12, -1, 0.05)), ease(k)).normalized()
        return hand(sh + d * 0.52, d, -sgn * X + DOWN * 0.3 * k, grip=0.3)
    return with_hands(poser, p, arm)


def sissy_squat(poser, k, t):
    """Sissy squat holding a plate to the chest: up on the toes, knees travel forward and down while the hips stay
    straight, so knees, hips and shoulders lean back in one line."""
    heel = lerp(8, 42, k)
    feet = {s: on_toes(poser, s, ball_of(poser, s, 0.13, 8), heel) for s, sgn in SIDES}
    shin = rad(lerp(4, 62, ease(k)))
    beta = rad(lerp(0, 30, ease(k)))
    ank = feet["l"]["ankle"]
    knee = ank + Vector((0.0, -math.sin(shin), math.cos(shin))) * poser.len["calf_l"]
    hip = knee + Vector((-0.04, math.sin(beta), math.cos(beta))) * poser.len["thigh_l"]
    T = torso_to(poser, "thigh_l", hip, rotx(-math.degrees(beta)))
    R = T.to_3x3()
    chest = T @ Vector((0, poser.head0["pelvis"].y - 0.19, poser.head0["pelvis"].z + 0.36))
    center = chest + R @ (FWD * 0.03)
    hands = {s: hand(center + R @ Vector((sgn * 0.17, 0.0, 0.0)) + R @ (FWD * 0.0), R @ (FWD + Z * 0.2), R @ (-sgn * X), grip=0.7)
             for s, sgn in SIDES}
    plate = Matrix.Translation(center) @ R.to_4x4()  # face toward the torso's front
    return base(T, feet, hands, knees={"l": FWD, "r": FWD}, elbows={s: DOWN + X * (0.4 * sgn) for s, sgn in SIDES},
                neck=rad(10) * k, props={"Plate": plate})


def wall_sit(poser, k, t):
    """Wall sit, held: back flat against the wall, thighs level, shins straight up and down, hands on the thighs."""
    a = poser.head0["foot_l"]
    feet = {s: planted(poser, s, (sgn * 0.13, -0.45, a.z), 6) for s, sgn in SIDES}
    breathe = 0.003 * math.sin(2 * math.pi * t * 3)
    T = torso(poser, lean=0, move=Vector((0, -0.455 + poser.len["thigh_l"] - 0.006, 0.52 - 0.956 + breathe)))
    p = base(T, feet, knees={"l": FWD, "r": FWD})

    def arm(M, s, sgn):
        return hand(Vector((sgn * 0.15, -0.24, 0.585)), FWD + DOWN * 0.2, DOWN, grip=0.2)
    return with_hands(poser, p, arm)


def standing_leg_curl(poser, k, t):
    """Standing leg curl: on the far leg, hands on the hips; the near (left) heel curls up behind toward the glutes
    while the thigh stays still."""
    T = torso(poser, lean=3, move=(-0.03, 0, 0))
    right = planted(poser, "r", stance(poser, 0.12, 6)["r"]["ankle"], 6)
    hip = T @ poser.head0["thigh_l"]
    knee = hip + Vector((0.01, -0.03, -1)).normalized() * poser.len["thigh_l"]
    bend = rad(lerp(10, 112, k))
    ankle = knee + Vector((0, math.sin(bend), -math.cos(bend))) * poser.len["calf_l"]
    p = base(T, {"l": hanging_foot(ankle, 0.35), "r": right}, knees={"l": FWD, "r": FWD})
    return with_hands(poser, p, lambda M, s, sgn: on_hips(poser, M, s))


def lateral_leg_raise(poser, k, t):
    """Standing lateral leg raise: on the right leg, hands on hips, the straight left leg lifted out to the side."""
    T = torso(poser, lean=1, rot=Quaternion(FWD, -rad(4 * k)) @ rotx(1), move=(-0.035, 0, 0))
    right = planted(poser, "r", stance(poser, 0.11, 6)["r"]["ankle"], 6)
    hip = T @ poser.head0["thigh_l"]
    a = rad(lerp(4, 38, k))
    ankle = hip + Vector((math.sin(a), -0.02, -math.cos(a))) * 0.86
    p = base(T, {"l": hanging_foot(ankle, 0.15), "r": right}, knees={"l": FWD, "r": FWD})
    return with_hands(poser, p, lambda M, s, sgn: on_hips(poser, M, s))


# ---------------------------------------------------------------- batch 2: bench and floor

FLOOR_Z = 0.105  # spine line height lying on the floor (back or front)


def orient(up, side=X):
    """The torso's rotation with its head end pointing along `up` and its left side as close to `side` as allowed."""
    z = Vector(up).normalized()
    x = (Vector(side) - z * Vector(side).dot(z)).normalized()
    return Matrix((x, z.cross(x), z)).transposed().to_quaternion()


def solve(f, lo, hi, target, steps=40):
    """x in lo..hi with f(x) = target, f monotonic (bisection)."""
    flo = f(lo) - target
    for _ in range(steps):
        mid = (lo + hi) / 2
        fm = f(mid) - target
        if (fm < 0) == (flo < 0):
            lo, flo = mid, fm
        else:
            hi = mid
    return (lo + hi) / 2


def floor_hand(wrist, fingers=FWD, grip=0.12):
    """A hand flat on the floor: palm down, fingers along `fingers`."""
    return hand(wrist, fingers, DOWN, grip=grip)


def on_chest(poser, M, s):
    """Hands crossed on the chest, each toward the other shoulder."""
    sgn = 1 if s == "l" else -1
    c = M["spine_03"] @ poser.rest["spine_03"].inverted()
    R = c.to_3x3()
    wrist = c @ Vector((-sgn * 0.05, poser.head0["spine_03"].y - 0.15, poser.head0["spine_03"].z + 0.02 + (0.03 if s == "l" else 0)))
    return hand(wrist, R @ (-sgn * X + Z * 0.3), R @ BACK, grip=0.5)


def body_line(poser, joint, at_point, up):
    """The torso pointing along `up` (hips → head) with rest joint `joint` placed at `at_point`."""
    return torso_to(poser, joint, at_point, orient(up))


def prone_line(poser, phi, toe_y, width=0.10):
    """Straight body on the toes (plank, push-up) at `phi` degrees above horizontal, head toward -Y: torso and feet."""
    q = rotx(90 - phi)
    up = Vector((0, -math.cos(rad(phi)), math.sin(rad(phi))))
    feet = {}
    for s, sgn in SIDES:
        d = poser.head0[f"ball_{s}"] - poser.head0[f"foot_{s}"]
        ankle = Vector((sgn * width, toe_y, 0.0)) - q.to_matrix() @ d
        feet[s] = {"ankle": ankle, "rot": q}
    hip = feet["l"]["ankle"] + up * 0.886 + X * (0.111 - width)
    return body_line(poser, "thigh_l", hip, up), feet


def push_up(poser, k, t):
    """Push-up: a straight body pivoting on the toes, hands under the shoulders; down until the chest nearly touches
    the floor, elbows about 45° from the body, then back up to straight arms."""
    toe_y = 0.62
    sh_z = lambda phi: at(prone_line(poser, phi, toe_y)[0], poser, "upperarm_l").z
    top = solve(sh_z, 2, 40, 0.035 + 0.525)
    bottom = solve(sh_z, 0, 30, 0.21)
    T_top, _ = prone_line(poser, top, toe_y)
    hand_y = at(T_top, poser, "upperarm_l").y
    T, feet = prone_line(poser, lerp(top, bottom, k), toe_y)
    hands = {s: floor_hand(Vector((sgn * 0.24, hand_y, 0.035))) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": DOWN, "r": DOWN}, elbows={s: BACK * 0.8 + X * (0.6 * sgn) for s, sgn in SIDES},
                neck=-rad(10))


def plank(poser, k, t):
    """Forearm plank, held: elbows under the shoulders, body straight from heels to head."""
    toe_y = 0.62
    phi = solve(lambda f: at(prone_line(poser, f, toe_y)[0], poser, "upperarm_l").z, 0, 25, 0.31)
    T, feet = prone_line(poser, phi + 0.25 * math.sin(2 * math.pi * t * 3), toe_y)
    sh = at(T, poser, "upperarm_l")
    hands = {s: hand(Vector((sgn * 0.10, sh.y - 0.25, 0.04)), FWD + X * (-sgn * 0.2), DOWN, grip=0.6,
                     elbow=Vector((sgn * 0.19, sh.y, 0.05))) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": DOWN, "r": DOWN}, neck=-rad(6))


def side_plank(poser, k, t):
    """Side plank on the right forearm, held, seen from the front: feet stacked, body straight, left hand on the hip."""
    alpha = rad(11 + 0.3 * math.sin(2 * math.pi * t * 3))
    head = Vector((-math.cos(alpha), 0, math.sin(alpha)))
    q = orient(head, Z)
    sh_r = Vector((-0.55, 0.0, 0.31))
    T = torso_to(poser, "upperarm_r", sh_r, q)
    feet = {}
    for s, sgn in SIDES:
        hip = T @ poser.head0[f"thigh_{s}"]
        feet[s] = hanging_foot(hip - head * 0.885, 0.15)
    p = base(T, feet, knees={"l": FWD, "r": FWD})

    def arm(M, s, sgn):
        if s == "l":
            return on_hips(poser, M, s)
        return hand(Vector((sh_r.x + 0.02, -0.26, 0.04)), FWD, DOWN, grip=0.5, elbow=Vector((sh_r.x + 0.02, 0.0, 0.05)))
    return with_hands(poser, p, arm)


def reverse_plank(poser, k, t):
    """Reverse plank, held: face up, hands under the shoulders with straight arms, heels on the floor, body straight."""
    heel_y = -0.70

    def make(phi):
        up = Vector((0, math.cos(rad(phi)), math.sin(rad(phi))))
        feet = {s: {"ankle": Vector((sgn * 0.11, heel_y, 0.075)), "rot": rotx(-80)} for s, sgn in SIDES}
        hip = feet["l"]["ankle"] + up * 0.886 + X * 0.001
        return body_line(poser, "thigh_l", hip, up), feet
    phi = solve(lambda f: at(make(f)[0], poser, "upperarm_l").z, 2, 40, 0.035 + 0.525) + 0.3 * math.sin(2 * math.pi * t * 3)
    T, feet = make(phi)
    sh = at(T, poser, "upperarm_l")
    hands = {s: floor_hand(Vector((sgn * 0.24, sh.y, 0.035)), Vector((0, -1, 0))) for s, sgn in SIDES}  # fingers toward the feet
    return base(T, feet, hands, knees={"l": Z, "r": Z}, elbows={"l": Y, "r": Y}, neck=rad(12))


def supine(poser, y=0.0):
    return lying(poser, y, FLOOR_Z)


def bent_knees(poser, T, reach=0.40, width=0.12):
    """Feet flat on the floor with knees bent, `reach` m from the hips toward the feet."""
    hip_y = (T @ poser.head0["thigh_l"]).y
    return {s: planted(poser, s, (sgn * width, hip_y - reach, poser.head0["foot_l"].z), 4) for s, sgn in SIDES}


def crunch(poser, k, t):
    """Crunch: lying with knees bent, the upper back curls up off the floor while the lower back stays down."""
    T = supine(poser)
    p = base(T, bent_knees(poser, T), knees={"l": Z + X * 0.1, "r": Z - X * 0.1}, flex=rad(lerp(0, 38, k)), flex_w=(0.05, 0.4, 0.55),
             neck=rad(lerp(5, 18, k)))
    return with_hands(poser, p, lambda M, s, sgn: on_chest(poser, M, s))


def sit_up(poser, k, t):
    """Sit-up: feet flat and still, the whole torso rises from the floor to about 75°, then lowers with control."""
    a = lerp(0, 76, ease(k))
    up = Vector((0, math.cos(rad(a)), math.sin(rad(a))))
    hip = Vector((poser.head0["thigh_l"].x, 0.0, FLOOR_Z - 0.0))
    T = body_line(poser, "thigh_l", hip, up)
    p = base(T, bent_knees(poser, T, 0.38), knees={"l": Z + X * 0.1, "r": Z - X * 0.1}, flex=rad(22) * math.sin(math.pi * k),
             flex_w=(0.2, 0.4, 0.4), neck=rad(lerp(5, 12, k)))
    return with_hands(poser, p, lambda M, s, sgn: on_chest(poser, M, s))


def reverse_crunch(poser, k, t):
    """Reverse crunch: lying, knees bent and lifted; the hips curl up off the floor, knees toward the chest."""
    beta = rad(lerp(0, 24, k))
    rest = supine(poser)
    pivot = rest @ poser.head0["spine_03"]
    T = torso_to(poser, "spine_03", pivot, orient(Vector((0, math.cos(beta), -math.sin(beta)))))
    hip = T @ poser.head0["thigh_l"]
    g = rad(lerp(0, 42, k))
    feet = {}
    for s, sgn in SIDES:
        h = T @ poser.head0[f"thigh_{s}"]
        thigh = Vector((0, math.sin(g), math.cos(g)))
        knee = h + thigh * poser.len[f"thigh_{s}"]
        shin = Vector((0, -math.cos(g), math.sin(g)))
        feet[s] = hanging_foot(knee + shin * poser.len[f"calf_{s}"], 0.4)
    p = base(T, feet, knees={"l": Z + Y, "r": Z + Y}, flex=beta, flex_w=(0, 0, 1), neck=0)
    sh_y = (rest @ poser.head0["upperarm_l"]).y
    hands = {s: floor_hand(Vector((sgn * 0.26, sh_y - 0.45, 0.03)), -Y) for s, sgn in SIDES}
    p["hands"] = hands
    p["elbow_hint"] = {"l": X + Z, "r": -X + Z}
    return p


def v_up(poser, k, t):
    """V-up: from flat on the back, straight legs and torso rise together until the hands reach the shins."""
    a, g = rad(lerp(0, 56, ease(k))), rad(lerp(0, 62, ease(k)))
    up = Vector((0, math.cos(a), math.sin(a)))
    T = body_line(poser, "thigh_l", Vector((poser.head0["thigh_l"].x, 0.0, FLOOR_Z)), up)
    feet = {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + Vector((0, -math.cos(g), math.sin(g))) * 0.885, 0.5) for s, sgn in SIDES}
    p = base(T, feet, knees={"l": Z, "r": Z}, flex=rad(12) * k, neck=rad(lerp(0, 15, k)))
    ankles = (feet["l"]["ankle"] + feet["r"]["ankle"]) / 2

    def arm(M, s, sgn):
        sh = poser.shoulder(M, s)
        overhead = Vector((sgn * 0.05, 1, 0.12))
        toward = (ankles - sh)
        d = lerp(overhead.normalized(), toward.normalized(), ease(k)).normalized()
        return hand(sh + d * 0.52, d, -sgn * X, grip=0.3)
    return with_hands(poser, p, arm)


def frog_pump(poser, k, t):
    """Frog pump with a dumbbell on the hips: soles together, knees out; the hips drive up from the floor."""
    beta = rad(lerp(0, 42, k))
    rest = supine(poser, 0.0)
    pivot = rest @ poser.head0["spine_03"]
    T = torso_to(poser, "spine_03", pivot, orient(Vector((0, math.cos(beta), -math.sin(beta)))))
    hip_y0 = (rest @ poser.head0["thigh_l"]).y
    feet = {s: {"ankle": Vector((sgn * 0.05, hip_y0 - 0.36, 0.075)), "rot": Quaternion(Y, sgn * rad(80))} for s, sgn in SIDES}
    R = T.to_3x3()
    center = T @ Vector((0, poser.head0["pelvis"].y - 0.12, poser.head0["pelvis"].z - 0.05)) + R @ (FWD * 0.06)
    hands = {s: hand(center + X * (0.13 * sgn) + R @ (FWD * 0.02), R @ DOWN, -(R @ FWD), grip=1.2) for s, sgn in SIDES}
    return base(T, feet, hands, knees={s: X * sgn + Z * 0.6 for s, sgn in SIDES}, elbows={s: X * sgn for s, sgn in SIDES},
                flex=beta, flex_w=(0, 0, 1), props={"Dumbbell.R": Matrix.Translation(center)})  # upper back stays down


def superman(poser, k, t):
    """Superman, held: face down, arms reaching forward; chest, arms and legs lifted off the floor."""
    b = 0.5 * math.sin(2 * math.pi * t * 3)
    T = torso_to(poser, "pelvis", Vector((0, 0.0, 0.11)), orient(Vector((0, -1, 0))))
    lift = rad(11 + b)
    feet = {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + Vector((0, math.cos(lift), math.sin(lift))) * 0.885, 0.9) for s, sgn in SIDES}
    p = base(T, feet, knees={"l": DOWN, "r": DOWN}, flex=-rad(24 + b), neck=-rad(10))

    def arm(M, s, sgn):
        sh = poser.shoulder(M, s)
        d = Vector((sgn * 0.12, -1, 0.3)).normalized()
        return hand(sh + d * 0.53, d, DOWN, grip=0.15)
    return with_hands(poser, p, arm)


def clamshell(poser, k, t):
    """Clamshell, seen from the front: lying on the right side, hips and knees bent, feet together; the top knee opens."""
    q = orient(Vector((-1, 0, 0)), Z)
    T = torso_to(poser, "pelvis", Vector((0.0, 0.0, 0.17)), q)
    R = q.to_matrix()
    thigh = R @ Vector((0, -math.sin(rad(45)), -math.cos(rad(45))))
    shin = R @ Vector((0, math.sin(rad(45)), -math.cos(rad(45))))
    hip_r = T @ poser.head0["thigh_r"]
    ankle_r = hip_r + thigh * poser.len["thigh_r"] + shin * poser.len["calf_r"]
    feet = {"r": hanging_foot(ankle_r, 0.2), "l": hanging_foot(ankle_r + Z * 0.085, 0.2)}
    open_ = ease(k)
    knees = {"r": R @ FWD, "l": (R @ FWD).lerp(Z, open_ * 0.85)}
    p = base(T, feet, knees=knees)

    def arm(M, s, sgn):
        if s == "l":
            return on_hips(poser, M, s)
        sh = poser.shoulder(M, s)
        return hand(sh + Vector((-0.5, -0.05, -0.08)), Vector((-1, 0, 0)), DOWN, grip=0.3)
    return with_hands(poser, p, arm)


def glute_kickback(poser, k, t):
    """Glute kickback on the floor: on hands and knees, back flat; the near (left) leg, knee bent, drives back and up
    until the thigh is in line with the back, sole to the ceiling."""
    tilt = rad(8)
    up = Vector((0, -math.cos(tilt), math.sin(tilt)))
    hip_r = Vector((-0.111, 0.0, 0.05 + poser.len["thigh_r"]))
    T = body_line(poser, "thigh_r", hip_r, up)
    sh = at(T, poser, "upperarm_l")
    a = rad(lerp(0, 102, ease(k)))
    hip_l = T @ poser.head0["thigh_l"]
    knee_l = hip_l + Vector((0, math.sin(a), -math.cos(a))) * poser.len["thigh_l"]
    ankle_l = knee_l + Vector((0, math.cos(a), math.sin(a))) * poser.len["calf_l"]
    feet = {"r": hanging_foot(Vector((-0.11, hip_r.y + 0.445, 0.085)), 0.9), "l": hanging_foot(ankle_l, 0.0)}
    hands = {s: floor_hand(Vector((sgn * 0.21, sh.y, 0.035))) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"r": DOWN, "l": DOWN + FWD * 0.3}, elbows={"l": BACK, "r": BACK}, neck=-rad(5))


def hollow_hold(poser, k, t):
    """Hollow hold: lying on the back, lower back pressed down; shoulders, straight arms and straight legs held off the
    floor."""
    b = 0.6 * math.sin(2 * math.pi * t * 3)
    T = supine(poser)
    lift = rad(22 + b)
    feet = {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + Vector((0, -math.cos(lift), math.sin(lift))) * 0.885, 0.6) for s, sgn in SIDES}
    p = base(T, feet, knees={"l": Z, "r": Z}, flex=rad(30 + b), flex_w=(0.1, 0.4, 0.5), neck=rad(10))

    def arm(M, s, sgn):
        sh = poser.shoulder(M, s)
        d = Vector((sgn * 0.08, 1, 0.35)).normalized()
        return hand(sh + d * 0.53, d, -sgn * X, grip=0.2)
    return with_hands(poser, p, arm)


def ab_wheel(poser, k, t):
    """Ab wheel rollout from the knees: from hips back with the wheel under the shoulders, roll out until the body is
    nearly straight from knees to hands, then roll back."""
    knee_y = 0.25
    a = rad(lerp(-14, 58, ease(k)))
    lean = lerp(72, 84, ease(k))
    knee = Vector((0.111, knee_y, 0.05))
    hip = knee + Vector((0, -math.sin(a), math.cos(a))) * poser.len["thigh_l"]
    T = torso_to(poser, "thigh_l", hip, rotx(lean))
    sh = at(T, poser, "upperarm_l")
    wz = 0.09 + 0.02
    wy = sh.y - math.sqrt(max(0.0, 0.53 ** 2 - (sh.z - wz) ** 2 - (sh.x - 0.12) ** 2))
    wheel = Vector((0, wy - 0.04, 0.09))
    feet = {s: hanging_foot(Vector((sgn * 0.11, knee_y + 0.445, 0.085)), 0.9) for s, sgn in SIDES}
    M = poser.trunk({"torso": T})
    hands = {s: straight_grip(poser, M, s, wheel + X * (0.12 * sgn), FWD, lambda f: DOWN + BACK * 0.2, BACK + DOWN * 0.2) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": DOWN, "r": DOWN}, elbows={"l": BACK + X * 0.3, "r": BACK - X * 0.3}, neck=-rad(lean) * 0.3,
                props={"Wheel": Matrix.Translation(wheel)})


def pike_pushup(poser, k, t):
    """Pike push-up: hips high in an upside-down V, hands on the floor; the head lowers toward the floor between the
    hands, elbows bending, then presses back up."""
    psi = rad(lerp(52, 76, ease(k)))
    S = lerp(Vector((0, 0.06, 0.565)), Vector((0, -0.04, 0.33)), ease(k))
    u = Vector((0, math.cos(psi), math.sin(psi)))  # shoulder → hips
    T = torso_to(poser, "upperarm_l", S + X * poser.head0["upperarm_l"].x, orient(-u))
    feet = {s: on_toes(poser, s, (sgn * 0.11, 0.86, 0.0), 62) for s, sgn in SIDES}
    hands = {s: floor_hand(Vector((sgn * 0.25, 0.0, 0.035))) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": FWD, "r": FWD}, elbows={s: BACK * 0.6 + X * (0.7 * sgn) for s, sgn in SIDES},
                neck=-rad(lerp(8, 14, k)))


def plank_pushup(poser, k, t):
    """Plank up-down: from a forearm plank, up onto one hand then the other into a high plank, and back down the same
    way, body straight throughout."""
    toe_y = 0.62
    right = segment(t, 0.08, 0.25) - segment(t, 0.55, 0.72)
    left = segment(t, 0.25, 0.42) - segment(t, 0.72, 0.89)
    up = (left + right) / 2
    target = lerp(0.31, 0.56, up)
    phi = solve(lambda f: at(prone_line(poser, f, toe_y)[0], poser, "upperarm_l").z, 0, 40, target)
    T, feet = prone_line(poser, phi, toe_y)
    hands = {}
    for s, sgn, a in (("l", 1, left), ("r", -1, right)):
        sh = at(T, poser, f"upperarm_{s}")
        fore = Vector((sgn * 0.10, sh.y - 0.25, 0.04))
        palm = Vector((sgn * 0.22, sh.y + 0.0, 0.035))
        wrist = lerp(fore, palm, a) + Z * 0.07 * math.sin(math.pi * a)
        hands[s] = hand(wrist, FWD, DOWN, grip=lerp(0.6, 0.12, a))
    return base(T, feet, hands, knees={"l": DOWN, "r": DOWN}, elbows={s: BACK * 0.5 + DOWN + X * (0.3 * sgn) for s, sgn in SIDES},
                neck=-rad(8))


def nordic_curl(poser, k, t):
    """Nordic hamstring curl: kneeling with the ankles held, the body lowers forward as one straight line from knees to
    head, under control, then pulls back up."""
    a = rad(lerp(0, 50, ease(k)))
    feet = {s: hanging_foot(Vector((sgn * 0.11, 0.44, 0.095)), 0.9) for s, sgn in SIDES}
    hip = Vector((0.111, 0.0, 0.05)) + Vector((0, -math.sin(a), math.cos(a))) * poser.len["thigh_l"]
    T = torso_to(poser, "thigh_l", hip, rotx(math.degrees(a)))
    p = base(T, feet, knees={"l": FWD + DOWN, "r": FWD + DOWN}, neck=-rad(lerp(0, 20, k)))
    return with_hands(poser, p, lambda M, s, sgn: on_chest(poser, M, s))


def hip_thrust(poser, k, t, one_leg=False):
    """Hip thrust with a barbell: upper back on a bench, feet flat; the hips drive up until they're level with the
    shoulders and knees, shins vertical at the top."""
    beta = rad(lerp(34, 0, k))  # k = 0 the bottom (hips dropped), 1 the top (torso level): Forma counts from the bottom
    sh = Vector((poser.head0["upperarm_l"].x, 0.30, BENCH_TOP + 0.08))
    up = Vector((0, math.cos(beta), math.sin(beta)))
    T = torso_to(poser, "upperarm_l", sh, orient(up))
    hip_top_y = sh.y - 0.472
    a = poser.head0["foot_l"]
    feet = {s: planted(poser, s, (sgn * 0.16, hip_top_y - poser.len["thigh_l"] - 0.02, a.z), 10) for s, sgn in SIDES}
    knees = {"l": Z + X * 0.2, "r": Z - X * 0.2}
    if one_leg:
        hr = T @ poser.head0["thigh_r"]
        thigh = Vector((0, -math.sin(beta) * 0.3, 1)).normalized()
        knee = hr + thigh * poser.len["thigh_r"]
        feet["r"] = hanging_foot(knee + Vector((0, -1, 0.15)).normalized() * poser.len["calf_r"], 0.3)
        knees["r"] = FWD + Z
    p = base(T, feet, knees=knees, neck=beta)
    R = T.to_3x3()
    if one_leg:
        p["hands"] = {s: floor_hand(Vector((sgn * 0.42, sh.y - 0.05, BENCH_TOP + 0.03)), -Y) for s, sgn in SIDES}
        p["elbow_hint"] = {"l": X, "r": -X}
        return p
    bar = T @ Vector((0, poser.head0["pelvis"].y - 0.13, poser.head0["pelvis"].z - 0.04)) + R @ (FWD * 0.05)
    p["hands"] = {s: hand(wrist_for(bar + X * (0.33 * sgn), R @ DOWN, -(R @ FWD)), R @ DOWN, -(R @ FWD)) for s, sgn in SIDES}
    p["elbow_hint"] = {s: X * sgn + Z * 0.3 for s, sgn in SIDES}
    p["props"] = {"Barbell": Matrix.Translation(bar)}
    return p


def single_leg_hip_thrust(poser, k, t):
    return hip_thrust(poser, k, t, one_leg=True)


def skullcrusher(poser, k, t):
    """Skullcrusher: lying on a bench, upper arms angled slightly back and still; the bar lowers toward the forehead by
    bending only the elbows, then extends."""
    T = lying(poser)
    hands, bars = {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((-sgn * 0.08, math.sin(rad(14)), math.cos(rad(14)))).normalized()
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        bend = rad(lerp(6, 102, ease(k)))
        f = (u * math.cos(bend) + (Y - u * u.dot(Y)).normalized() * math.sin(bend)).normalized()  # bends toward the head
        f = Vector((f.x - sgn * 0.05, f.y, f.z)).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        palm = X.cross(f)
        hands[s] = hand(wrist, f, palm, elbow=elbow)
        bars.append(grip_at(wrist, f, palm))
    bar = (bars[0] + bars[1]) / 2
    return base(T, stance(poser, 0.32, 20, forward=0.15), hands, knees={s: Z - Y * 0.3 + X * (0.3 * sgn) for s, sgn in SIDES},
                neck=rad(8), grip=1.3, props={"Barbell": Matrix.Translation(bar)})


def chest_fly(poser, k, t):
    """Dumbbell fly, seen from the feet: lying on a bench, dumbbells together over the chest open in a wide arc, elbows
    softly bent, until the arms are level with the body, then come back together."""
    T = lying(poser)
    hands, props = {}, {}
    a = rad(lerp(8, 84, ease(k)))
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((sgn * math.sin(a), 0, math.cos(a)))
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        af = a - rad(28)
        f = Vector((sgn * math.sin(af), 0, math.cos(af)))
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        palm = Vector((-sgn * math.cos(af), 0, math.sin(af)))
        hands[s] = hand(wrist, f, palm, elbow=elbow)
        props[f"Dumbbell.{s.upper()}"] = held(wrist, f, palm)
    return base(T, stance(poser, 0.32, 20, forward=0.15), hands, knees={s: Z - Y * 0.3 + X * (0.3 * sgn) for s, sgn in SIDES},
                neck=rad(8), grip=1.35, props=props)


def pullover(poser, k, t):
    """Dumbbell pullover: lying on a bench, one dumbbell held over the chest in both hands; it travels back over the
    head in an arc, elbows softly bent, then returns."""
    T = lying(poser)
    a = rad(lerp(4, 104, ease(k)))
    hands = {}
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((-sgn * 0.3, math.sin(a), math.cos(a))).normalized()
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        f = Vector((-sgn * 0.42, math.sin(a - rad(18)), math.cos(a - rad(18)))).normalized()
        hands[s] = hand(elbow + f * poser.len[f"lowerarm_{s}"], f, X.cross(f), elbow=elbow)
    gl, gr = (grip_at(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"]) for s in ("l", "r"))
    return base(T, stance(poser, 0.32, 20, forward=0.15), hands, knees={s: Z - Y * 0.3 + X * (0.3 * sgn) for s, sgn in SIDES},
                neck=rad(8), grip=1.2, props={"Dumbbell.R": Matrix.Translation((gl + gr) / 2)})


def tate_press(poser, k, t):
    """Tate press (wide-elbow triceps press), seen from the feet: lying on a bench, dumbbells pressed up; elbows flare
    out as the dumbbells lower end to end onto the chest, then press back up."""
    T = lying(poser)
    hands, props = {}, {}
    ua, fa = rad(lerp(6, 58, ease(k))), rad(lerp(4, -72, ease(k)))
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((sgn * math.sin(ua), -0.05, math.cos(ua))).normalized()
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        f = Vector((sgn * math.sin(fa), -0.05, math.cos(fa))).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        hands[s] = hand(wrist, f, -Y, elbow=elbow)
        props[f"Dumbbell.{s.upper()}"] = held(wrist, f, -Y)
    return base(T, stance(poser, 0.32, 20, forward=0.15), hands, knees={s: Z - Y * 0.3 + X * (0.3 * sgn) for s, sgn in SIDES},
                neck=rad(8), grip=1.35, props=props)


PREACHER = {"seat_y": 0.10, "seat_z": 0.56, "angle": 45}


def preacher_curl(poser, k, t):
    """Preacher curl: seated, upper arms resting on the angled pad; the bar curls from nearly straight arms up toward
    the shoulders, upper arms never leaving the pad."""
    a = poser.head0["foot_l"]
    T = torso(poser, lean=22, move=(0, PREACHER["seat_y"] - poser.head0["pelvis"].y + 0.04, PREACHER["seat_z"] + 0.11 - poser.head0["pelvis"].z))
    hip_y = (T @ poser.head0["thigh_l"]).y
    feet = {s: planted(poser, s, (sgn * 0.17, hip_y - 0.50, a.z), 10) for s, sgn in SIDES}
    pa = rad(PREACHER["angle"])
    hands, grips = {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((sgn * 0.02, -math.cos(pa), -math.sin(pa))).normalized()
        n = Vector((0, -math.sin(pa), math.cos(pa)))
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        flex = rad(lerp(22, 128, ease(k)))
        f = (u * math.cos(flex) + n * math.sin(flex)).normalized()
        f = Vector((f.x - sgn * 0.12, f.y, f.z)).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        palm = f.cross(X)
        hands[s] = hand(wrist, f, palm, elbow=elbow)
        grips.append(grip_at(wrist, f, palm))
    return base(T, feet, hands, knees={"l": FWD, "r": FWD}, grip=1.3, neck=-rad(10),
                props={"Barbell": Matrix.Translation((grips[0] + grips[1]) / 2)})


def preacher_kit(poser_free=None):
    sh = Vector((0, 0.10 - 0.47 * math.sin(rad(22)), 0.56 + 0.11 + 0.47 * math.cos(rad(22))))
    pa = rad(PREACHER["angle"])
    center = Vector((0, sh.y + 0.04 - 0.14 * math.cos(pa) - 0.02, sh.z - 0.05 - 0.14 * math.sin(pa) - 0.07))
    return {"Barbell": kit.barbell(0.30), "Preacher": kit.preacher_bench(PREACHER["seat_y"], PREACHER["seat_z"], center, pa)}


def dragon_flag(poser, k, t):
    """Dragon flag: lying on a bench gripping it behind the head; the body, straight from shoulders to toes, lowers
    from nearly vertical to just above the bench, pivoting on the upper back, then rises again."""
    g = rad(lerp(68, 16, ease(k)))
    sh = Vector((poser.head0["upperarm_l"].x, 0.98, BENCH_TOP + 0.08))
    up = Vector((0, math.cos(g), -math.sin(g)))
    T = torso_to(poser, "upperarm_l", sh, orient(up))
    body = -up
    feet = {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + body * 0.885, 0.7) for s, sgn in SIDES}
    hands = {s: hand(Vector((sgn * 0.17, sh.y + 0.24, BENCH_TOP + 0.01)), DOWN + Y * 0.2, -sgn * X, grip=1.2) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": Z, "r": Z}, elbows={s: Z + X * (0.4 * sgn) for s, sgn in SIDES}, neck=g * 0.9)


# ---------------------------------------------------------------- batch 3: bars, dips, hanging, suspension

BAR_Z = 2.45  # pull-up bar height: high enough that a hanging 1.8 m figure clears the floor


def shrug_offset(poser, s, shrug, R=None):
    """How far a shrug of `shrug` radians moves the shoulder joint (world), torso rotation R (default upright)."""
    sgn = 1 if s == "l" else -1
    R = R or Matrix.Identity(3)
    ch, sh = poser.head0[f"clavicle_{s}"], poser.head0[f"upperarm_{s}"]
    fwd = R @ FWD
    return Quaternion(fwd, shrug * sgn).to_matrix() @ (R @ (sh - ch)) - R @ (sh - ch)


def hang_grip(half=0.38, under=False, z=None, neutral=False):
    """Hands on the pull-up bar: overhand (palms forward), `under` (palms toward the face) or `neutral` (palms in, as
    on rings); z: the grip height (default the bar)."""
    z = BAR_Z if z is None else z
    return {s: (Vector((sgn * half, 0, z)), Z, -sgn * X if neutral else BACK if under else FWD) for s, sgn in SIDES}


def hang(poser, sh_y, sh_drop, lean=0.0, half=0.38, under=False, shrug=0.0, legs=None, flex=0.0, z=None, neutral=False):
    """Hanging from the bar: shoulders `sh_drop` m below the wrists at y = sh_y, torso leaned `lean` degrees."""
    grips = hang_grip(half, under, z, neutral)
    wrists = {s: wrist_for(g, f, pm) for s, (g, f, pm) in grips.items()}
    R = rotx(lean).to_matrix()
    target = Vector((poser.head0["upperarm_l"].x, sh_y, wrists["l"].z - sh_drop)) - shrug_offset(poser, "l", shrug, R)
    T = torso_to(poser, "upperarm_l", target, rotx(lean))
    if legs is None:
        legs = {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + Vector((0, -0.08, -1)).normalized() * 0.884, 0.45) for s, sgn in SIDES}
    elif callable(legs):
        legs = legs(T)
    hands = {s: hand(wrists[s], grips[s][1], grips[s][2]) for s, sgn in SIDES}
    return base(T, legs, hands, knees={"l": FWD, "r": FWD}, elbows={s: DOWN + FWD * 0.35 + X * (0.6 * sgn) for s, sgn in SIDES},
                shrug=shrug, flex=flex, grip=1.3)


def straight_drop(poser, half, elbow_deg=178):
    """How far below the wrists the shoulder joints hang with the elbows at `elbow_deg` (grip `half` wide)."""
    a, b = poser.len["upperarm_l"], poser.len["lowerarm_l"]
    d = math.sqrt(a * a + b * b - 2 * a * b * math.cos(rad(elbow_deg)))
    dx = half - poser.head0["upperarm_l"].x
    return math.sqrt(max(0.0, d * d - dx * dx))


def pull_up(poser, k, t):
    """Pull-up: from a dead hang with straight arms, pull until the chin clears the bar, chest toward it, then lower
    all the way."""
    half = 0.38
    drop = lerp(straight_drop(poser, half), 0.16, ease(k))
    return hang(poser, lerp(0.03, 0.13, ease(k)), drop, lean=lerp(0, -12, ease(k)), half=half)


def dead_hang(poser, k, t):
    """Dead hang, held: hanging from the bar on straight arms, body long and still."""
    half = 0.38
    return hang(poser, 0.03, straight_drop(poser, half) + 0.002 * math.sin(2 * math.pi * t * 3), half=half)


def scapular_pull_up(poser, k, t):
    """Scapular pull-up: hanging on straight arms, the shoulder blades pull down and the body rises a few centimetres
    without the elbows bending, then the shoulders rise back toward the ears."""
    half = 0.45
    drop = lerp(straight_drop(poser, half, 179), straight_drop(poser, half, 153), ease(k))
    return hang(poser, 0.03, drop, half=half, shrug=rad(lerp(22, -8, ease(k))))


def negative_pull_up(poser, k, t):
    """Negative pull-up: start at the top with the chin over the bar, lower slowly for three seconds to a dead hang,
    then step back up to the top."""
    half = 0.38
    drop = lerp(0.16, straight_drop(poser, half), k)
    return hang(poser, lerp(0.13, 0.03, k), drop, lean=lerp(-12, 0, k), half=half)


def _hang_legs(poser, k, hip_deg, knee_deg, lean):
    """Hanging leg positions: thighs raised `hip_deg` from straight down, knees bent `knee_deg`."""
    half = 0.38
    p = hang(poser, 0.04, straight_drop(poser, half), lean=lean, half=half)
    T = p["torso"]
    R = T.to_3x3()
    legs = {}
    for s, sgn in SIDES:
        h = T @ poser.head0[f"thigh_{s}"]
        a = rad(hip_deg)
        thigh = R @ Vector((0, -math.sin(a), -math.cos(a)))
        knee = h + thigh * poser.len[f"thigh_{s}"]
        b = rad(hip_deg - knee_deg)
        shin = R @ Vector((0, -math.sin(b), -math.cos(b)))
        legs[s] = hanging_foot(knee + shin * poser.len[f"calf_{s}"], 0.45)
    p["feet"] = legs
    p["knee_hint"] = {s: R @ (FWD * 0.2 + Z) if knee_deg > 20 else R @ FWD for s, sgn in SIDES}
    return p


def hanging_knee_raise(poser, k, t):
    """Hanging knee raise: from a still hang, the knees drive up past the hips toward the chest, then lower slowly."""
    e = ease(k)
    return _hang_legs(poser, k, lerp(4, 118, e), lerp(4, 100, e), lerp(0, -10, e))


def hanging_leg_raise(poser, k, t):
    """Hanging leg raise: straight legs rise from a still hang to level with the hips, then lower slowly."""
    e = ease(k)
    return _hang_legs(poser, k, lerp(4, 96, e), 2, lerp(0, -12, e))


def toes_to_bar(poser, k, t):
    """Toes to bar: hanging, straight legs swing up until the toes touch the bar, the body leaning back, then lower."""
    e = ease(k)
    return _hang_legs(poser, k, lerp(4, 152, e), 6, lerp(0, -28, e))


def front_lever(poser, k, t, angle=None):
    """Front lever: hanging from the bar on straight arms, the body held straight and level, face up."""
    g = rad(angle if angle is not None else 0.0)  # body angle below horizontal… 0 = level, 90 = hanging
    grips = hang_grip(0.38)
    wrists = {s: wrist_for(*grips[s]) for s, sgn in SIDES}
    # Body line from the shoulders toward the feet: level (+Y) down to hanging (-Z).
    body = Vector((0, math.cos(g), -math.sin(g)))
    q = orient(-body, -X)
    arm_back = Vector((0, 0.27 * math.cos(g) + 0.03 * math.sin(g), 0))
    drop = math.sqrt(max(0.0, 0.534 ** 2 - (0.38 - 0.196) ** 2 - arm_back.y ** 2))
    sh = Vector((-poser.head0["upperarm_l"].x, wrists["l"].y + arm_back.y, wrists["l"].z - drop))
    T = torso_to(poser, "upperarm_l", sh, q)
    legs = {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + body * 0.885, 0.7) for s, sgn in SIDES}
    hands = {s: hand(wrists[s], Z, FWD) for s, sgn in SIDES}
    return base(T, legs, hands, knees={"l": Z, "r": Z}, elbows={s: DOWN + X * (0.5 * sgn) for s, sgn in SIDES}, grip=1.3,
                neck=-rad(10) * math.cos(g))


def front_lever_hold(poser, k, t):
    return front_lever(poser, k, t, 1.0 + 0.6 * math.sin(2 * math.pi * t * 3))


def front_lever_raise(poser, k, t):
    """Front lever raise: from a dead hang, the straight body swings up on straight arms until it's level, then
    lowers."""
    return front_lever(poser, k, t, lerp(88, 0, ease(k)))


DIP_Z = 1.35
# Dip bottom: (shoulders above the wrists, shoulders in front of them), m: upper arms about level, elbows near 75°
DIP_BOTTOM = {"chest": (0.25, 0.20), "triceps": (0.29, 0.12)}


def dip_hands():
    return {s: (Vector((sgn * 0.27, 0.0, DIP_Z + 0.02)), FWD, DOWN) for s, sgn in SIDES}


def on_dip_bars(poser, drop, lean, legs_fn, fwd=0.0):
    """Supported on the dip bars: shoulders `drop` m above the wrists and `fwd` m in front of them."""
    grips = dip_hands()
    wrists = {s: wrist_for(*grips[s]) for s, sgn in SIDES}
    sh = Vector((poser.head0["upperarm_l"].x, wrists["l"].y + 0.02 - fwd, wrists["l"].z + drop))
    T = torso_to(poser, "upperarm_l", sh, rotx(lean))
    hands = {s: hand(wrists[s], FWD, DOWN, grip=1.25) for s, sgn in SIDES}
    return base(T, legs_fn(T), hands, knees={"l": FWD, "r": FWD}, elbows={s: BACK + X * (0.25 * sgn) for s, sgn in SIDES})


def chest_dip(poser, k, t):
    """Chest dip: supported on straight arms on the bars, leaning a little forward; lower until the shoulders drop
    below the elbows, then press back up to locked arms."""
    e = ease(k)
    top = straight_drop(poser, 0.27, 177)

    def legs(T):
        out = {}
        for s, sgn in SIDES:
            h = T @ poser.head0[f"thigh_{s}"]
            knee = h + Vector((0, -0.25, -1)).normalized() * poser.len[f"thigh_{s}"]
            out[s] = hanging_foot(knee + Vector((sgn * -0.02, 1, -0.55)).normalized() * poser.len[f"calf_{s}"], 0.5)
        return out
    return on_dip_bars(poser, lerp(top, DIP_BOTTOM["chest"][0], e), lerp(12, 26, e), legs, lerp(0.0, DIP_BOTTOM["chest"][1], e))


def l_sit(poser, k, t):
    """L-sit, held, on the dip bars: straight arms, torso upright, straight legs held out level in front."""
    b = 0.6 * math.sin(2 * math.pi * t * 3)

    def legs(T):
        return {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + Vector((0, -1, math.sin(rad(2 + b)))).normalized() * 0.884, 0.6)
                for s, sgn in SIDES}
    return on_dip_bars(poser, straight_drop(poser, 0.27, 177), 4, legs)


ROW_BAR = 1.05


def inverted_row(poser, k, t):
    """Inverted row: hanging under a bar at hip height, heels on the floor and body straight; pull the chest to the
    bar, then lower to straight arms."""
    wl = wrist_for(Vector((0.36, 0, ROW_BAR)), Z, FWD)
    heel_y = -0.84

    def make(phi):
        up = Vector((0, math.cos(rad(phi)), math.sin(rad(phi))))
        feet = {s: {"ankle": Vector((sgn * 0.11, heel_y, 0.075)), "rot": rotx(-78)} for s, sgn in SIDES}
        return body_line(poser, "thigh_l", feet["l"]["ankle"] + up * 0.886, up), feet
    bottom = solve(lambda f: (at(make(f)[0], poser, "upperarm_l") - wl).length, 10, 46, 0.534)
    T, feet = make(lerp(bottom, 37, ease(k)))
    hands = {s: hand(wrist_for(Vector((0.36 * sgn, 0, ROW_BAR)), Z, FWD), Z, FWD) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": Z, "r": Z}, elbows={s: DOWN + X * (0.7 * sgn) + BACK * 0.2 for s, sgn in SIDES}, grip=1.3,
                neck=rad(10))


def handstand(poser, k, t):
    """Handstand, held: on straight arms, hands under the shoulders, body stacked straight upside down."""
    b = 0.5 * math.sin(2 * math.pi * t * 3)
    q = orient(Vector((0, math.sin(rad(2 + b)), -1)), X)
    sh = Vector((poser.head0["upperarm_l"].x, 0.0, 0.035 + straight_drop(poser, 0.24, 178)))
    T = torso_to(poser, "upperarm_l", sh, q)
    body = -(q.to_matrix() @ Z)
    legs = {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + body * 0.884, 0.7) for s, sgn in SIDES}
    hands = {s: floor_hand(Vector((sgn * 0.24, 0.0, 0.035))) for s, sgn in SIDES}
    return base(T, legs, hands, knees={"l": FWD, "r": FWD}, elbows={"l": BACK, "r": BACK}, neck=-rad(25))


ANCHOR = Vector((0, 1.75, 2.55))


def suspension_jackknife(poser, k, t):
    """Suspension jackknife: in a high plank with the feet in the straps, pull the knees in under the chest, then push
    the legs back out straight."""
    e = ease(k)
    tau = rad(lerp(0, 24, e))
    up = Vector((0, -math.cos(tau), -math.sin(tau)))
    sh = Vector((poser.head0["upperarm_l"].x, 0.0, 0.035 + straight_drop(poser, 0.22, 178)))
    T = torso_to(poser, "upperarm_l", sh, orient(up))
    feet, cables = {}, []
    for s, sgn in SIDES:
        a = lerp(Vector((sgn * 0.09, 1.36, 0.55)), Vector((sgn * 0.09, 0.66, 0.46)), e)
        feet[s] = hanging_foot(a, 0.9)
        cables.append((ANCHOR + X * (0.05 * sgn), a + Vector((0, 0.02, 0.04))))
    hands = {s: floor_hand(Vector((sgn * 0.22, 0.0, 0.035))) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": DOWN, "r": DOWN}, elbows={"l": BACK, "r": BACK}, neck=-rad(10), cables=cables)


# ---------------------------------------------------------------- batch 4: cables

def pulley_at(x, y, z):
    """Where kit.cable_tower puts the pulley of a tower at (x, y) with the pulley at height z."""
    return Vector((x, y, z)) + Vector((-x, -y, 0)).normalized() * 0.1


def towers(*specs, handles=()):
    """Kit builder: cable towers at (x, y, pulley z), plus handles ((kind, name), ...) that move with the hands."""
    def build():
        out = {f"Tower{i}": kit.cable_tower((x, y), z)[0] for i, (x, y, z) in enumerate(specs)}
        out.update({name: kit.handle(kind, name) for kind, name in handles})
        return out
    return build


ROPE = 0.011


def rope(pul, grips, reach=0.18):
    """A rope attachment: two rope ends from the hands to a knot, and the cable from the knot to the pulley."""
    mid = (grips[0] + grips[1]) / 2
    knot = mid + (pul - mid).normalized() * reach
    return [(pul, knot)] + [(g, knot, ROPE) for g in grips]


PUSHDOWN = (0, -0.6, 2.05)


def triceps_pushdown(poser, k, t):
    """Triceps pushdown on a high cable: elbows pinned at the sides, the bar pushed down until the arms are straight,
    then back up to about a right angle."""
    T = torso(poser, lean=10, move=(0, 0.04, 0))
    phi = rad(lerp(96, 6, ease(k)))
    hands, grips = {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        elbow = sh + Vector((-sgn * 0.04, -0.2, -1)).normalized() * poser.len[f"upperarm_{s}"]
        f = Vector((-sgn * 0.22, -math.sin(phi), -math.cos(phi))).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        hands[s] = hand(wrist, f, X.cross(f), elbow=elbow)
        grips.append(grip_at(wrist, f, X.cross(f)))
    center = (grips[0] + grips[1]) / 2
    return base(T, stance(poser, 0.15, 8), hands, grip=1.3, props={"Handle": Matrix.Translation(center)},
                cables=[(pulley_at(*PUSHDOWN), center)])


FACE_PULL = (0, -1.4, 1.62)


def face_pull(poser, k, t):
    """Face pull with a rope at face height: from straight arms, pull the rope apart toward the face, elbows high and
    wide (a little in front of the shoulders), hands finishing beside the ears."""
    T = torso(poser, lean=-4)
    e = ease(k)
    pul = pulley_at(*FACE_PULL)
    hands, grips = {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        wrist = lerp(sh + Vector((-sgn * 0.13, -0.50, 0.03)), sh + Vector((sgn * 0.07, -0.05, 0.19)), e)
        f = lerp(FWD, Z, e).normalized()
        palm = lerp(-sgn * X, FWD, e).normalized()
        hands[s] = hand(wrist, f, palm)
        grips.append(grip_at(wrist, f, palm))
    return base(T, stance(poser, 0.15, 8), hands, elbows={s: X * (0.8 * sgn) + FWD * 0.55 + DOWN * 0.05 for s, sgn in SIDES}, grip=1.3,
                cables=rope(pul, grips))


STRAIGHT_ARM = (0, -1.1, 2.2)


def straight_arm_pulldown(poser, k, t):
    """Straight-arm pulldown: hinged slightly forward, arms nearly straight, the bar sweeps from overhead down to the
    thighs, then back up."""
    T = torso(poser, lean=26, move=(0, 0.1, -0.03))
    a = rad(lerp(126, 14, ease(k)))
    hands, grips = {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((-sgn * 0.05, -math.sin(a), -math.cos(a))).normalized()
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        f = Vector((-sgn * 0.05, -math.sin(a - rad(14)), -math.cos(a - rad(14)))).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        hands[s] = hand(wrist, f, X.cross(f), elbow=elbow)
        grips.append(grip_at(wrist, f, X.cross(f)))
    center = (grips[0] + grips[1]) / 2
    return base(T, stance(poser, 0.15, 8), hands, knees={"l": FWD + X * 0.1, "r": FWD - X * 0.1}, grip=1.3,
                props={"Handle": Matrix.Translation(center)}, cables=[(pulley_at(*STRAIGHT_ARM), center)])


CROSSOVER_ONE = (-1.1, 0.05, 2.0)


def front_arm(poser, M, s, grip, palm_of, reach=0.53, straight=False):
    """For front views: a nearly straight arm from the shoulder toward `grip`, any bend pointing away from the camera,
    so the flat image shows the arm as it is. `straight`: exactly straight, for arms that point at the camera on the
    way (a bend there projects as a large, false change of elbow angle)."""
    sh = poser.shoulder(M, s)
    d = (Vector(grip) - sh).normalized()
    if straight:
        elbow = sh + d * poser.len[f"upperarm_{s}"]
        wrist = elbow + d * poser.len[f"lowerarm_{s}"]
        return hand(wrist, d, palm_of(d), elbow=elbow), grip_at(wrist, d, palm_of(d))
    wrist = sh + d * reach
    return hand(wrist, d, palm_of(d)), grip_at(wrist, d, palm_of(d))


def cable_crossover_one(poser, k, t):
    """Single-arm cable crossover, seen from the front: the right hand sweeps from up and out toward the high pulley,
    down and across to in front of the left hip, arm nearly straight; left hand on the hip."""
    T = torso(poser, lean=6)
    pul = pulley_at(*CROSSOVER_ONE)
    p = base(T, stance(poser, 0.17, 8), grip=1.3, elbow_hint={"l": BACK, "r": BACK + DOWN * 0.2})
    M = poser.trunk(p)
    sh = poser.shoulder(M, "r")
    target = path([sh + (pul - sh).normalized(), sh + Vector((0.2, -0.75, -0.25)), Vector((0.06, -0.32, 0.96))], ease(k))
    right, grip = front_arm(poser, M, "r", target, lambda d: (FWD - d * d.dot(FWD)) + DOWN * 0.4, straight=True)
    p["hands"] = {"l": on_hips(poser, M, "l"), "r": right}
    p["props"] = {"Handle.R": held(right["wrist"], right["fingers"], right["palm"])}
    p["cables"] = [(pul, grip)]
    return p


LATERAL_CABLE = (0.75, 0.15, 0.15)


def cable_lateral_raise(poser, k, t):
    """Single-arm cable lateral raise, seen from the front: the cable from a low pulley on the left crosses in front of
    the body; the right arm rises out to the side to shoulder height, elbow soft."""
    T = torso(poser, lean=3, move=(-0.02, 0, 0))
    pul = pulley_at(*LATERAL_CABLE)
    p = base(T, stance(poser, 0.16, 8), grip=1.3)
    M = poser.trunk(p)
    sh = poser.shoulder(M, "r")
    a = rad(lerp(-6, 88, ease(k)))
    u = Vector((-math.sin(a), -0.15, -math.cos(a))).normalized()
    elbow = sh + u * poser.len["upperarm_r"]
    af = a - rad(12)
    f = Vector((-math.sin(af), -0.2, -math.cos(af))).normalized()
    wrist = elbow + f * poser.len["lowerarm_r"]
    palm = Vector((math.cos(af), 0, -math.sin(af)))
    p["hands"] = {"l": on_hips(poser, M, "l"), "r": hand(wrist, f, palm, elbow=elbow)}
    p["props"] = {"Handle.R": held(wrist, f, palm)}
    p["cables"] = [(pul, grip_at(wrist, f, palm))]
    return p


Y_RAISE = ((-0.85, 0.12, 0.15), (0.85, 0.12, 0.15))


def y_raise(poser, k, t):
    """Standing Y raise with crossed cables from two low pulleys, seen from the front: straight arms rise from crossed
    in front of the hips up and out into a Y above the head."""
    T = torso(poser, lean=4)
    a = rad(lerp(-14, 138, ease(k)))
    hands, props, cables = {}, {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((sgn * math.sin(a), -0.18, -math.cos(a))).normalized()
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        f = Vector((sgn * math.sin(a - rad(6)), -0.2, -math.cos(a - rad(6)))).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        palm = Vector((-sgn * math.cos(a), 0, -math.sin(a)))
        hands[s] = hand(wrist, f, palm, elbow=elbow)
        props[f"Handle.{s.upper()}"] = held(wrist, f, palm)
        cables.append((pulley_at(*Y_RAISE[0 if s == "l" else 1]), grip_at(wrist, f, palm)))
    return base(T, stance(poser, 0.17, 8), hands, grip=1.3, props=props, cables=cables)


REVERSE_FLY_CABLE = (0.95, 0.0, 1.42)


def cable_reverse_fly_one(poser, k, t):
    """Single-arm cable reverse fly, seen from the front: the cable at shoulder height on the left; the nearly straight
    right arm sweeps from in front of the chest out to the right side, level."""
    T = torso(poser, lean=4)
    pul = pulley_at(*REVERSE_FLY_CABLE)
    p = base(T, stance(poser, 0.17, 8), grip=1.3, elbow_hint={"l": BACK, "r": BACK})
    M = poser.trunk(p)
    sh = poser.shoulder(M, "r")
    a = rad(lerp(-30, 84, ease(k)))
    right, grip = front_arm(poser, M, "r", sh + Vector((-math.sin(a), -math.cos(a), -0.08)), lambda d: DOWN, straight=True)
    p["hands"] = {"l": on_hips(poser, M, "l"), "r": right}
    p["props"] = {"Handle.R": held(right["wrist"], right["fingers"], right["palm"])}
    p["cables"] = [(pul, grip)]
    return p


ADDUCTION = (0.9, 0.05, 0.12)


def cable_hip_adduction(poser, k, t):
    """Standing cable hip adduction, seen from the front: a cuff on the left ankle; on the right leg, the straight left
    leg sweeps in from out to the side to just across the standing foot."""
    T = torso(poser, lean=2, move=(-0.04, 0, 0))
    right = planted(poser, "r", stance(poser, 0.11, 6)["r"]["ankle"], 6)
    hip = T @ poser.head0["thigh_l"]
    a = rad(lerp(28, -9, ease(k)))
    ankle = hip + Vector((math.sin(a), -0.06, -math.cos(a))).normalized() * 0.865
    p = base(T, {"l": hanging_foot(ankle, 0.1), "r": right}, knees={"l": FWD, "r": FWD}, cables=[(pulley_at(*ADDUCTION), ankle + Vector((0, 0, 0.03)))])
    return with_hands(poser, p, lambda M, s, sgn: on_hips(poser, M, s))


CRUNCH_CABLE = (0, -0.5, 2.0)


def cable_crunch(poser, k, t):
    """Kneeling cable crunch: kneeling under a high pulley, the rope held beside the head; the spine curls down,
    elbows toward the knees, while the hips stay put."""
    knee = Vector((0.12, 0.22, 0.05))
    hip = knee + Vector((0, math.sin(rad(8)), math.cos(rad(8)))) * poser.len["thigh_l"]
    T = torso_to(poser, "thigh_l", hip, rotx(lerp(12, 22, ease(k))))
    feet = {s: hanging_foot(Vector((sgn * 0.12, knee.y + 0.445, 0.085)), 0.9) for s, sgn in SIDES}
    p = base(T, feet, knees={"l": DOWN + FWD * 0.2, "r": DOWN + FWD * 0.2}, flex=rad(lerp(0, 72, ease(k))), neck=rad(lerp(22, 28, k)), grip=1.3)
    M = poser.trunk(p)
    H = M["head"] @ poser.rest["head"].inverted()
    R = H.to_3x3()
    hands, grips = {}, []
    for s, sgn in SIDES:
        wrist = H @ Vector((sgn * 0.11, poser.head0["head"].y - 0.02, poser.head0["head"].z - 0.04))  # beside the jaw
        hands[s] = hand(wrist, R @ Z, R @ (-sgn * X))
        grips.append(grip_at(wrist, R @ Z, R @ (-sgn * X)))
    p["hands"] = hands
    p["elbow_hint"] = {s: R @ (FWD + DOWN + X * (0.4 * sgn)) for s, sgn in SIDES}
    p["cables"] = rope(pulley_at(*CRUNCH_CABLE), grips, 0.2)
    return p


OVERHEAD_CURL = ((1.05, 0.0, 1.85), (-1.05, 0.0, 1.85))


def overhead_cable_curl(poser, k, t):
    """Overhead cable curl between two high pulleys, seen from the front: upper arms held out level to the sides; the
    hands curl in toward the head, palms up, then extend."""
    T = torso(poser, lean=1)
    psi = rad(lerp(12, 134, ease(k)))
    hands, props, cables = {}, {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        elbow = sh + Vector((sgn, -0.05, 0.05)).normalized() * poser.len[f"upperarm_{s}"]
        f = Vector((sgn * math.cos(psi), -0.06, math.sin(psi))).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        palm = Vector((-sgn * math.sin(psi), 0, math.cos(psi)))
        hands[s] = hand(wrist, f, palm, elbow=elbow)
        props[f"Handle.{s.upper()}"] = held(wrist, f, palm)
        cables.append((pulley_at(*OVERHEAD_CURL[0 if s == "l" else 1]), grip_at(wrist, f, palm)))
    return base(T, stance(poser, 0.17, 8), hands, grip=1.3, props=props, cables=cables)


SQUAT_ROW = (0, -1.35, 1.05)


def squat_row(poser, k, t):
    """Squat row on a mid cable: squat to about parallel with arms reaching to the pulley, stand back up, then row the
    bar to the ribs and let the arms straighten again."""
    sq = segment(t, 0.08, 0.36) - segment(t, 0.44, 0.66)
    row = segment(t, 0.62, 0.80) - segment(t, 0.86, 0.97)
    T = torso(poser, lean=lerp(4, 30, sq), move=(0, lerp(0, 0.17, sq), lerp(0, -0.52, sq)))
    pul = pulley_at(*SQUAT_ROW)
    M = poser.trunk({"torso": T})
    R = T.to_3x3()
    hands, grips = {}, []
    for s, sgn in SIDES:
        sh = poser.shoulder(M, s)
        reach = sh + (Vector((0, pul.y, pul.z)) + X * (0.16 * sgn) - sh).normalized() * 0.53
        ribs = T @ Vector((sgn * 0.16, poser.head0["pelvis"].y - 0.17, poser.head0["pelvis"].z + 0.24))
        wrist = lerp(reach, ribs, row)
        f = (Vector((0, pul.y, pul.z)) - wrist).normalized()
        hands[s] = hand(wrist, f, X.cross(f))
        grips.append(grip_at(wrist, f, X.cross(f)))
    center = (grips[0] + grips[1]) / 2
    return base(T, stance(poser, 0.19, 12), hands, knees={"l": FWD + X * 0.3, "r": FWD - X * 0.3},
                elbows={s: BACK + DOWN * 0.4 + X * (0.3 * sgn) for s, sgn in SIDES}, grip=1.3,
                props={"Handle": Matrix.Translation(center)}, cables=[(pul, center)])


def band_pullaparts(poser, k, t):
    """Band pull-apart, seen from the front: nearly straight arms in front at shoulder height holding a band, pulled
    apart until the arms are out to the sides, then back."""
    p = base(torso(poser, lean=1), stance(poser, 0.15, 8), grip=1.2, elbow_hint={"l": BACK, "r": BACK})
    M = poser.trunk(p)
    hands, grips = {}, []
    for s, sgn in SIDES:
        sh = poser.shoulder(M, s)
        d = lerp(Vector((-sgn * 0.06, -1, -0.22)).normalized(), Vector((sgn * 0.95, -0.25, -0.05)).normalized(), ease(k))
        hands[s], g = front_arm(poser, M, s, sh + d, lambda f: DOWN, straight=True)
        grips.append(g)
    p["hands"] = hands
    p["cables"] = [(grips[0], grips[1], 0.009)]
    return p


FLY_TOWERS = ((1.05, 0.15, 1.95), (-1.05, 0.15, 1.95))


def cable_fly(poser, k, t):
    """Cable fly crossover between two high pulleys, seen from the front: nearly straight arms, wide and up toward the
    pulleys, sweep down and together in front of the hips, then open again."""
    p = base(torso(poser, lean=12, move=(0, -0.05, 0)), stance(poser, 0.17, 8), grip=1.3, elbow_hint={"l": BACK, "r": BACK})
    M = poser.trunk(p)
    hands, props, cables = {}, {}, []
    for s, sgn in SIDES:
        pul = pulley_at(*FLY_TOWERS[0 if s == "l" else 1])
        sh = poser.shoulder(M, s)
        target = path([sh + (pul - sh).normalized(), sh + Vector((sgn * 0.45, -0.75, -0.3)), Vector((sgn * 0.07, -0.34, 1.0))], ease(k))
        hands[s], g = front_arm(poser, M, s, target, lambda d: (FWD - d * d.dot(FWD)) + DOWN * 0.4)
        props[f"Handle.{s.upper()}"] = held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"])
        cables.append((pul, g))
    p.update(hands=hands, props=props, cables=cables)
    return p


# ---------------------------------------------------------------- batch 5: machines

def seated(poser, seat_y, seat_z, lean=0.0):
    """Sitting on a seat whose top is at seat_z, hip joints over y = seat_y, leaned `lean` degrees (back < 0)."""
    hip0 = poser.head0["thigh_l"]
    T0 = torso(poser, lean=lean)
    h = T0 @ hip0
    return Matrix.Translation(Vector((0, seat_y - h.y, seat_z + 0.095 - h.z))) @ T0


def seated_feet(poser, T, reach=0.47, width=0.16, toe_out=8):
    hip_y = (T @ poser.head0["thigh_l"]).y
    return {s: planted(poser, s, (sgn * width, hip_y - reach, poser.head0["foot_l"].z), toe_out) for s, sgn in SIDES}


def side_handles(poser, T, out=0.30, fwd=0.04, up=0.0):
    """Hands on handles beside the seat."""
    h = T @ poser.head0["thigh_l"]
    return {s: hand(Vector((sgn * out, h.y - fwd, h.z + up)), DOWN + FWD * 0.3, -sgn * X, grip=1.2) for s, sgn in SIDES}


def lever(pivot, to, r=0.018):
    return (Vector(pivot), Vector(to), r, "frame")


LPD_PULLEY = Vector((0, -0.06, 2.38))


def lat_pulldown(poser, k, t):
    """Lat pulldown: seated with thighs under the pads, a wide overhand grip; the bar comes down in front of the face
    to the upper chest, chest up and leaning back slightly, then rises to straight arms."""
    e = ease(k)
    T = seated(poser, 0.05, 0.46, lean=lerp(-8, -16, e))
    sh = at(T, poser, "upperarm_l")
    half = 0.42
    top_w = Vector((half, sh.y - 0.06, reach_z(sh, (half, sh.y - 0.06), 0.533, up=True)))
    top = grip_at(top_w, Z, FWD) - X * half
    bottom = Vector((0, sh.y - 0.17, sh.z - 0.05))
    bar = path([top, (top + bottom) / 2 + FWD * 0.06, bottom], e)
    hands = {s: hand(wrist_for(bar + X * (half * sgn), Z, FWD), Z, FWD) for s, sgn in SIDES}
    return base(T, seated_feet(poser, T, 0.50, 0.17), hands, knees={"l": FWD + X * 0.1, "r": FWD - X * 0.1},
                elbows={s: DOWN + X * (0.7 * sgn) + BACK * 0.25 for s, sgn in SIDES}, grip=1.3, neck=-rad(10) * e,
                props={"Handle": Matrix.Translation(bar)}, cables=[(LPD_PULLEY, bar)])


def lat_pulldown_kit():
    parts = kit.seat_parts(0.05, 0.46) + kit.stack_parts(0, -0.78, 2.3)
    parts += [kit.cyl(0.05, 0.42, kit.pad(), axis="X", at=(0, -0.30, 0.76)), kit.box((0.06, 0.06, 0.4), (0, -0.30, 0.56), kit.frame()),
              kit.box((0.08, 0.8, 0.06), (0, -0.4, 2.42), kit.frame()), kit.cyl(0.05, 0.03, kit.steel(), axis="X", at=tuple(LPD_PULLEY))]
    return {"Machine": kit.machine("Lat pulldown", parts), "Handle": kit.lat_bar()}


ROW_PULLEY = Vector((0, -1.12, 0.44))


def seated_cable_row(poser, k, t):
    """Seated cable row: feet braced, knees soft, torso upright; the bar rows from straight arms to the stomach, elbows
    close and travelling back, then the arms straighten again."""
    e = ease(k)
    T = seated(poser, 0.12, 0.40, lean=lerp(10, -4, e))
    feet = {s: {"ankle": Vector((sgn * 0.15, -0.60, 0.30)), "rot": rotx(-68) @ Quaternion(Z, sgn * rad(8))} for s, sgn in SIDES}
    M = poser.trunk({"torso": T})
    hands, grips = {}, []
    for s, sgn in SIDES:
        sh = poser.shoulder(M, s)
        reach = sh + (ROW_PULLEY + X * (0.15 * sgn) - sh).normalized() * 0.53
        belly = T @ Vector((sgn * 0.15, poser.head0["pelvis"].y - 0.17, poser.head0["pelvis"].z + 0.18))
        wrist = lerp(reach, belly, e)
        f = (ROW_PULLEY - wrist).normalized()
        hands[s] = hand(wrist, f, DOWN)
        grips.append(grip_at(wrist, f, DOWN))
    center = (grips[0] + grips[1]) / 2
    return base(T, feet, hands, knees={"l": Z + FWD * 0.3, "r": Z + FWD * 0.3}, elbows={s: BACK + DOWN * 0.6 + X * (0.2 * sgn) for s, sgn in SIDES},
                grip=1.3, props={"Handle": Matrix.Translation(center)}, cables=[(ROW_PULLEY, center)])


def seated_row_kit():
    parts = [kit.box((0.32, 1.1, 0.07), (0, -0.05, 0.365), kit.pad(), 0.02), kit.box((0.07, 0.9, 0.33), (0, -0.05, 0.165), kit.frame()),
             kit.box((0.5, 0.05, 0.36), (0, -0.70, 0.26), kit.frame(), tilt=("X", rad(-22)))]
    parts += kit.stack_parts(0, -1.25, 1.6) + [kit.cyl(0.05, 0.03, kit.steel(), axis="X", at=tuple(ROW_PULLEY))]
    return {"Machine": kit.machine("Seated row", parts), "Handle": kit.handle("bar")}


LP_RECLINE, LP_SLED = 42, 45


def leg_press_frame(poser):
    up = Vector((0, math.cos(rad(LP_RECLINE)), math.sin(rad(LP_RECLINE))))
    T = torso_to(poser, "thigh_l", Vector((poser.head0["thigh_l"].x, 0.0, 0.46)), orient(up))
    s_dir = Vector((0, -math.cos(rad(LP_SLED)), math.sin(rad(LP_SLED))))
    n_dir = Vector((0, math.sin(rad(LP_SLED)), math.cos(rad(LP_SLED))))
    return T, s_dir, n_dir


def leg_press(poser, k, t, calf=False):
    """45° leg press: back flat on the pad, feet shoulder-width on the sled; lower until the knees are well bent, then
    press back up without locking out."""
    e = ease(k)
    T, s_dir, n_dir = leg_press_frame(poser)
    feet = {}
    base_rot = rotx(-135)
    for s, sgn in SIDES:
        hip = T @ poser.head0[f"thigh_{s}"]
        if calf:
            ankle = hip + s_dir * 0.873 + n_dir * 0.03 + X * (sgn * 0.02)
            q = Quaternion(Z, sgn * rad(10)) @ rotx(-135 + lerp(-8, 28, e))
        else:
            ankle = hip + s_dir * lerp(0.55, 0.872, e) + n_dir * 0.06 + X * (sgn * 0.06)  # knees about 82° at the bottom
            q = Quaternion(Z, sgn * rad(14)) @ base_rot
        feet[s] = {"ankle": ankle, "rot": q}
    balls = [feet[s]["ankle"] + feet[s]["rot"].to_matrix() @ (poser.head0[f"ball_{s}"] - poser.head0[f"foot_{s}"]) for s in ("l", "r")]
    soles = (balls[0] + balls[1]) / 2
    plate = soles + s_dir * 0.05 + n_dir * (0.02 if calf else 0.10)
    sled = Matrix.Translation(plate) @ Y.rotation_difference(-s_dir).to_matrix().to_4x4()
    hands = {s: hand((T @ poser.head0[f"thigh_{s}"]) + Vector((sgn * 0.2, 0.08, 0.0)), FWD, -sgn * X, grip=1.2) for s, sgn in SIDES}
    return base(T, feet, hands, knees={s: n_dir + X * (0.08 * sgn) for s, sgn in SIDES}, elbows={s: X * sgn + DOWN for s, sgn in SIDES},
                neck=rad(10), props={"Sled": sled})


def calf_press(poser, k, t):
    """Calf press on the leg press: legs straight, the balls of the feet on the sled's lower edge; the ankles push the
    sled away, then let it back as far as they can."""
    return leg_press(poser, k, t, calf=True)


def leg_press_kit():
    s_dir = Vector((0, -math.cos(rad(LP_SLED)), math.sin(rad(LP_SLED))))
    up = Vector((0, math.cos(rad(LP_RECLINE)), math.sin(rad(LP_RECLINE))))
    parts = [kit.box((0.5, 0.42, 0.07), (0, 0.06, 0.36), kit.pad(), 0.02),
             kit.box((0.5, 0.08, 0.75), tuple(Vector((0, 0.06, 0.36)) + up * 0.4 + Vector((0, 0.1, -0.06))), kit.pad(), 0.02, tilt=("X", -rad(90 - LP_RECLINE))),
             kit.box((0.6, 1.9, 0.06), (0, -0.35, 0.03), kit.frame())]
    for x in (-0.48, 0.48):
        a = Vector((x, -0.15, 0.35))
        parts.append(kit.rod(tuple(a), tuple(a + s_dir * 1.7), 0.03, kit.steel()))
        parts.append(kit.rod(tuple(a + s_dir * 1.6), (x, a.y + s_dir.y * 1.6, 0.03), 0.04, kit.frame()))
    parts.append(kit.box((0.08, 0.08, 0.36), (0, 0.06, 0.18), kit.frame()))
    return {"Machine": kit.machine("Leg press", parts), "Sled": kit.sled()}


def leg_extension(poser, k, t):
    """Leg extension: seated against the pad, shins under the roller; the knees straighten fully, then lower under
    control to about a right angle."""
    e = ease(k)
    T = seated(poser, 0.08, 0.50, lean=-8)
    phi = rad(lerp(92, 6, e))
    feet, pads, levers = {}, [], []
    for s, sgn in SIDES:
        hip = T @ poser.head0[f"thigh_{s}"]
        knee = hip + Vector((0, -1, -0.03)).normalized() * poser.len[f"thigh_{s}"]
        shin = Vector((0, -math.cos(phi), -math.sin(phi)))
        feet[s] = hanging_foot(knee + shin * poser.len[f"calf_{s}"], 0.05)
        pads.append(knee + shin * 0.40 + Vector((0, -math.sin(phi), math.cos(phi))) * 0.075)
    pad = (pads[0] + pads[1]) / 2
    knee_mid = T @ poser.head0["thigh_l"] + Vector((0, -0.44, -0.01))
    p = base(T, feet, side_handles(poser, T), knees={"l": FWD, "r": FWD}, elbows={s: BACK + X * (0.3 * sgn) for s, sgn in SIDES},
             props={"Pad": Matrix.Translation(Vector((0, pad.y, pad.z)))},
             cables=[lever((0.3, knee_mid.y, knee_mid.z), (0.3, pad.y, pad.z))])
    return p


def leg_extension_kit():
    parts = kit.seat_parts(0.0, 0.50, (0.44, 0.48)) + kit.back_parts(0.24, 0.50, rad(10)) + kit.stack_parts(0.0, 0.62, 1.4)
    parts.append(kit.box((0.12, 0.12, 0.4), (0.32, -0.38, 0.30), kit.frame()))
    return {"Machine": kit.machine("Leg extension", parts), "Pad": kit.pad_roller()}


def lying_leg_curl(poser, k, t):
    """Lying leg curl: face down on the pad, knees just past its end, roller on the back of the ankles; the heels curl
    up toward the glutes, then lower under control."""
    e = ease(k)
    T = torso_to(poser, "pelvis", Vector((0, 0.0, 0.62 + 0.12)), orient(Vector((0, -1, 0))))
    phi = rad(lerp(8, 114, e))
    feet, pads = {}, []
    for s, sgn in SIDES:
        hip = T @ poser.head0[f"thigh_{s}"]
        knee = hip + Vector((0, 1, -0.08)).normalized() * poser.len[f"thigh_{s}"]
        shin = Vector((0, math.cos(phi), math.sin(phi)))
        feet[s] = hanging_foot(knee + shin * poser.len[f"calf_{s}"], 0.35)
        pads.append(knee + shin * 0.40 + Vector((0, -math.sin(phi), math.cos(phi))) * 0.07)
    pad = (pads[0] + pads[1]) / 2
    knee_mid = (T @ poser.head0["thigh_l"]) + Vector((0, 0.44, -0.04))
    sh = at(T, poser, "upperarm_l")
    hands = {s: hand(Vector((sgn * 0.26, sh.y - 0.2, 0.56)), DOWN + FWD * 0.2, -sgn * X, grip=1.2) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": DOWN, "r": DOWN}, elbows={s: X * sgn + Z for s, sgn in SIDES}, neck=-rad(15),
                props={"Pad": Matrix.Translation(Vector((0, pad.y, pad.z)))}, cables=[lever((0.3, knee_mid.y, knee_mid.z), (0.3, pad.y, pad.z))])


def lying_leg_curl_kit():
    parts = [kit.box((0.36, 1.25, 0.08), (0, -0.35, 0.58), kit.pad(), 0.02), kit.box((0.08, 1.0, 0.5), (0, -0.35, 0.29), kit.frame()),
             kit.box((0.6, 1.4, 0.04), (0, -0.25, 0.02), kit.frame()), kit.box((0.12, 0.12, 0.55), (0.32, 0.40, 0.29), kit.frame())]
    return {"Machine": kit.machine("Leg curl", parts), "Pad": kit.pad_roller()}


def seated_leg_curl(poser, k, t):
    """Seated leg curl: leaning back on the pad, thighs held down, roller behind the ankles; the heels pull down and
    back under the seat, then the legs straighten slowly."""
    e = ease(k)
    T = seated(poser, 0.08, 0.50, lean=-14)
    phi = rad(lerp(8, 122, e))
    feet, pads = {}, []
    for s, sgn in SIDES:
        hip = T @ poser.head0[f"thigh_{s}"]
        knee = hip + Vector((0, -1, 0.0)) * poser.len[f"thigh_{s}"]
        shin = Vector((0, -math.cos(phi), -math.sin(phi)))
        feet[s] = hanging_foot(knee + shin * poser.len[f"calf_{s}"], 0.1)
        pads.append(knee + shin * 0.40 + Vector((0, math.sin(phi), -math.cos(phi))) * 0.07)
    pad = (pads[0] + pads[1]) / 2
    knee_mid = (T @ poser.head0["thigh_l"]) + Vector((0, -0.44, 0.0))
    return base(T, feet, side_handles(poser, T, up=0.05), knees={"l": FWD, "r": FWD}, elbows={s: BACK + X * (0.3 * sgn) for s, sgn in SIDES},
                props={"Pad": Matrix.Translation(Vector((0, pad.y, pad.z)))}, cables=[lever((0.3, knee_mid.y, knee_mid.z), (0.3, pad.y, pad.z))])


def seated_leg_curl_kit():
    parts = kit.seat_parts(0.0, 0.50, (0.44, 0.50)) + kit.back_parts(0.26, 0.50, rad(16)) + kit.stack_parts(0.0, 0.66, 1.4)
    parts += [kit.cyl(0.05, 0.42, kit.pad(), axis="X", at=(0, -0.34, 0.75)), kit.box((0.1, 0.1, 0.5), (0.32, -0.42, 0.25), kit.frame())]
    return {"Machine": kit.machine("Seated leg curl", parts), "Pad": kit.pad_roller()}


def hip_machine(poser, k, t, opening=True):
    """Seated hip abduction or adduction, seen from the front: knees bent over the foot rests, pads against the knees;
    the knees push out (abduction) or squeeze in (adduction), then return slowly."""
    e = ease(k)
    T = seated(poser, 0.08, 0.48, lean=-12)
    a = rad(lerp(8, 47, e) if opening else lerp(44, 8, e))
    feet, props, levers = {}, {}, []
    for s, sgn in SIDES:
        hip = T @ poser.head0[f"thigh_{s}"]
        knee = hip + Vector((sgn * math.sin(a), -math.cos(a), -0.03)).normalized() * poser.len[f"thigh_{s}"]
        feet[s] = hanging_foot(knee + Vector((sgn * 0.02, 0.08, -1)).normalized() * poser.len[f"calf_{s}"], 0.2)
        side = 1 if opening else -1
        pad = knee + Vector((sgn * side * 0.085, 0.02, 0.0))
        props[f"Pad.{s.upper()}"] = Matrix.Translation(pad)
        levers.append(lever((sgn * 0.05, hip.y - 0.05, 0.30), (pad.x, pad.y, pad.z - 0.12)))
    return base(T, feet, side_handles(poser, T, out=0.27, fwd=-0.06, up=0.02), knees={"l": FWD, "r": FWD},
                elbows={s: BACK + X * (0.3 * sgn) for s, sgn in SIDES}, props=props, cables=levers)


def hip_abduction(poser, k, t):
    return hip_machine(poser, k, t, True)


def hip_adduction(poser, k, t):
    return hip_machine(poser, k, t, False)


def hip_machine_kit():
    parts = kit.seat_parts(0.0, 0.48, (0.44, 0.46)) + kit.back_parts(0.24, 0.48, rad(14))
    parts += [kit.box((0.9, 0.08, 0.06), (0, -0.48, 0.14), kit.frame())]
    return {"Machine": kit.machine("Hip machine", parts), "Pad.L": kit.flat_pad("Pad.L", (0.05, 0.16, 0.22)),
            "Pad.R": kit.flat_pad("Pad.R", (0.05, 0.16, 0.22))}


def seated_calf_raise(poser, k, t):
    """Seated calf raise: balls of the feet on the block, pad across the knees; the heels drop below the block, then
    rise as high as they go."""
    e = ease(k)
    T = seated(poser, 0.14, 0.46, lean=6)
    hip_y = (T @ poser.head0["thigh_l"]).y
    heel = lerp(-14, 26, e)
    feet = {s: on_toes(poser, s, (sgn * 0.13, hip_y - 0.58, 0.10), heel, 6) for s, sgn in SIDES}
    p = base(T, feet, knees={"l": FWD + Z * 0.3, "r": FWD + Z * 0.3})
    M = poser.pose({**p, "hands": {s: hand(Vector((sgn * 0.3, 0, 1)), DOWN, -sgn * X) for s, sgn in SIDES}, "elbow_hint": {"l": BACK, "r": BACK}})
    knees = (M["calf_l"].translation + M["calf_r"].translation) / 2
    pad = knees + Vector((0, 0.09, 0.09))
    p["hands"] = {s: hand(pad + Vector((sgn * 0.2, -0.02, 0.07)), FWD + DOWN * 0.5, DOWN, grip=1.1) for s, sgn in SIDES}
    p["elbow_hint"] = {s: BACK + X * (0.5 * sgn) for s, sgn in SIDES}
    p["props"] = {"Pad": Matrix.Translation(pad)}
    p["cables"] = [lever((0.33, pad.y + 0.2, 0.35), (0.33, pad.y, pad.z))]
    return p


def seated_calf_kit():
    parts = kit.seat_parts(0.06, 0.46, (0.42, 0.40)) + [kit.box((0.5, 0.18, 0.1), (0, -0.50, 0.05), kit.frame())]
    return {"Machine": kit.machine("Seated calf", parts), "Pad": kit.pad_roller(width=0.46, r=0.06)}


def chest_press(poser, k, t):
    """Seated chest press: back against the pad, handles at chest height; press straight out until the arms are
    straight, then bring the handles back until the elbows are a little past the body."""
    e = ease(k)
    T = seated(poser, 0.12, 0.48, lean=-12)
    M = poser.trunk({"torso": T})
    hands, props, levers = {}, {}, []
    for s, sgn in SIDES:
        sh = poser.shoulder(M, s)
        wrist = lerp(sh + Vector((-sgn * 0.02, -0.52, -0.10)), sh + Vector((sgn * 0.05, -0.12, -0.12)), e)
        hands[s] = hand(wrist, FWD + Z * 0.15, -sgn * X, grip=1.25)
        g = grip_at(wrist, FWD + Z * 0.15, -sgn * X)
        props[f"Handle.{s.upper()}"] = held(wrist, FWD + Z * 0.15, -sgn * X)
        levers.append(lever((sgn * 0.36, sh.y + 0.22, 1.85), g + Vector((sgn * 0.05, 0, 0.0))))
    return base(T, seated_feet(poser, T, 0.50), hands, elbows={s: BACK + DOWN * 0.6 + X * (0.5 * sgn) for s, sgn in SIDES},
                props=props, cables=levers)


def chest_press_kit():
    parts = kit.seat_parts(0.06, 0.48) + kit.back_parts(0.24, 0.50, rad(12), 0.75) + kit.stack_parts(0, 0.75, 2.0)
    parts += [kit.box((0.9, 0.08, 0.08), (0, 0.45, 1.90), kit.frame())]
    return {"Machine": kit.machine("Chest press", parts), "Handle.L": kit.handle("d", "Handle.L"), "Handle.R": kit.handle("d", "Handle.R")}


def dip_machine(poser, k, t):
    """Seated dip machine: sitting upright, hands on the handles beside the ribs; press down until the arms are
    straight beside the hips, then let the handles rise back."""
    e = ease(k)
    T = seated(poser, 0.10, 0.50, lean=2)
    M = poser.trunk({"torso": T})
    hands, props, levers = {}, {}, []
    for s, sgn in SIDES:
        sh = poser.shoulder(M, s)
        wrist = lerp(sh + Vector((sgn * 0.12, 0.08, -0.30)), sh + Vector((sgn * 0.09, 0.02, -0.528)), e)
        hands[s] = hand(wrist, FWD + DOWN * 0.2, DOWN, grip=1.25)
        props[f"Handle.{s.upper()}"] = held(wrist, FWD + DOWN * 0.2, DOWN)
        levers.append(lever((sgn * 0.36, sh.y + 0.45, sh.z - 0.15), grip_at(wrist, FWD + DOWN * 0.2, DOWN)))
    return base(T, seated_feet(poser, T, 0.50), hands, elbows={s: BACK + X * (0.15 * sgn) for s, sgn in SIDES}, props=props, cables=levers)


def dip_machine_kit():
    parts = kit.seat_parts(0.02, 0.50) + kit.back_parts(0.22, 0.50, rad(6), 0.7) + kit.stack_parts(0, 0.80, 1.9)
    return {"Machine": kit.machine("Dip machine", parts), "Handle.L": kit.handle("d", "Handle.L"), "Handle.R": kit.handle("d", "Handle.R")}


def pullover_machine(poser, k, t):
    """Pullover machine: seated, elbows on the pads, hands resting on the bar overhead; the arms sweep down in front
    to the stomach, elbows bent throughout, then rise back overhead."""
    e = ease(k)
    T = seated(poser, 0.12, 0.50, lean=-6)
    M = poser.trunk({"torso": T})
    a = rad(lerp(168, 40, e))
    hands, pads, levers = {}, {}, []
    for s, sgn in SIDES:
        sh = poser.shoulder(M, s)
        u = Vector((sgn * 0.08, -math.sin(a), -math.cos(a))).normalized()
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        f = Vector((-sgn * 0.5, math.cos(a), -math.sin(a))).normalized()  # forearm 90° from the upper arm, toward the head
        f = (f - u * f.dot(u)).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        hands[s] = hand(wrist, f, -u, grip=0.5, elbow=elbow)
        pads[f"Pad.{s.upper()}"] = Matrix.Translation(elbow + Vector((sgn * 0.06, 0, 0)))
        levers.append(lever((sgn * 0.36, sh.y, sh.z), elbow + Vector((sgn * 0.07, 0, 0))))
    bar = (grip_at(hands["l"]["wrist"], hands["l"]["fingers"], hands["l"]["palm"]) + grip_at(hands["r"]["wrist"], hands["r"]["fingers"], hands["r"]["palm"])) / 2
    pads["Handle"] = Matrix.Translation(bar)
    return base(T, seated_feet(poser, T, 0.50), hands, props=pads, cables=levers)


def pullover_machine_kit():
    parts = kit.seat_parts(0.06, 0.50) + kit.back_parts(0.24, 0.50, rad(8), 0.8) + kit.stack_parts(0, 0.75, 2.0)
    return {"Machine": kit.machine("Pullover machine", parts), "Pad.L": kit.pad_roller("Pad.L", 0.12, 0.05), "Pad.R": kit.pad_roller("Pad.R", 0.12, 0.05),
            "Handle": kit.handle("bar")}


def back_extension_machine(poser, k, t):
    """Seated back extension machine: arms crossed, the pad behind the shoulder blades; from leaning forward the
    torso pushes back to upright, then returns."""
    e = ease(k)
    lean = lerp(38, -6, e)
    T = seated(poser, 0.08, 0.48, lean=lean)
    R = T.to_3x3()
    pad = T @ Vector((0, poser.head0["spine_03"].y + 0.15, poser.head0["spine_03"].z + 0.05))
    hip = T @ poser.head0["thigh_l"]
    p = base(T, seated_feet(poser, T, 0.50), props={"Pad": Matrix.Translation(pad) @ R.to_4x4()},
             cables=[lever((0.3, hip.y + 0.05, hip.z), (0.3, pad.y, pad.z))], neck=-rad(lean) * 0.3)
    return with_hands(poser, p, lambda M, s, sgn: on_chest(poser, M, s))


def back_extension_machine_kit():
    parts = kit.seat_parts(0.04, 0.48) + [kit.cyl(0.05, 0.44, kit.pad(), axis="X", at=(0, -0.30, 0.74)), kit.box((0.5, 0.18, 0.1), (0, -0.50, 0.05), kit.frame())]
    parts += kit.stack_parts(0, 0.85, 1.7)
    return {"Machine": kit.machine("Back extension machine", parts), "Pad": kit.flat_pad("Pad", (0.42, 0.08, 0.26))}


HYPER_ANKLE = Vector((0, 0.62, 0.26))


def back_extension(poser, k, t):
    """45° back extension: hips on the pad, ankles under the roller, arms crossed; the torso lowers until it hangs
    well forward, then rises until it's in line with the legs."""
    e = ease(k)
    leg = Vector((0, -math.cos(rad(45)), math.sin(rad(45))))
    feet = {s: hanging_foot(HYPER_ANKLE + X * (sgn * 0.11), 0.2) for s, sgn in SIDES}
    hip = HYPER_ANKLE + leg * 0.884 + X * 0.111
    phi = rad(lerp(45, -62, e))
    up = Vector((0, -math.cos(phi), math.sin(phi)))
    T = torso_to(poser, "thigh_l", hip, orient(up))
    p = base(T, feet, knees={"l": DOWN + FWD * 0.2, "r": DOWN + FWD * 0.2}, neck=-rad(10))
    return with_hands(poser, p, lambda M, s, sgn: on_chest(poser, M, s))


def hyper_kit():
    leg = Vector((0, -math.cos(rad(45)), math.sin(rad(45))))
    hip = HYPER_ANKLE + leg * 0.884
    pad_c = hip + Vector((0, -0.10, -0.12))
    parts = [kit.box((0.46, 0.34, 0.08), tuple(pad_c), kit.pad(), 0.02, tilt=("X", rad(-45))),
             kit.cyl(0.05, 0.40, kit.pad(), axis="X", at=tuple(HYPER_ANKLE + Vector((0, 0.07, -0.06)))),
             kit.rod(tuple(HYPER_ANKLE + Vector((0, 0.15, -0.2))), tuple(pad_c + Vector((0, 0.05, -0.1))), 0.035, kit.frame()),
             kit.box((0.55, 1.1, 0.04), (0, 0.25, 0.02), kit.frame()), kit.box((0.45, 0.25, 0.04), tuple(HYPER_ANKLE + Vector((0, 0.02, -0.17))), kit.frame())]
    parts.append(kit.rod(tuple(pad_c + Vector((0, 0.05, -0.1))), (0, pad_c.y + 0.05, 0.03), 0.035, kit.frame()))
    return {"Machine": kit.machine("Hyperextension", parts)}


def reverse_hyper(poser, k, t):
    """Reverse hyperextension: face down on the high pad with the hips at its edge, hands holding on; the legs swing
    up from hanging until they're in line with the body, knees soft, then lower."""
    e = ease(k)
    T = torso_to(poser, "pelvis", Vector((0, 0.0, 1.05 + 0.12)), orient(Vector((0, -1, 0))))
    a = rad(lerp(0, 104, e))
    feet = {}
    for s, sgn in SIDES:
        hip = T @ poser.head0[f"thigh_{s}"]
        thigh = Vector((0, math.sin(a), -math.cos(a)))
        knee = hip + thigh * poser.len[f"thigh_{s}"]
        b = a - rad(lerp(30, 18, e))
        feet[s] = hanging_foot(knee + Vector((0, math.sin(b), -math.cos(b))) * poser.len[f"calf_{s}"], 0.4)
    sh = at(T, poser, "upperarm_l")
    hands = {s: hand(Vector((sgn * 0.27, sh.y - 0.25, 0.98)), DOWN + FWD * 0.2, -sgn * X, grip=1.2) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": FWD, "r": FWD}, elbows={s: X * sgn + Z * 0.5 for s, sgn in SIDES}, neck=-rad(15))


def reverse_hyper_kit():
    parts = [kit.box((0.42, 0.95, 0.08), (0, -0.42, 1.01), kit.pad(), 0.02), kit.box((0.08, 0.08, 0.98), (0, -0.55, 0.49), kit.frame()),
             kit.box((0.6, 1.5, 0.04), (0, -0.1, 0.02), kit.frame()), kit.box((0.6, 0.05, 0.05), (0, -0.85, 0.95), kit.frame())]
    return {"Machine": kit.machine("Reverse hyper", parts)}


def glute_kickback_machine(poser, k, t):
    """Glute kickback machine: chest on the pad, hands on the handles, standing on the far leg; the near (left) leg
    drives the foot plate back and up until the hip is fully open, then returns."""
    e = ease(k)
    T = torso(poser, lean=42, move=(0.03, 0.14, -0.07))
    right = planted(poser, "r", stance(poser, 0.12, 6)["r"]["ankle"], 6)
    hip = T @ poser.head0["thigh_l"]
    a = rad(lerp(-30, 36, e))
    knee = hip + Vector((0, math.sin(a), -math.cos(a))) * poser.len["thigh_l"]
    phi = rad(lerp(80, 72, e))
    ankle = knee + Vector((0, math.sin(a + phi), -math.cos(a + phi))) * poser.len["calf_l"]
    sh = at(T, poser, "upperarm_l")
    hands = {s: hand(Vector((sgn * 0.24, sh.y - 0.30, sh.z - 0.28)), FWD + Z * 0.2, -sgn * X, grip=1.2) for s, sgn in SIDES}
    plate = ankle + Vector((0, math.sin(a + phi + rad(90)), -math.cos(a + phi + rad(90)))) * 0.05 + Vector((0, 0.06, -0.06))
    return base(T, {"l": hanging_foot(ankle, 0.05), "r": right}, hands, knees={"l": FWD, "r": FWD}, elbows={s: BACK + X * (0.3 * sgn) for s, sgn in SIDES},
                neck=-rad(20), props={"Pad": Matrix.Translation(plate)}, cables=[lever((0.32, hip.y + 0.05, hip.z), (0.32, plate.y, plate.z))])


def kickback_machine_kit():
    parts = [kit.box((0.42, 0.10, 0.38), (0, -0.42, 1.10), kit.pad(), 0.02, tilt=("X", rad(42))), kit.box((0.08, 0.08, 1.05), (0, -0.62, 0.52), kit.frame()),
             kit.box((0.7, 0.9, 0.04), (0, -0.15, 0.02), kit.frame()), kit.box((0.6, 0.05, 0.05), (0, -0.62, 1.0), kit.frame())]
    return {"Machine": kit.machine("Kickback machine", parts), "Pad": kit.flat_pad("Pad", (0.2, 0.06, 0.16))}


# ---------------------------------------------------------------- step 3: variations (one movement, many loads)
# A variation reuses a movement with another load: a load function sets the hands, elbows, props and cables of a pose
# from the torso T and shoulders sh. Lean, depth and stance stay numbers on the movement.

def _frame(R):
    return R @ Z, R @ Y, R @ FWD  # the torso's up, back and forward


def load_back_bar(poser, p, T, sh, k):
    """Barbell high on the upper back, hands just outside the shoulders."""
    R = T.to_3x3()
    up, bk, _ = _frame(R)
    bar = at(T, poser, "neck_01") + R @ Vector((0, 0.07, -0.06))
    p["hands"] = {s: hand(wrist_for(bar + X * (0.33 * sgn), up, -bk), up, -bk) for s, sgn in SIDES}
    p["elbow_hint"] = {s: -up + bk * 0.6 + X * (0.3 * sgn) for s, sgn in SIDES}
    p["props"] = {"Barbell": Matrix.Translation(bar)}


def load_front_rack(poser, p, T, sh, k):
    """Barbell across the front of the shoulders, fingers under it, elbows high and forward."""
    R = T.to_3x3()
    up, bk, fwd = _frame(R)
    bar = at(T, poser, "neck_01") + R @ Vector((0, -0.13, -0.09))
    fingers, palm = (bk + up * 0.45).normalized(), (up - bk * 0.3).normalized()
    p["hands"] = {s: hand(wrist_for(bar + X * (0.25 * sgn), fingers, palm), fingers, palm, grip=0.9) for s, sgn in SIDES}
    p["elbow_hint"] = {s: fwd + up * 0.25 + X * (0.25 * sgn) for s, sgn in SIDES}
    p["props"] = {"Barbell": Matrix.Translation(bar)}


def _chest(poser, T, fwd_m=0.17, down=0.22):
    return at(T, poser, "neck_01") + T.to_3x3() @ Vector((0, -fwd_m, -down))


def load_goblet(poser, p, T, sh, k):
    """A dumbbell held upright against the chest, its top head cupped in both palms."""
    R = T.to_3x3()
    up, bk, fwd = _frame(R)
    cup = _chest(poser, T)
    p["hands"] = {s: hand(cup + R @ Vector((sgn * 0.06, 0.0, -0.07)), (up - R @ X * (0.4 * sgn)).normalized(),
                          (-(R @ X) * sgn + up * 0.5).normalized(), grip=0.7) for s, sgn in SIDES}
    p["elbow_hint"] = {s: -up + X * (0.2 * sgn) for s, sgn in SIDES}
    ax, ay = up, R @ X
    p["props"] = {"Dumbbell.R": Matrix.Translation(cup - up * 0.10) @ Matrix((ax, ay, ax.cross(ay))).transposed().to_4x4()}


def load_goblet_bell(poser, p, T, sh, k):
    """A kettlebell held by the horns at the chest, bell down."""
    R = T.to_3x3()
    up, bk, fwd = _frame(R)
    handle = _chest(poser, T, 0.18, 0.12)
    hands = {}
    for s, sgn in SIDES:
        g = handle + R @ Vector((sgn * 0.072, 0, -0.035))
        palm = -(R @ X) * sgn
        hands[s] = hand(wrist_for(g, fwd, palm), fwd, palm, grip=1.2)
    p["hands"] = hands
    p["elbow_hint"] = {s: -up + X * (0.25 * sgn) for s, sgn in SIDES}
    p["props"] = {"Kettlebell": Matrix.Translation(handle) @ R.to_4x4()}


def load_overhead(poser, p, T, sh, k, half=0.55):
    """Barbell locked out overhead with a wide grip, kept over the middle of the feet."""
    mid_y = p["feet"]["l"]["ankle"].y - 0.07
    hands = {}
    for s, sgn in SIDES:
        w = Vector((half * sgn, mid_y, 0))
        w.z = reach_z(sh[s], (w.x, w.y), 0.534, up=True)
        hands[s] = hand(w, Z, FWD)
    bar = grip_at(hands["l"]["wrist"], Z, FWD)
    bar.x = 0
    p["hands"] = hands
    p["elbow_hint"] = {s: X * sgn + DOWN * 0.3 + BACK * 0.2 for s, sgn in SIDES}
    p["props"] = {"Barbell": Matrix.Translation(bar)}


def load_zercher(poser, p, T, sh, k):
    """Barbell in the crooks of the elbows, forearms up, hands together in front of the chest."""
    R = T.to_3x3()
    up, bk, fwd = _frame(R)
    hands, elbows = {}, []
    for s, sgn in SIDES:
        e = sh[s] + (R @ Vector((-sgn * 0.05, -0.62, -0.78))).normalized() * poser.len[f"upperarm_{s}"]
        w = e + (R @ Vector((-sgn * 0.38, -0.12, 0.92))).normalized() * poser.len[f"lowerarm_{s}"]
        f = (w - e).normalized()
        hands[s] = hand(w, f, (-(R @ X) * sgn - fwd * 0.4).normalized(), elbow=e, grip=1.2)
        elbows.append(e)
    bar = (elbows[0] + elbows[1]) / 2 + up * 0.035 - fwd * 0.005
    bar.x = 0
    p["hands"] = hands
    p["props"] = {"Barbell": Matrix.Translation(bar)}


def load_dumbbells_hang(poser, p, T, sh, k, out=0.07):
    """Dumbbells hanging at the sides from straight arms, palms in."""
    p["hands"] = {s: hand(sh[s] + Vector((sgn * out, 0.0, -0.528)), DOWN, -sgn * X) for s, sgn in SIDES}
    p["props"] = {f"Dumbbell.{s.upper()}": held(p["hands"][s]["wrist"], DOWN, -sgn * X) for s, sgn in SIDES}


def load_arms_forward(poser, p, T, sh, k):
    """No weight: straight arms rise forward to shoulder height as the hips go down (a counterbalance)."""
    a = rad(lerp(8, 88, k))
    d = Vector((0, -math.sin(a), -math.cos(a)))
    palm = Vector((0, math.cos(a), -math.sin(a)))
    p["hands"] = {s: hand(sh[s] + d * 0.53 + X * (0.02 * sgn), d, palm, grip=0.3) for s, sgn in SIDES}


def load_prayer(poser, p, T, sh, k):
    """No weight: hands together in front of the chest."""
    R = T.to_3x3()
    up, _, _ = _frame(R)
    c = _chest(poser, T, 0.24, 0.16)
    p["hands"] = {s: hand(c + R @ Vector((sgn * 0.03, 0, -0.06)), up, -(R @ X) * sgn, grip=0.15) for s, sgn in SIDES}
    p["elbow_hint"] = {s: -up + X * (0.6 * sgn) for s, sgn in SIDES}


def _hang_between(sh, s, sgn, x=0.05):
    """A straight arm hanging from shoulder sh to a wrist x m from the middle, straight below it."""
    w = Vector((sgn * x, sh.y, 0))
    w.z = sh.z - math.sqrt(max(0.0, 0.528 ** 2 - (sh.x - w.x) ** 2))
    return w


def load_dumbbell_between(poser, p, T, sh, k):
    """One dumbbell hanging upright between the legs, both hands around its top head."""
    hands = {s: hand(_hang_between(sh[s], s, sgn, 0.05), DOWN, -sgn * X, grip=1.0) for s, sgn in SIDES}
    top = (grip_at(hands["l"]["wrist"], DOWN, -X) + grip_at(hands["r"]["wrist"], DOWN, X)) / 2
    p["hands"] = hands
    p["props"] = {"Dumbbell.R": Matrix.Translation(top - Z * 0.07) @ Matrix(((0, 0, 1), (0, 1, 0), (-1, 0, 0))).to_4x4()}


def load_bell_between(poser, p, T, sh, k):
    """A kettlebell hanging between the legs from both hands on the handle."""
    hands = {s: hand(_hang_between(sh[s], s, sgn, 0.055), DOWN, BACK, grip=1.2) for s, sgn in SIDES}
    g = (grip_at(hands["l"]["wrist"], DOWN, BACK) + grip_at(hands["r"]["wrist"], DOWN, BACK)) / 2
    p["hands"] = hands
    p["props"] = {"Kettlebell": Matrix.Translation(g)}


def load_band_shoulders(poser, p, T, sh, k):
    """A band under both feet, its ends held at the front of the shoulders."""
    R = T.to_3x3()
    up, bk, fwd = _frame(R)
    hands, cables = {}, []
    for s, sgn in SIDES:
        g = sh[s] + R @ Vector((sgn * 0.03, -0.12, 0.02))
        hands[s] = hand(wrist_for(g, up, fwd), up, fwd, grip=1.3)
        foot = p["feet"][s]
        ball = foot["ankle"] + foot["rot"].to_matrix() @ (poser.head0[f"ball_{s}"] - poser.head0[f"foot_{s}"])
        cables.append((ball - Z * 0.02, g, 0.011))
    p["hands"] = hands
    p["elbow_hint"] = {s: -up + fwd * 0.6 + X * (0.3 * sgn) for s, sgn in SIDES}
    p["cables"] = cables


SUSPENSION = Vector((0, -1.75, 2.5))


def load_straps(poser, p, T, sh, k):
    """Suspension straps from an anchor high in front, held at arm's length."""
    hands, cables = {}, []
    for s, sgn in SIDES:
        d = (SUSPENSION + X * (0.06 * sgn) - sh[s]).normalized()
        w = sh[s] + d * 0.50
        palm = -sgn * X
        hands[s] = hand(w, d, palm, grip=1.2)
        cables.append((SUSPENSION + X * (0.03 * sgn), grip_at(w, d, palm), 0.013, "strap"))
    p["hands"] = hands
    p["elbow_hint"] = {s: DOWN + X * (0.4 * sgn) for s, sgn in SIDES}
    p["cables"] = cables


BELT_LIFT = 0.25
BELT_RAIL = (-0.50, 1.05 + BELT_LIFT)


def load_belt(poser, p, T, sh, k):
    """Belt squat: a belt round the hips on a chain to a lever below; hands resting on the rail in front."""
    pel = at(T, poser, "pelvis")
    end = Vector((0, pel.y, pel.z - 0.62))
    hands = {}
    for s, sgn in SIDES:
        g = Vector((sgn * 0.22, BELT_RAIL[0], BELT_RAIL[1]))
        fingers, palm = (DOWN + FWD * 0.3).normalized(), (FWD + DOWN * 0.2).normalized()
        hands[s] = hand(wrist_for(g, fingers, palm), fingers, palm, grip=1.1)
    p["hands"] = hands
    p["elbow_hint"] = {s: DOWN + BACK * 0.3 + X * (0.5 * sgn) for s, sgn in SIDES}
    p["cables"] = [(pel + Vector((sgn * 0.17, -0.02, -0.08)), end, 0.006, "frame") for s, sgn in SIDES] + \
                  [(Vector((0, 1.05, 0.35)), end, 0.035, "frame")]


def squat_v(load=load_back_bar, lean=45, drop=0.56, back=0.21, width=0.21, toe_out=14, forward=0.0, knees_out=0.35,
            lift=0.0, smith=False):
    """A squat with any load: lean (degrees), drop and back (m) set the bottom; lift raises it all onto platforms;
    smith slides the body so the bar runs straight up and down its rails."""
    def move(poser, k, t):
        L = lerp(4, lean, k)
        T = torso(poser, lean=L, move=(0, lerp(0.0, back, k), lerp(0.0, -drop, k) + lift))
        if smith:
            T0 = torso(poser, lean=4, move=(0, 0, lift))
            off = Vector((0, 0.07, -0.06))
            dy = (at(T0, poser, "neck_01") + T0.to_3x3() @ off).y - (at(T, poser, "neck_01") + T.to_3x3() @ off).y
            T = Matrix.Translation((0, dy, 0)) @ T
        feet = stance(poser, width, toe_out, forward)
        for f in feet.values():
            f["ankle"] = f["ankle"] + Z * lift
        p = base(T, feet, knees={"l": FWD + X * knees_out, "r": FWD - X * knees_out}, neck=-rad(L) * 0.5, grip=1.3)
        load(poser, p, T, {s: at(T, poser, f"upperarm_{s}") for s, _ in SIDES}, k)
        return p
    return move


# ---- curls

GRIPS = {"sup": 0.0, "semi": 0.3, "neutral": 0.5, "pron": 1.0}


def curl_arm(poser, sh, s, sgn, u, n, flex, grip="sup", spread=0.0):
    """One curling arm: upper arm along u from shoulder sh, forearm bent `flex` radians from it toward n and angled
    sideways by `spread` (+ out, - in). grip: a GRIPS name, or a number 0 (palm up the curl) → 1 (palm down)."""
    elbow = sh + u * poser.len[f"upperarm_{s}"]
    f = (u * math.cos(flex) + n * math.sin(flex) + X * (sgn * spread)).normalized()
    wrist = elbow + f * poser.len[f"lowerarm_{s}"]
    sup = f.cross(X).normalized()
    th = (GRIPS[grip] if isinstance(grip, str) else grip) * math.pi
    palm = sup * math.cos(th) - X * (sgn * math.sin(th))
    return hand(wrist, f, palm, elbow=elbow), grip_at(wrist, f, palm)


def _standing_arm(poser, sh, s, sgn, k, upper=(2, 10), fore=(20, 135), out=6):
    a_u = rad(lerp(upper[0], upper[1], k))
    u = Vector((sgn * math.sin(rad(out)), -math.sin(a_u), -math.cos(a_u))).normalized()
    n = Vector((0, -math.cos(a_u), math.sin(a_u)))
    return u, n, rad(lerp(fore[0], fore[1], k)) - a_u


LOW_CURL = (0, -0.62, 0.12)
LOW_CURL_ONE = (0.22, -0.62, 0.12)
BEHIND_CURL = (0.22, 0.75, 0.12)
ZOTTMAN = (0.4, 1.0, 0.5, 1.3, 0.6)


def curl_v(tool="dumbbells", grip="sup", one=False, pulley=None, spread=None, lean=1.5, upper=(2, 10), fore=(20, 135)):
    """Standing curl with any tool: dumbbells, barbell, ez, cable (a bar, rope or D-handle on a low pulley), band,
    kettlebell, plate. one: only the near (left) arm works, the other hand on the hip. grip "zottman": palms up on the
    way up, turned down at the top for the way down, back at the bottom."""
    sp = spread if spread is not None else {"dumbbells": 0.16, "barbell": 0.0, "ez": -0.2, "bar": 0.0, "rope": -0.45, "d": 0.1,
                                            "band": 0.12, "kettlebell": -0.42, "plate": -0.08}[tool]

    def move(poser, k, t):
        T = torso(poser, lean=lean)
        p = base(T, stance(poser, 0.14, 8), knees={"l": FWD, "r": FWD}, grip=1.35)
        M = poser.trunk(p)
        g = grip if grip != "zottman" else segment(t, 0.37, 0.49) - segment(t, 0.86, 0.97)
        hands, grips = {}, {}
        for s, sgn in SIDES:
            if one and s == "r":
                hands[s] = on_hips(poser, M, s)
                continue
            u, n, flex = _standing_arm(poser, at(T, poser, f"upperarm_{s}"), s, sgn, k, upper, fore)
            hands[s], grips[s] = curl_arm(poser, at(T, poser, f"upperarm_{s}"), s, sgn, u, n, flex, g, sp)
        p["hands"] = hands
        mid = sum(grips.values(), Vector()) / len(grips)
        if tool == "dumbbells":
            p["props"] = {f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"]) for s in grips}
        elif tool in ("barbell", "ez"):
            p["props"] = {"Barbell" if tool == "barbell" else "EZ": Matrix.Translation(mid)}
        elif tool == "kettlebell":
            p["props"] = {"Kettlebell": Matrix.Translation(mid)}
        elif tool == "plate":
            f = (hands["l"]["fingers"] + hands["r"]["fingers"]).normalized()
            p["props"] = {"Plate": Matrix.Translation(mid) @ Matrix((X, f.cross(X), f)).transposed().to_4x4()}
        elif tool == "band":
            p["cables"] = [(ball_of(poser, s, 0.14, 8) - Z * 0.02, grips[s], 0.011) for s in grips]
        else:  # cable from a low pulley in front
            pul = pulley_at(*pulley)
            if tool == "bar":
                p["props"] = {"Handle": Matrix.Translation(mid)}
                p["cables"] = [(pul, mid)]
            elif tool == "rope":
                p["cables"] = rope(pul, [grips["l"], grips["r"]])
            else:
                p["props"] = {"Handle.L": held(hands["l"]["wrist"], hands["l"]["fingers"], hands["l"]["palm"])}
                p["cables"] = [(pul, grips["l"])]
        return p
    return move


def waiter_curl(poser, k, t):
    """Waiter curl: one dumbbell held upright by its top head on flat palms (like a tray), curled up and lowered with
    the dumbbell staying upright."""
    T = torso(poser, lean=1.5)
    p = base(T, stance(poser, 0.14, 8), knees={"l": FWD, "r": FWD}, grip=0.25)
    hands, tops = {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u, n, flex = _standing_arm(poser, sh, s, sgn, k, (4, 12), (18, 128))
        h, _ = curl_arm(poser, sh, s, sgn, u, n, flex, "sup", -0.30)
        fingers = (FWD + X * (-sgn * 0.5)).normalized()
        hands[s] = hand(h["wrist"], fingers, Z, elbow=h["elbow"], grip=0.25)
        tops.append(h["wrist"] + fingers * 0.07 + Z * 0.02)
    top = (tops[0] + tops[1]) / 2
    p["hands"] = hands
    p["props"] = {"Dumbbell.R": Matrix.Translation(top - Z * 0.112) @ Matrix(((0, 0, 1), (0, 1, 0), (-1, 0, 0))).to_4x4()}
    return p


def suspension_curl(poser, k, t):
    """Suspension curl: body straight and leaning back from the heels, elbows up toward the anchor; curling the hands
    to the forehead pulls the body up, the elbows staying high."""
    a = poser.head0["foot_l"]
    beta = rad(lerp(32, 21, k))
    feet = {s: planted(poser, s, (sgn * 0.14, 0.05, a.z), 6) for s, sgn in SIDES}
    reach = poser.head0["pelvis"].z - a.z
    pel = Vector((0, 0.05 - 0.02 + math.sin(beta) * reach, a.z + math.cos(beta) * reach))
    T = torso_to(poser, "pelvis", pel, rotx(-math.degrees(beta)))
    p = base(T, feet, knees={"l": FWD, "r": FWD}, grip=1.3, neck=rad(8))
    hands, cables = {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = (SUSPENSION + X * (0.12 * sgn) - sh).normalized()
        n = (Z - u * u.dot(Z)).normalized()
        hands[s], g = curl_arm(poser, sh, s, sgn, u, n, rad(lerp(14, 126, k)), "sup", -0.08)
        cables.append((SUSPENSION + X * (0.03 * sgn), g, 0.013, "strap"))
    p["hands"], p["cables"] = hands, cables
    return p


INCLINE_CURL = 55  # bench back angle from horizontal


def incline_curl(grip="sup"):
    """Seated incline curl: back on a bench set at 55°, arms hanging straight down behind the body line; only the
    forearms move."""
    def move(poser, k, t):
        a = poser.head0["foot_l"]
        T = torso(poser, lean=-(90 - INCLINE_CURL) + 2, move=(0, 0.0, 0.47 + 0.11 - poser.head0["pelvis"].z))
        hip_y = (T @ poser.head0["thigh_l"]).y
        feet = {s: planted(poser, s, (sgn * 0.2, hip_y - 0.52, a.z), 10) for s, sgn in SIDES}
        p = base(T, feet, knees={"l": FWD + X * 0.2, "r": FWD - X * 0.2}, grip=1.35, neck=rad(12))
        hands = {}
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            u = Vector((sgn * 0.08, 0.06, -1)).normalized()
            hands[s], _ = curl_arm(poser, sh, s, sgn, u, Vector((0, -1, 0.06)).normalized(), rad(lerp(15, 128, k)), grip, 0.12)
        p["hands"] = hands
        p["props"] = {f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"]) for s, _ in SIDES}
        return p
    return move


def incline_curl_kit():
    pel_y = -0.003  # the torso pivots about the pelvis, which stays at y ≈ 0
    return {**DUMBBELLS(), "Bench": kit.bench(0.44, 1.25, pel_y - 0.36, rad(INCLINE_CURL))}


SPIDER_PELVIS = Vector((0, 0.35, 0.86))
SPIDER_LEAN = 45


def spider_curl(tool="barbell"):
    """Spider curl: chest down on a 45° pad, arms hanging straight down off its top edge; curl without the upper arms
    moving."""
    def move(poser, k, t):
        a = poser.head0["foot_l"]
        T = torso_to(poser, "pelvis", SPIDER_PELVIS, rotx(SPIDER_LEAN))
        feet = {s: planted(poser, s, (sgn * 0.15, 0.72, a.z), 6) for s, sgn in SIDES}
        p = base(T, feet, knees={"l": FWD, "r": FWD}, grip=1.35, neck=-rad(20))
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            u = Vector((sgn * 0.02, -0.12, -1)).normalized()
            n = Vector((0, -1, 0.12)).normalized()
            hands[s], grips[s] = curl_arm(poser, sh, s, sgn, u, n, rad(lerp(14, 128, k)), "sup", 0.16 if tool == "dumbbells" else 0.0)
        p["hands"] = hands
        if tool == "dumbbells":
            p["props"] = {f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"]) for s, _ in SIDES}
        else:
            p["props"] = {"Barbell": Matrix.Translation((grips["l"] + grips["r"]) / 2)}
        return p
    return move


def spider_kit(tool):
    q = math.sqrt(0.5)
    c = SPIDER_PELVIS + Vector((0, -0.165 * q - 0.12 * q, -0.165 * q + 0.12 * q))  # pad centre, under the chest
    parts = [kit.box((0.32, 0.07, 0.55), tuple(c), kit.pad(), 0.02, tilt=("X", rad(SPIDER_LEAN))),
             kit.rod((0, c.y + 0.08, c.z - 0.05), (0, c.y + 0.30, 0.03), 0.03, kit.frame()),
             kit.box((0.5, 0.06, 0.04), (0, c.y + 0.30, 0.02), kit.frame())]
    out = {"Bench": kit.join("Bench", parts)}
    out.update(DUMBBELLS() if tool == "dumbbells" else {"Barbell": kit.barbell(0.30)})
    return out


CONCENTRATION = {"pelvis": Vector((0, 0.10, 0.555)), "lean": 38}


def concentration_curl(grip="sup"):
    """Concentration curl: seated on a bench end, leaning forward, the working (near) elbow braced on the inside of
    the thigh; the other hand rests on the other knee."""
    def move(poser, k, t):
        a = poser.head0["foot_l"]
        T = torso_to(poser, "pelvis", CONCENTRATION["pelvis"], rotx(CONCENTRATION["lean"]))
        feet = {s: planted(poser, s, (sgn * 0.36, -0.36, a.z), 22) for s, sgn in SIDES}
        p = base(T, feet, knees={"l": FWD + X * 0.8, "r": FWD - X * 0.8}, grip=1.35, neck=-rad(15))
        M = poser.trunk(p)
        sh = poser.shoulder(M, "l")
        u = Vector((0.03, -0.08, -1)).normalized()
        h, _ = curl_arm(poser, sh, "l", 1, u, Vector((-0.05, -1, -0.08)).normalized(), rad(lerp(16, 128, k)), grip, -0.10)
        knee_r = poser.ik(poser.hip(M, "r"), feet["r"]["ankle"], poser.len["thigh_r"], poser.len["calf_r"], p["knee_hint"]["r"])
        p["hands"] = {"l": h, "r": hand(knee_r + Vector((0.02, 0.06, 0.09)), (FWD + DOWN * 0.6).normalized(), DOWN + X * 0.3, grip=0.4)}
        p["props"] = {"Dumbbell.L": held(h["wrist"], h["fingers"], h["palm"])}
        return p
    return move


def concentration_kit():
    return {"Dumbbell.L": kit.dumbbell("Dumbbell.L"), "Bench": kit.bench_across(0.12, 0.44, 1.2)}


def preacher_v(tool="barbell", angle=45, seat_up=0.0):
    """Preacher curl on a pad sloping `angle`° below horizontal, with a barbell, two dumbbells, or a machine's handle
    on lever arms that pivot at the elbows."""
    def move(poser, k, t):
        a = poser.head0["foot_l"]
        sz = PREACHER["seat_z"] + seat_up
        T = torso(poser, lean=22, move=(0, PREACHER["seat_y"] - poser.head0["pelvis"].y + 0.04, sz + 0.11 - poser.head0["pelvis"].z))
        hip_y = (T @ poser.head0["thigh_l"]).y
        feet = {s: planted(poser, s, (sgn * 0.17, hip_y - 0.50, a.z), 10) for s, sgn in SIDES}
        pa = rad(angle)
        hands, grips, cables = {}, {}, []
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            u = Vector((sgn * 0.02, -math.cos(pa), -math.sin(pa))).normalized()
            n = Vector((0, -math.sin(pa), math.cos(pa)))
            hands[s], grips[s] = curl_arm(poser, sh, s, sgn, u, n, rad(lerp(22, 128, k)), "sup", 0.12 if tool == "dumbbells" else -0.12)
            if tool == "machine":
                piv = hands[s]["elbow"] + X * (sgn * 0.17)
                cables.append((piv, grips[s] + X * (sgn * 0.17), 0.018, "frame"))
        p = base(T, feet, hands, knees={"l": FWD, "r": FWD}, grip=1.3, neck=-rad(10))
        mid = (grips["l"] + grips["r"]) / 2
        if tool == "dumbbells":
            p["props"] = {f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"]) for s, _ in SIDES}
        elif tool == "machine":
            p["props"] = {"Handle": Matrix.Translation(mid) @ Matrix.Diagonal((0.68 / 0.5, 1, 1, 1))}
            p["cables"] = cables
        else:
            p["props"] = {"Barbell": Matrix.Translation(mid)}
        return p
    return move


# ---- bench press variations

PEL_REST = Vector((0, -0.003, 0.961))
SH_REST = Vector((0.2, -0.018, 1.424))
# bench: (angle °, + head up / - head down; pelvis; height along the spine of the bar's touch point)
PRESS_BENCH = {"flat": (0, Vector((0, 0.27, BENCH_TOP + 0.115)), 0.35), "incline": (30, Vector((0, 0.0, 0.57)), 0.41),
               "decline": (-15, Vector((0, 0.0, 0.72)), 0.32), "floor": (0, Vector((0, 0.27, FLOOR_Z)), 0.35)}


def lie_point(rest, bench):
    """Where rest point `rest` (carried by the torso) is when lying on `bench`."""
    angle, pel, _ = PRESS_BENCH[bench]
    return pel + rotx(-90 + angle) @ (Vector(rest) - PEL_REST)


def _touch(bench):
    return lie_point(PEL_REST + Vector((0, -0.145, PRESS_BENCH[bench][2])), bench)


def _lockout_z(sh, x, y, fingers, palm, L=0.530):
    """The height of a grip at (x, y) that puts the wrist holding it L from the shoulder (arms straight)."""
    f, n = _fn(fingers, palm)
    d = -f * PALM[0] - n * PALM[1]
    v = Vector((x, y, 0)) + d - sh
    return -v.z + math.sqrt(max(0.0, L * L - v.x * v.x - v.y * v.y))


def smith_y(bench):
    return ((lie_point(SH_REST, bench).y - 0.01) + _touch(bench).y) / 2


def press_feet(poser, T, bench, feet_up=False):
    a = poser.head0["foot_l"]
    hip = T @ poser.head0["thigh_l"]
    if feet_up:  # hips and knees at right angles, feet in the air
        return ({s: hanging_foot((sgn * 0.13, hip.y - 0.44, hip.z + 0.40), 0.3) for s, sgn in SIDES},
                {"l": Z - Y * 0.6, "r": Z - Y * 0.6})
    if bench == "floor":
        return bent_knees(poser, T, 0.42, 0.16), {"l": Z + X * 0.2, "r": Z - X * 0.2}
    if bench == "decline":
        return ({s: hanging_foot((sgn * 0.10, hip.y - 0.70, 0.33), 0.6) for s, sgn in SIDES}, {"l": FWD + Z, "r": FWD + Z})
    if bench == "incline":
        return ({s: planted(poser, s, (sgn * 0.27, hip.y - 0.50, a.z), 18) for s, sgn in SIDES},
                {s: FWD + Z * 0.3 + X * (0.3 * sgn) for s, sgn in SIDES})
    return stance(poser, 0.32, 20, forward=0.15), {s: Z - Y * 0.3 + X * (0.3 * sgn) for s, sgn in SIDES}


def press_v(bench="flat", tool="barbell", half=0.40, feet_up=False):
    """Bench press on a flat, incline (30°), decline (15°) bench or the floor, with a barbell, a Smith bar, dumbbells,
    dumbbells pressed together (squeeze, hex) or cable handles. The bar comes down to the chest (or until the elbows
    touch the floor) and goes up until the arms are straight over the shoulders."""
    angle = PRESS_BENCH[bench][0]
    tilt = rotx(angle)

    def move(poser, k, t):
        T = torso_to(poser, "pelvis", PRESS_BENCH[bench][1], rotx(-90 + angle))
        sh = {s: at(T, poser, f"upperarm_{s}") for s, _ in SIDES}
        y_top = (sh["l"].y + sh["r"].y) / 2 - 0.01
        touch = T @ (poser.head0["pelvis"] + Vector((0, -0.145, PRESS_BENCH[bench][2])))
        feet, knees = press_feet(poser, T, bench, feet_up)
        p = base(T, feet, knees=knees, neck=rad(8), grip=1.3)
        neutral = tool in ("squeeze", "hex")
        hands, grips = {}, {}
        for s, sgn in SIDES:
            if neutral:
                fingers, palm = tilt @ (Z + Y * 0.2), -sgn * X
            else:
                fingers, palm = tilt @ (Z + Y * 0.35), tilt @ (-Y + Z * 0.35)
            if tool in ("barbell", "smith"):
                x0 = x1 = half
            elif neutral:
                x0 = x1 = 0.075
            else:  # dumbbells and cable handles come down wide, beside the chest, and finish over the shoulders
                x0, x1 = 0.24, 0.36
            y_bot, z_bot = touch.y, touch.z + (0.0 if tool in ("barbell", "smith") else -0.03)
            if bench == "floor":
                z_bot = max(z_bot, sh[s].z + 0.29)
            y0 = smith_y(bench) if tool == "smith" else y_top
            y1 = smith_y(bench) if tool == "smith" else y_bot
            top = Vector((sgn * x0, y0, _lockout_z(sh[s], sgn * x0, y0, fingers, palm)))
            bot = Vector((sgn * x1, y1, z_bot))
            g = lerp(top, bot, k)
            hands[s] = hand(wrist_for(g, fingers, palm), fingers, palm)
            grips[s] = g
        p["hands"] = hands
        p["elbow_hint"] = {s: tilt @ (X * sgn - Y * 0.45 - Z * 0.5) for s, sgn in SIDES} if not neutral else \
            {s: tilt @ (X * (0.4 * sgn) - Y * 0.3 - Z) for s, sgn in SIDES}
        if tool in ("barbell", "smith"):
            p["props"] = {"Barbell": Matrix.Translation(Vector((0, grips["l"].y, (grips["l"].z + grips["r"].z) / 2)))}
        else:
            name = "Handle" if tool == "cable" else "Dumbbell"
            p["props"] = {f"{name}.{s.upper()}": held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"]) for s, _ in SIDES}
            if tool == "cable":
                p["cables"] = [(pulley_at(sgn * 1.05, _touch(bench).y, 0.30), grips[s]) for s, sgn in SIDES]
        return p
    return move


def press_kit(bench="flat", tool="barbell"):
    def build():
        out = {}
        if bench == "flat":
            out["Bench"] = kit.bench()
        elif bench == "incline":
            out["Bench"] = kit.bench(0.44, 1.25, PRESS_BENCH["incline"][1].y - 0.36, rad(30))
        elif bench == "decline":
            out["Bench"] = kit.decline_bench(PRESS_BENCH["decline"][1], rad(15))
        if tool in ("barbell", "smith"):
            out["Barbell"] = kit.barbell(0.45 if bench == "floor" else 0.30)
        if tool == "smith":
            out["Smith"] = kit.smith(smith_y(bench))
        if tool in ("dumbbells", "squeeze"):
            out.update(DUMBBELLS())
        if tool == "hex":
            out.update({f"Dumbbell.{s}": kit.hex_dumbbell(f"Dumbbell.{s}") for s in "LR"})
        if tool == "cable":
            for s, sgn in SIDES:
                out[f"Tower.{s}"] = kit.cable_tower((sgn * 1.05, _touch(bench).y), 0.30, f"Tower.{s}")[0]
                out[f"Handle.{s.upper()}"] = kit.handle("d", f"Handle.{s.upper()}")
        return out
    return build


# ---- rows

def torso_pt(rest, lean, move):
    """Where rest point `rest` is with torso(lean, move), without a poser (for building equipment)."""
    return PEL_REST + Vector(move) + rotx(lean) @ (Vector(rest) - PEL_REST)


ROW = {"lean": 60, "move": (0, 0.17, -0.07)}


def _row_grips(poser, T, sh, s, sgn, x, top_extra=Vector()):
    """Hanging grip under shoulder sh (straight arm) and the pulled grip beside the lower ribs."""
    R = T.to_3x3()
    hang = Vector((sgn * x, sh.y - 0.02, reach_z(sh, (sgn * x, sh.y - 0.02), 0.532) - 0.075))
    ribs = T @ Vector((sgn * x, poser.head0["pelvis"].y - 0.16, poser.head0["pelvis"].z + 0.22)) + R @ (FWD * 0.03) + top_extra
    return hang, ribs


def row_v(load="barbell", lean=60, move=(0, 0.17, -0.07), width=0.15, smith=False):
    """Bent-over row with a barbell (or a Smith bar on its rails), dumbbells (palms in) or a band under the feet."""
    def mv(poser, k, t):
        feet = stance(poser, width, 8)
        T = torso(poser, lean=lean, move=move)
        e = ease(k)
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            x = 0.23 if load == "dumbbells" else 0.24
            hang, ribs = _row_grips(poser, T, sh, s, sgn, x)
            if smith:
                hang.y = ribs.y = smith_row_y()
            g = lerp(hang, ribs, e)
            fingers, palm = (DOWN, -sgn * X) if load == "dumbbells" else (DOWN, BACK)
            hands[s], grips[s] = hand(wrist_for(g, fingers, palm), fingers, palm), g
        p = base(T, feet, hands, knees={"l": FWD + X * 0.15, "r": FWD - X * 0.15},
                 elbows={s: Z * 0.5 + BACK * 0.8 + X * (0.35 * sgn) for s, sgn in SIDES}, neck=-rad(lean) * 0.5, grip=1.3)
        if load == "dumbbells":
            p["props"] = {f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], DOWN, -sgn * X) for s, sgn in SIDES}
        elif load == "band":
            p["cables"] = [(ball_of(poser, s, width, 8) - Z * 0.02, grips[s], 0.011) for s, _ in SIDES]
        else:
            p["props"] = {"Barbell": Matrix.Translation(Vector((0, grips["l"].y, grips["l"].z)))}
        return p
    return mv


def smith_row_y():
    sh = torso_pt(SH_REST, ROW["lean"], ROW["move"])
    ribs = torso_pt(PEL_REST + Vector((0, -0.16, 0.22)), ROW["lean"], ROW["move"]) + rotx(ROW["lean"]) @ (FWD * 0.03)
    return ((sh.y - 0.02) + ribs.y) / 2


def pendlay_row(poser, k, t):
    """Pendlay row: torso almost horizontal, the bar starts dead on the floor each rep and is pulled to the lower chest."""
    feet = stance(poser, 0.16, 10)
    lean = 82
    bar_y = feet["l"]["ankle"].y - 0.10
    T0 = torso(poser, lean=lean)
    sh0 = at(T0, poser, "upperarm_l")
    floor = Vector((0, bar_y, 0.225))
    w0 = wrist_for(floor + X * 0.25, DOWN, BACK)
    # hips back and down so the straight arms just reach the bar on the floor, shoulders over it
    target = Vector((sh0.x, w0.y - 0.005, w0.z + math.sqrt(0.531 ** 2 - (0.25 - sh0.x) ** 2)))
    T = torso_to(poser, "upperarm_l", target, rotx(lean))
    R = T.to_3x3()
    chest = T @ Vector((0, poser.head0["pelvis"].y - 0.17, poser.head0["pelvis"].z + 0.30)) + R @ (FWD * 0.03)
    bar = path([floor, floor + Vector((0, 0.02, 0.18)), chest], ease(k))
    hands = {s: hand(wrist_for(bar + X * (0.25 * sgn), DOWN, BACK), DOWN, BACK) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": FWD + X * 0.2, "r": FWD - X * 0.2},
                elbows={s: Z * 0.5 + BACK * 0.8 + X * (0.4 * sgn) for s, sgn in SIDES}, neck=-rad(lean) * 0.55, grip=1.3,
                props={"Barbell": Matrix.Translation(bar)})


def gorilla_row(poser, k, t):
    """Gorilla row: wide stance, deep hinge, two kettlebells on the floor between the feet; the near arm rows its bell
    to the ribs while the other hand holds its bell down."""
    feet = stance(poser, 0.30, 18)
    T = torso(poser, lean=72, move=(0, 0.20, -0.27))
    hands, props = {}, {}
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        floor = Vector((sgn * 0.13, sh.y - 0.02, 0.24))
        top = T @ Vector((sgn * 0.20, poser.head0["pelvis"].y - 0.16, poser.head0["pelvis"].z + 0.22))
        g = lerp(floor, top, ease(k)) if s == "l" else floor
        hands[s] = hand(wrist_for(g, DOWN, -sgn * X), DOWN, -sgn * X)
        props[f"Kettlebell.{s.upper()}"] = Matrix.Translation(g) @ Matrix.Rotation(math.pi / 2, 4, "Z")
    return base(T, feet, hands, knees={"l": FWD + X * 0.8, "r": FWD - X * 0.8},
                elbows={s: Z * 0.5 + BACK * 0.8 + X * (0.3 * sgn) for s, sgn in SIDES}, neck=-rad(72) * 0.5, grip=1.3, props=props)


ONE_ARM_ROW = {"pelvis": Vector((-0.02, 0.33, 0.90)), "lean": 80, "bench_x": -0.20}


def one_arm_row(poser, k, t):
    """One-arm dumbbell row: far knee and far hand on a bench, near foot on the floor, back flat; the near arm rows the
    dumbbell from hanging to the hip."""
    a = poser.head0["foot_l"]
    T = torso_to(poser, "pelvis", ONE_ARM_ROW["pelvis"], rotx(ONE_ARM_ROW["lean"]))
    hip_r = T @ poser.head0["thigh_r"]
    feet = {"l": planted(poser, "l", (0.24, 0.10, a.z), 10), "r": hanging_foot((hip_r.x - 0.02, hip_r.y + 0.44, 0.44 + 0.06), 0.9)}
    p = base(T, feet, knees={"l": FWD + X * 0.2, "r": DOWN + FWD * 0.3}, neck=-rad(60), grip=1.3)
    M = poser.trunk(p)
    sh = poser.shoulder(M, "l")
    hang = Vector((0.22, sh.y - 0.02, reach_z(sh, (0.22, sh.y - 0.02), 0.532) - 0.075))
    top = T @ Vector((0.21, poser.head0["pelvis"].y - 0.10, poser.head0["pelvis"].z + 0.12))
    g = lerp(hang, top, ease(k))
    sh_r = poser.shoulder(M, "r")
    support = Vector((ONE_ARM_ROW["bench_x"] - 0.02, sh_r.y - 0.03, 0.44))
    p["hands"] = {"l": hand(wrist_for(g, DOWN, -X), DOWN, -X),
                  "r": hand(support + Vector((0, 0.0, 0.035)), FWD + DOWN * 0.1, DOWN, grip=0.2)}
    p["elbow_hint"] = {"l": Z * 0.5 + BACK * 0.8 + X * 0.3, "r": BACK - X * 0.3}
    p["props"] = {"Dumbbell.L": held(p["hands"]["l"]["wrist"], DOWN, -X)}
    return p


def one_arm_row_kit():
    b = kit.bench(0.44, 1.2, -0.30)
    b.location.x = ONE_ARM_ROW["bench_x"]
    return {"Dumbbell.L": kit.dumbbell("Dumbbell.L"), "Bench": b}


LANDMINE_PIVOT = Vector((0, 1.45, 0.08))


def _on_bar(pivot, reach, z):
    """The point `reach` m from the pivot along a bar pointing toward -Y, at height z."""
    dz = z - pivot.z
    return Vector((pivot.x, pivot.y - math.sqrt(max(0.0, reach * reach - dz * dz)), z))


def landmine_row(handle="v"):
    """Landmine row: straddling a bar anchored behind, hinged forward; the loaded end is rowed to the chest with the
    hands together under it (v) or on a crossbar handle (t, a T-bar row)."""
    def move(poser, k, t):
        feet = stance(poser, 0.24, 14)
        lean = 50
        T = torso(poser, lean=lean, move=(0, 0.16, -0.12))
        sh = at(T, poser, "upperarm_l")
        chest = T @ Vector((0, poser.head0["pelvis"].y - 0.20, poser.head0["pelvis"].z + 0.27))
        z0 = reach_z(sh, (0.2 if handle == "t" else 0.06, sh.y), 0.53) - 0.075
        z = lerp(z0, chest.z - 0.02, ease(k))
        reach = (LANDMINE_PIVOT - Vector((0, sh.y - 0.02, z0))).length
        g = _on_bar(LANDMINE_PIVOT, reach, z)
        d = (g - LANDMINE_PIVOT).normalized()
        hands = {}
        for s, sgn in SIDES:
            if handle == "t":
                gs = g + Vector((sgn * 0.2, 0, -0.06))
                hands[s] = hand(wrist_for(gs, DOWN, -sgn * X), DOWN, -sgn * X)
            else:
                gs = g + Vector((sgn * 0.045, 0, -0.03))
                hands[s] = hand(wrist_for(gs, DOWN + d * 0.2, -sgn * X), DOWN + d * 0.2, -sgn * X)
        bar = Matrix.Translation(LANDMINE_PIVOT) @ X.rotation_difference(d).to_matrix().to_4x4()
        props = {"Landmine": bar}
        if handle == "t":
            props["Handle"] = Matrix.Translation(g + Vector((0, 0, -0.06)))
        return base(T, feet, hands, knees={"l": FWD + X * 0.4, "r": FWD - X * 0.4},
                    elbows={s: Z * 0.5 + BACK * 0.8 + X * (0.4 * sgn) for s, sgn in SIDES}, neck=-rad(lean) * 0.5, grip=1.3, props=props)
    return move


def landmine_kit(handle="v"):
    def build():
        sh = torso_pt(SH_REST, 50, (0, 0.16, -0.12))
        z0 = reach_z(sh, (0.2 if handle == "t" else 0.06, sh.y), 0.53) - 0.075
        reach = (LANDMINE_PIVOT - Vector((0, sh.y - 0.02, z0))).length
        out = {"Landmine": kit.landmine_bar(length=reach + 0.46), "Pivot": kit.landmine_base(tuple(LANDMINE_PIVOT))}
        if handle == "t":
            out["Handle"] = kit.handle("bar", "Handle")
        return out
    return build


MEADOWS_PIVOT = Vector((-1.75, -0.25, 0.08))


def meadows_row(poser, k, t):
    """Meadows row: a landmine bar running across in front of the body (anchored on the far side); staggered stance,
    the near hand rows the end of the bar overhand to the hip, the other forearm resting on the front knee."""
    a = poser.head0["foot_l"]
    feet = {"l": planted(poser, "l", (0.20, 0.10, a.z), 10), "r": planted(poser, "r", (-0.18, -0.38, a.z), 10)}
    lean = 52
    T = torso(poser, lean=lean, move=(0, 0.17, -0.16))
    p = base(T, feet, knees={"l": FWD + X * 0.2, "r": FWD - X * 0.1}, neck=-rad(lean) * 0.5, grip=1.3)
    M = poser.trunk(p)
    sh = poser.shoulder(M, "l")
    x0 = 0.24
    z0 = reach_z(sh, (x0, sh.y - 0.02), 0.53) - 0.075
    top_z = (T @ Vector((0, 0, poser.head0["pelvis"].z + 0.18))).z
    z = lerp(z0, top_z, ease(k))
    reach = (Vector((x0, sh.y - 0.02, z0)) - MEADOWS_PIVOT).length
    dz = z - MEADOWS_PIVOT.z
    dy = sh.y - 0.02 - MEADOWS_PIVOT.y
    g = Vector((MEADOWS_PIVOT.x + math.sqrt(max(0.0, reach * reach - dz * dz - dy * dy)), sh.y - 0.02, z))
    d = (g - MEADOWS_PIVOT).normalized()
    knee_r = poser.ik(poser.hip(M, "r"), feet["r"]["ankle"], poser.len["thigh_r"], poser.len["calf_r"], p["knee_hint"]["r"])
    p["hands"] = {"l": hand(wrist_for(g, DOWN, BACK), DOWN, BACK),
                  "r": hand(knee_r + Vector((0.05, -0.02, 0.10)), (FWD + DOWN * 0.4).normalized(), DOWN, grip=0.5)}
    p["elbow_hint"] = {"l": Z * 0.5 + BACK * 0.8 + X * 0.3, "r": DOWN + X * -0.3}
    p["props"] = {"Landmine": Matrix.Translation(MEADOWS_PIVOT) @ X.rotation_difference(d).to_matrix().to_4x4()}
    return p


def meadows_kit():
    sh = torso_pt(SH_REST, 52, (0, 0.17, -0.16))
    z0 = reach_z(sh, (0.24, sh.y - 0.02), 0.53) - 0.075
    reach = (Vector((0.24, sh.y - 0.02, z0)) - MEADOWS_PIVOT).length
    return {"Landmine": kit.landmine_bar(length=reach + 0.06, plate_d=0.36), "Pivot": kit.landmine_base(tuple(MEADOWS_PIVOT))}


SEAL = {"top": 0.85, "pelvis": Vector((0, 0.30, 0.85 + 0.12))}


def seal_row(tool="barbell"):
    """Seal row: lying face down on a high bench, arms hanging straight down either side; the weight is rowed up to
    the underside of the bench, with no help from the legs or back."""
    def move(poser, k, t):
        T = torso_to(poser, "pelvis", SEAL["pelvis"], rotx(90))
        hip = T @ poser.head0["thigh_l"]
        feet = {s: hanging_foot((sgn * 0.12, hip.y + 0.86, SEAL["top"] + 0.06), 1.3) for s, sgn in SIDES}
        p = base(T, feet, knees={"l": DOWN, "r": DOWN}, neck=-rad(30), grip=1.3)
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            x = 0.24 if tool == "barbell" else 0.23
            hang = Vector((sgn * x, sh.y, reach_z(sh, (sgn * x, sh.y), 0.532) - 0.075))
            top = Vector((sgn * x, sh.y + 0.10, SEAL["top"] - 0.16))
            g = lerp(hang, top, ease(k))
            fingers, palm = (DOWN, BACK) if tool == "barbell" else (DOWN, -sgn * X)
            hands[s], grips[s] = hand(wrist_for(g, fingers, palm), fingers, palm), g
        p["hands"] = hands
        p["elbow_hint"] = {s: Z + BACK * 0.6 + X * (0.6 * sgn) for s, sgn in SIDES}
        if tool == "barbell":
            p["props"] = {"Barbell": Matrix.Translation(Vector((0, grips["l"].y, grips["l"].z)))}
        else:
            p["props"] = {f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], DOWN, -sgn * X) for s, sgn in SIDES}
        return p
    return move


def seal_kit(tool="barbell"):
    def build():
        out = {"Bench": kit.bench(SEAL["top"], 1.85, -0.58)}
        out.update({"Barbell": kit.barbell(0.30)} if tool == "barbell" else DUMBBELLS())
        return out
    return build


PRONE = {"lean": 48, "pelvis": Vector((0, 0.36, 0.84))}


def chest_supported_row(tool="dumbbells"):
    """Chest-supported row: chest on an incline pad, arms hanging; dumbbells (palms in), or the handles of a T-bar
    lever pivoting on the floor in front, rowed back beside the ribs."""
    def move(poser, k, t):
        a = poser.head0["foot_l"]
        lift = 0.12 if tool == "tbar" else 0.0
        T = torso_to(poser, "pelvis", PRONE["pelvis"] + Z * lift, rotx(PRONE["lean"]))
        feet = {s: planted(poser, s, (sgn * 0.15, 0.74, a.z + lift), 6) for s, sgn in SIDES}
        p = base(T, feet, knees={"l": FWD, "r": FWD}, neck=-rad(25), grip=1.3)
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            x = 0.23 if tool == "dumbbells" else 0.20
            hang = Vector((sgn * x, sh.y - 0.04, reach_z(sh, (sgn * x, sh.y - 0.04), 0.532) - 0.075))
            top = T @ Vector((sgn * x, poser.head0["pelvis"].y - 0.12, poser.head0["pelvis"].z + 0.24))
            g = lerp(hang, top, ease(k))
            hands[s], grips[s] = hand(wrist_for(g, DOWN, -sgn * X), DOWN, -sgn * X), g
        p["hands"] = hands
        p["elbow_hint"] = {s: Z * 0.4 + BACK + X * (0.3 * sgn) for s, sgn in SIDES}
        if tool == "dumbbells":
            p["props"] = {f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], DOWN, -sgn * X) for s, sgn in SIDES}
        else:
            mid = (grips["l"] + grips["r"]) / 2
            piv = Vector((0, -0.95, 0.10))
            p["props"] = {"Handle": Matrix.Translation(mid)}
            p["cables"] = [(piv, mid, 0.03, "frame")]
        return p
    return move


def chest_supported_kit(tool="dumbbells"):
    def build():
        lift = 0.12 if tool == "tbar" else 0.0
        q = math.sqrt(0.5)
        pel = PRONE["pelvis"] + Z * lift
        lean = rad(PRONE["lean"])
        along = Vector((0, -math.sin(lean), math.cos(lean)))
        front = Vector((0, -math.cos(lean), -math.sin(lean)))
        c = pel + along * 0.12 + front * 0.165
        parts = [kit.box((0.34, 0.07, 0.72), tuple(c), kit.pad(), 0.02, tilt=("X", lean)),
                 kit.rod((0, c.y + 0.05, c.z - 0.1), (0, c.y + 0.30, 0.03), 0.03, kit.frame()),
                 kit.box((0.5, 0.06, 0.04), (0, c.y + 0.30, 0.02), kit.frame())]
        out = {"Bench": kit.join("Bench", parts)}
        if tool == "dumbbells":
            out.update(DUMBBELLS())
        else:
            out["Platform"] = kit.box((0.6, 0.6, lift), (0, 0.74, lift / 2), kit.frame(), 0.01)
            out["Handle"] = kit.handle("bar", "Handle")
        return out
    return build


# ---- lunges

def load_hips(poser, p, T, sh, k):
    """No weight: hands on the hips."""
    M = poser.trunk(p)
    p["hands"] = {s: on_hips(poser, M, s) for s, _ in SIDES}


def load_dumbbells_overhead(poser, p, T, sh, k):
    """Dumbbells held locked out overhead, palms in."""
    p["hands"] = {s: hand(sh[s] + Vector((sgn * 0.04, 0.01, 0.53)), Z, -sgn * X) for s, sgn in SIDES}
    p["elbow_hint"] = {s: X * sgn + BACK * 0.2 for s, sgn in SIDES}
    p["props"] = {f"Dumbbell.{s.upper()}": held(p["hands"][s]["wrist"], Z, -sgn * X) for s, sgn in SIDES}


def lunge_v(load=load_dumbbells_hang, step=None, rear="toes", lean=(3, 6)):
    """A lunge with any load. step: None (stationary, a split squat), "forward" (the front foot steps out and back) or
    "back" (the rear foot does: a reverse lunge). rear: "toes" (back foot on its toes), "bench" (top of the back foot on
    a bench: Bulgarian split squat) or "curtsy" (the back foot crosses behind to the far side)."""
    shift = {None: 0.0, "forward": -0.643, "back": 0.406}[step]

    def move(poser, k, t):
        a = poser.head0["foot_l"]
        st = min(1.0, k / 0.35) if step else 1.0  # the step, then the descent
        d = max(0.0, (k - 0.35) / 0.65) if step else k
        st, d = ease(st), ease(d)
        lift = 0.06 * bump(st, 0.0, 1.0)
        if rear == "bench":
            front = planted(poser, "l", (0.12, -0.63, a.z), 5)
            back = hanging_foot((-0.12, 0.62, 0.44 + 0.06), 1.25)
            T = torso(poser, lean=lerp(*lean, d), move=(0, lerp(0.0, -0.10, d), lerp(-0.07, -0.52, d)))
        else:
            x_back = 0.30 if rear == "curtsy" else -0.12
            f_to = Vector((0.12, -0.42 + shift, a.z))
            b_ball = Vector((x_back, 0.50 + shift, 0.012))
            stand = stance(poser, 0.12, 5)
            if step == "forward":
                front = planted(poser, "l", lerp(stand["l"]["ankle"], f_to, st) + Z * lift, 5)
                back = on_toes(poser, "r", ball_of(poser, "r", 0.12, 5), lerp(0, 32, st) + 20 * d)
            elif step == "back":
                front = planted(poser, "l", stand["l"]["ankle"], 5)
                ball = lerp(ball_of(poser, "r", 0.12, 5), b_ball, st) + Z * lift
                back = on_toes(poser, "r", ball, lerp(0, 32, st) + 20 * d) if st > 0.02 else planted(poser, "r", stand["r"]["ankle"], 5)
            else:
                front = planted(poser, "l", f_to, 5)
                back = on_toes(poser, "r", b_ball, lerp(32, 52, d))
            y0, z0 = (0.0, 0.0) if step else (0.02, -0.13)
            ty = lerp(y0, 0.02 + shift, st) if step else 0.02 + shift
            tz = lerp(z0, -0.13, st) if step else -0.13
            T = torso(poser, lean=lerp(*lean, d), move=(0, ty, lerp(tz, -0.42, d)))
        p = base(T, {"l": front, "r": back}, knees={"l": FWD, "r": FWD}, grip=1.35)
        load(poser, p, T, {s: at(T, poser, f"upperarm_{s}") for s, _ in SIDES}, k)
        return p
    return move


# ---- overhead presses

def _press_up(sh, s, sgn, k, x_top=0.05, rack=(0.06, -0.12, 0.02), y_top=0.01):
    """A dumbbell-press grip path for one hand: from beside the shoulder (rack offset) to locked out over it."""
    bottom = sh + Vector((sgn * rack[0], rack[1], rack[2]))
    top_xy = Vector((sh.x + sgn * x_top, sh.y + y_top, 0))
    # the wrist (not the handle) at arm's length straight over the shoulder; the handle sits a palm above it
    top = Vector((top_xy.x, top_xy.y, reach_z(sh, (top_xy.x, top_xy.y), 0.528, up=True) + PALM[0]))
    return lerp(bottom, top, k)


def ohp_v(tool="dumbbells", seated=False, dip=False, smith=False, stance_w=0.15, lean=-2):
    """Overhead press: barbell (or Smith bar) from the front of the shoulders, or dumbbells from beside them, to locked
    out overhead; standing (dip: a push press, knees dipping to drive the weight) or seated on an upright bench."""
    def move(poser, k, t):
        a = poser.head0["foot_l"]
        if seated:
            T = torso(poser, lean=lean, move=(0, 0.02, 0.47 + 0.11 - poser.head0["pelvis"].z))
            hip_y = (T @ poser.head0["thigh_l"]).y
            feet = {s: planted(poser, s, (sgn * 0.22, hip_y - 0.50, a.z), 12) for s, sgn in SIDES}
            knees = {"l": FWD + X * 0.2, "r": FWD - X * 0.2}
            kk = k
        else:
            dz = 0.0
            kk = k
            if dip:  # dip (knees bend), drive, the bar leaves the shoulders as the legs straighten
                dz = -0.10 * (bump(t, 0.05, 0.30))
                kk = segment(t, 0.20, 0.42) - segment(t, 0.62, 0.90)
            T = torso(poser, lean=lean, move=(0, 0, dz))
            feet = stance(poser, stance_w, 8)
            knees = {"l": FWD + X * 0.1, "r": FWD - X * 0.1}
        sh = {s: at(T, poser, f"upperarm_{s}") for s, _ in SIDES}
        p = base(T, feet, knees=knees, grip=1.3)
        if tool in ("barbell", "smith"):
            fingers, palm = Z, FWD
            half = 0.27
            rack = T @ Vector((0, poser.head0["upperarm_l"].y - 0.14, poser.head0["upperarm_l"].z + 0.0))
            y_w = SMITH_OHP_Y + PALM[1] if smith else sh["l"].y + 0.01
            top_w = Vector((half, y_w, reach_z(sh["l"], (half, y_w), 0.534, up=True)))
            top = grip_at(top_w, fingers, palm) - X * half
            if smith:
                y = SMITH_OHP_Y
                bar = Vector((0, y, lerp(rack.z, top.z, kk)))
            else:
                bar = path([rack, rack + Vector((0, -0.04, 0.2)), Vector((0, -0.14, max(rack.z + 0.4, top.z - 0.2))), top], kk)
            p["hands"] = {s: hand(wrist_for(bar + X * (half * sgn), fingers, palm), fingers, palm) for s, sgn in SIDES}
            p["elbow_hint"] = {s: FWD * 0.7 + DOWN * 0.6 + X * (0.5 * sgn) for s, sgn in SIDES}
            p["neck"] = -rad(16) * bump(kk, 0.05, 0.8) if not smith else -rad(10)
            p["props"] = {"Barbell": Matrix.Translation(bar)}
        else:
            hands, props = {}, {}
            for s, sgn in SIDES:
                g = _press_up(sh[s], s, sgn, kk)
                fingers, palm = Z, FWD
                hands[s] = hand(wrist_for(g, fingers, palm), fingers, palm)
                props[f"Dumbbell.{s.upper()}"] = held(hands[s]["wrist"], fingers, palm)
            p["hands"], p["props"] = hands, props
            p["elbow_hint"] = {s: X * sgn + DOWN * 0.5 for s, sgn in SIDES}
        return p
    return move


SMITH_OHP_Y = -0.19


def arnold_press(seated=False):
    """Arnold press: dumbbells start in front of the shoulders, palms toward the face and elbows forward; the arms open
    and the palms turn forward as the dumbbells press up."""
    def move(poser, k, t):
        T = torso(poser, lean=-2)
        sh = {s: at(T, poser, f"upperarm_{s}") for s, _ in SIDES}
        p = base(T, stance(poser, 0.15, 8), knees={"l": FWD, "r": FWD}, grip=1.3)
        hands, props = {}, {}
        for s, sgn in SIDES:
            g = _press_up(sh[s], s, sgn, k, rack=(-0.05, -0.17, 0.02))
            # palms toward the face → in → forward: the forearm pronates as the arms open
            palm = Matrix.Rotation(sgn * segment(k, 0.0, 0.7) * math.pi, 3, "Z") @ BACK
            hands[s] = hand(wrist_for(g, Z, palm), Z, palm)
            props[f"Dumbbell.{s.upper()}"] = held(hands[s]["wrist"], Z, palm)
        p["hands"], p["props"] = hands, props
        p["elbow_hint"] = {s: lerp(FWD + DOWN * 0.5, X * sgn + DOWN * 0.5, segment(k, 0.0, 0.6)) for s, sgn in SIDES}
        return p
    return move


def racked_bell(grip, fingers, palm):
    """A kettlebell held by the handle with the bell resting on the back of the forearm (racked, or locked out)."""
    f, n = _fn(fingers, palm)
    a = f.cross(n).normalized()  # the handle runs across the palm
    zz = (n + f * 0.9)
    zz = (zz - a * zz.dot(a)).normalized()  # the bell hangs from the handle toward the back of the hand and down the arm
    return Matrix.Translation(grip) @ Matrix((a, zz.cross(a), zz)).transposed().to_4x4()


def kettlebell_press(poser, k, t):
    """One-arm kettlebell press: the bell racked on the back of the near forearm at the shoulder, pressed to lockout
    overhead; the other hand on the hip."""
    T = torso(poser, lean=-2)
    p = base(T, stance(poser, 0.15, 8), knees={"l": FWD, "r": FWD}, grip=1.3)
    M = poser.trunk(p)
    sh = poser.shoulder(M, "l")
    g = _press_up(sh, "l", 1, k, rack=(-0.04, -0.12, 0.0))
    palm = lerp(-X + FWD * 0.3, FWD, segment(k, 0.1, 0.8)).normalized()
    p["hands"] = {"l": hand(wrist_for(g, Z, palm), Z, palm), "r": on_hips(poser, M, "r")}
    p["elbow_hint"] = {"l": FWD * 0.6 + DOWN + X * 0.2, "r": BACK - X * 0.3}
    p["props"] = {"Kettlebell": racked_bell(g, Z, palm)}
    return p


def landmine_press(poser, k, t):
    """Single-arm landmine press: the bar anchored on the floor in front, its loaded end held at the near shoulder and
    pressed up and forward until the arm is straight."""
    feet = {s: planted(poser, s, (sgn * 0.16, -0.014 + (0.12 if s == "l" else -0.12), poser.head0["foot_l"].z), 8) for s, sgn in SIDES}
    T = torso(poser, lean=8, move=(0, 0.0, -0.03))
    p = base(T, feet, knees={"l": FWD, "r": FWD}, grip=1.3, neck=-rad(4))
    M = poser.trunk(p)
    sh = poser.shoulder(M, "l")
    start = sh + Vector((-0.06, -0.15, 0.0))
    reach = (start - LANDMINE_PRESS_PIVOT).length
    # the end travels on a sphere about the pivot; at lockout the arm is straight from the shoulder
    def on_sphere(z):
        dz, dx = z - LANDMINE_PRESS_PIVOT.z, start.x - LANDMINE_PRESS_PIVOT.x
        return Vector((start.x, LANDMINE_PRESS_PIVOT.y + math.sqrt(max(0.0, reach * reach - dz * dz - dx * dx)), z))
    lo, hi = start.z, start.z + 0.60
    fingers = (Z * 0.6 + FWD * 0.4).normalized()
    for _ in range(30):
        mid = (lo + hi) / 2
        if (wrist_for(on_sphere(mid), fingers, -X + FWD * 0.2) - sh).length < 0.528:
            lo = mid
        else:
            hi = mid
    g = on_sphere(lerp(start.z, lo, ease(k)))
    d = (g - LANDMINE_PRESS_PIVOT).normalized()
    p["hands"] = {"l": hand(wrist_for(g, fingers, -X + FWD * 0.2), fingers, -X + FWD * 0.2), "r": on_hips(poser, M, "r")}
    p["elbow_hint"] = {"l": DOWN + X * 0.2, "r": BACK - X * 0.3}
    p["props"] = {"Landmine": Matrix.Translation(LANDMINE_PRESS_PIVOT) @ X.rotation_difference(d).to_matrix().to_4x4()}
    return p


LANDMINE_PRESS_PIVOT = Vector((0.20, -1.85, 0.08))


def landmine_press_kit():
    sh = torso_pt(SH_REST, 8, (0, 0.0, -0.03))
    reach = (sh + Vector((-0.06, -0.15, 0.0)) - LANDMINE_PRESS_PIVOT).length
    return {"Landmine": kit.landmine_bar(length=reach + 0.06, plate_d=0.36), "Pivot": kit.landmine_base(tuple(LANDMINE_PRESS_PIVOT))}


def seated_bench_kit(extra=None):
    def build():
        parts = kit.seat_parts(0.06, 0.47, (0.40, 0.38)) + kit.back_parts(0.09, 0.50, rad(6), 0.70)
        out = {"Seat": kit.machine("Seat", parts)}
        if extra:
            out.update(extra())
        return out
    return build


def shoulder_machine(plates=False):
    """Seated shoulder press machine: handles on lever arms that pivot behind the seat, pressed from shoulder height to
    straight arms overhead."""
    base_move = ohp_v("dumbbells", seated=True)

    def move(poser, k, t):
        p = base_move(poser, k, t)
        piv = {s: Vector((sgn * 0.34, 0.55, 0.95)) for s, sgn in SIDES}
        cables, props = [], {}
        for s, sgn in SIDES:
            g = grip_at(p["hands"][s]["wrist"], p["hands"][s]["fingers"], p["hands"][s]["palm"])
            props[f"Handle.{s.upper()}"] = held(p["hands"][s]["wrist"], p["hands"][s]["fingers"], p["hands"][s]["palm"])
            end = g + X * (sgn * 0.08)
            cables.append((piv[s], end, 0.022, "frame"))
            if plates:  # a plate horn sticking out of each lever, behind the body
                horn = lerp(piv[s], end, 0.4)
                cables.append((horn, horn + X * (sgn * 0.22), 0.02, "frame"))
                props[f"Plate.{s.upper()}"] = Matrix.Translation(horn + X * (sgn * 0.15)) @ Matrix.Rotation(math.pi / 2, 4, "Z")
        p["props"], p["cables"] = props, cables
        return p
    return move


def shoulder_machine_kit(plates=False):
    def build():
        parts = kit.seat_parts(0.06, 0.47, (0.40, 0.38)) + kit.back_parts(0.09, 0.50, rad(6), 0.70)
        parts += [kit.box((0.08, 0.08, 0.95), (sgn * 0.34, 0.55, 0.475), kit.frame()) for sgn in (-1, 1)]
        if not plates:
            parts += kit.stack_parts(0, 0.78, 1.9)
        out = {"Machine": kit.machine("Machine", parts)}
        out.update({f"Handle.{s}": kit.handle("d", f"Handle.{s}") for s in "LR"})
        if plates:
            out.update({f"Plate.{s}": kit.plate(0.40, f"Plate.{s}") for s in "LR"})
        return out
    return build


# ---- pull-ups, push-ups and dips

def kneeling_legs(poser):
    """Legs for an assisted machine: thighs straight down, shins back along the kneeling pad."""
    def legs(T):
        out = {}
        for s, sgn in SIDES:
            knee = T @ poser.head0[f"thigh_{s}"] + Vector((0, 0.02, -poser.len[f"thigh_{s}"]))
            out[s] = hanging_foot(knee + Vector((0, poser.len[f"calf_{s}"], 0.02)), 1.1)
        return out
    return legs


def belt_plate(poser, T, p):
    """A plate hanging from a dip belt between the legs."""
    pel = T @ poser.head0["pelvis"]
    plate = pel + Vector((0, -0.08, -0.42))
    p.setdefault("props", {})["Plate"] = Matrix.Translation(plate)
    p.setdefault("cables", []).extend([(pel + Vector((sgn * 0.14, -0.04, -0.06)), plate + Vector((0, 0, 0.20)), 0.005, "frame") for s, sgn in SIDES])


def assist_pad(poser, T, p):
    """The assisted machine's kneeling pad under the knees, on its lever."""
    knee = T @ poser.head0["thigh_l"] + Vector((0, 0.02, -poser.len["thigh_l"]))
    pad = Vector((0, knee.y + 0.18, knee.z - 0.08))
    p.setdefault("props", {})["Pad"] = Matrix.Translation(pad)
    p.setdefault("cables", []).append((pad + Vector((0, 0.15, -0.03)), Vector((0, pad.y + 0.40, 0.55)), 0.03, "frame"))


def pull_up_v(half=0.38, under=False, extra=None, lean_top=-12, top_drop=0.16, top_y=0.13, rings=False):
    """Pull-up variations: grip width, underhand (chin-up), rings (palms in), and extra: "weighted" (a plate on a dip
    belt), "assisted" (kneeling on a machine's pad), "band" (a band from the bar under the knees)."""
    def move(poser, k, t):
        e = ease(k)
        z = RING_Z if rings else None
        legs = kneeling_legs(poser) if extra in ("assisted", "band") else None
        drop = lerp(straight_drop(poser, half), top_drop, e)
        p = hang(poser, lerp(0.03, top_y, e), drop, lean=lerp(0, lean_top, e), half=half, under=under, legs=legs, z=z, neutral=rings)
        T = p["torso"]
        if extra == "weighted":
            belt_plate(poser, T, p)
        elif extra == "assisted":
            assist_pad(poser, T, p)
        elif extra == "band":
            knee = {s: T @ poser.head0[f"thigh_{s}"] + Vector((0, 0.02, -poser.len[f"thigh_{s}"])) for s, _ in SIDES}
            p["cables"] = [(Vector((0.03, 0.0, BAR_Z)), knee["l"] + Vector((0, 0, -0.04)), 0.011),
                           (Vector((-0.03, 0.0, BAR_Z)), knee["r"] + Vector((0, 0, -0.04)), 0.011)]
        if rings:
            p["props"] = {f"Ring.{s.upper()}": Matrix.Translation(Vector((sgn * half, 0, RING_Z - 0.012))) for s, sgn in SIDES}
            p["cables"] = [(Vector((sgn * half, 0, RING_Z + 0.17)), Vector((sgn * half, 0, BAR_Z + 0.55)), 0.012, "strap") for s, sgn in SIDES]
        return p
    return move


RING_Z = BAR_Z


def pull_kit(extra=None, rings=False):
    def build():
        out = {"Station": kit.pullup_station(BAR_Z + (0.55 if rings else 0.0))}
        if extra == "weighted":
            out["Plate"] = kit.plate(0.32)
        if extra == "assisted":
            out["Pad"] = kit.flat_pad("Pad", (0.42, 0.40, 0.06))
            out["Assist"] = kit.assist_frame(0.0, BAR_Z - 0.3)
        if rings:
            out.update({f"Ring.{s}": kit.ring(f"Ring.{s}") for s in "LR"})
        return out
    return build


def prone_at(poser, phi, pivot, on="toes", width=0.10):
    """A straight body at `phi` degrees above horizontal (head toward -Y), pivoting on the toes at `pivot` (balls of the
    feet) or on the knees at `pivot` (shins back along the floor)."""
    q = rotx(90 - phi)
    up = Vector((0, -math.cos(rad(phi)), math.sin(rad(phi))))
    feet = {}
    if on == "knees":
        for s, sgn in SIDES:
            knee = Vector((sgn * width, pivot.y, pivot.z))
            feet[s] = hanging_foot(knee + Vector((0, poser.len[f"calf_{s}"] - 0.02, 0.01)), 1.2)
        hip = Vector((0.111, pivot.y, pivot.z)) + up * poser.len["thigh_l"]
        return body_line(poser, "thigh_l", hip, up), feet
    for s, sgn in SIDES:
        d = poser.head0[f"ball_{s}"] - poser.head0[f"foot_{s}"]
        feet[s] = {"ankle": Vector((sgn * width, pivot.y, pivot.z)) - q.to_matrix() @ d, "rot": q}
    hip = feet["l"]["ankle"] + up * 0.886 + X * (0.111 - width)
    return body_line(poser, "thigh_l", hip, up), feet


def push_up_v(hands="normal", feet_z=0.0, hand_z=0.0, on="toes", weighted=False, rings=False, toe_y=0.62):
    """Push-up variations: hands (normal, close, diamond), hands on a bench (hand_z), feet on a box (feet_z), from the
    knees, on rings, a plate on the back."""
    def move(poser, k, t):
        pivot = Vector((0, toe_y if on == "toes" else toe_y - 0.40, feet_z if on == "toes" else 0.06))
        sh_z = lambda phi: at(prone_at(poser, phi, pivot, on)[0], poser, "upperarm_l").z
        floor = hand_z + 0.035
        grip_z = floor + (0.07 if rings else 0.0)
        top = solve(sh_z, -40, 70, grip_z + 0.525)
        bottom = solve(sh_z, -40, 70, floor + 0.18 if hands != "diamond" else floor + 0.20)
        T_top, _ = prone_at(poser, top, pivot, on)
        hand_y = at(T_top, poser, "upperarm_l").y + (0.08 if hands == "diamond" else 0.0)
        T, feet = prone_at(poser, lerp(top, bottom, k), pivot, on)
        x = {"normal": 0.24, "close": 0.16, "diamond": 0.05}[hands]
        out = {}
        for s, sgn in SIDES:
            fingers = (FWD - X * (sgn * 1.0)).normalized() if hands == "diamond" else FWD
            if rings:
                out[s] = hand(Vector((sgn * x, hand_y, grip_z)), DOWN + FWD * 0.2, -sgn * X, grip=1.2)
            else:
                out[s] = floor_hand(Vector((sgn * x, hand_y, floor)), fingers)
        elbows = {s: BACK * 0.8 + X * (0.6 * sgn) for s, sgn in SIDES} if hands == "normal" else {s: BACK + X * (0.15 * sgn) for s, sgn in SIDES}
        p = base(T, feet, out, knees={"l": DOWN, "r": DOWN}, elbows=elbows, neck=-rad(10))
        if weighted:
            p["props"] = {"Plate": T @ Matrix.Translation(poser.head0["spine_03"] + Vector((0, 0.075, 0.02)))}  # flat on the upper back
        if hand_z > 0:  # the bench the hands are on
            p["props"] = {"Bench": Matrix.Translation((0, hand_y + 0.02, 0))}
        if rings:
            p["props"] = {f"Ring.{s.upper()}": Matrix.Translation(grip_at(out[s]["wrist"], out[s]["fingers"], out[s]["palm"]) - Z * 0.012)
                          for s, _ in SIDES}
            p["cables"] = [(Vector((sgn * x, hand_y, floor + 0.25)), Vector((sgn * x, hand_y, 3.2)), 0.012, "strap") for s, sgn in SIDES]
        return p
    return move


def clap_push_up(poser, k, t):
    """Clap push-up: lower under control, push up hard enough that the hands leave the floor, clap once in the air,
    land on straight arms."""
    pivot = Vector((0, 0.62, 0.0))
    sh_z = lambda phi: at(prone_at(poser, phi, pivot)[0], poser, "upperarm_l").z
    top = solve(sh_z, -10, 50, 0.035 + 0.525)
    bottom = solve(sh_z, -10, 50, 0.035 + 0.18)
    air = solve(sh_z, -10, 60, 0.035 + 0.525 + 0.16)
    down, up, fall = segment(t, 0.08, 0.40), segment(t, 0.46, 0.58), segment(t, 0.64, 0.76)
    phi = lerp(top, bottom, down) if t < 0.46 else lerp(bottom, air, up) if t < 0.64 else lerp(air, top, fall)
    T, feet = prone_at(poser, phi, pivot)
    T_top, _ = prone_at(poser, top, pivot)
    hand_y = at(T_top, poser, "upperarm_l").y
    clap = bump(t, 0.56, 0.70)
    hands = {}
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        floor = Vector((sgn * 0.24, hand_y, 0.035))
        in_air = Vector((sgn * lerp(0.24, 0.03, clap), sh.y - 0.12, sh.z - 0.36 - 0.06 * clap))
        lift = max(0.0, (at(T, poser, "upperarm_l").z - (0.035 + 0.525)) / 0.16)
        w = lerp(floor, in_air, min(1.0, lift * 1.2)) if lift > 0 else floor
        if lift > 0.05:
            hands[s] = hand(w, (FWD * (1 - clap) + Z * clap + DOWN * 0.3).normalized(), lerp(DOWN, -sgn * X, clap).normalized(), grip=0.15)
        else:
            hands[s] = floor_hand(w)
    return base(T, feet, hands, knees={"l": DOWN, "r": DOWN}, elbows={s: BACK * 0.8 + X * (0.6 * sgn) for s, sgn in SIDES}, neck=-rad(10))


def handstand_push_up(poser, k, t):
    """Handstand push-up against a wall: hands a little from the wall, heels resting on it; lower until the head
    nearly touches the floor, press back to straight arms."""
    q = orient(Vector((0, math.sin(rad(4)), -1)), X)
    top = straight_drop(poser, 0.26, 176)
    sh = Vector((poser.head0["upperarm_l"].x, 0.0, 0.035 + lerp(top, 0.24, ease(k))))
    T = torso_to(poser, "upperarm_l", sh, q)
    body = -(q.to_matrix() @ Z)
    legs = {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + body * 0.884, 0.7) for s, sgn in SIDES}
    hands = {s: floor_hand(Vector((sgn * 0.26, -0.02, 0.035))) for s, sgn in SIDES}
    return base(T, legs, hands, knees={"l": FWD, "r": FWD}, elbows={s: FWD * 0.5 + X * (0.7 * sgn) for s, sgn in SIDES}, neck=-rad(25))


def dip_v(lean=(12, 26), extra=None, rings=False, legs="bent"):
    """Dips on parallel bars (or rings): chest dip (leaning forward) or triceps dip (upright, legs straight down);
    extra: "weighted" (dip belt plate), "assisted" (kneeling on a machine's pad)."""
    def move(poser, k, t):
        e = ease(k)
        top = straight_drop(poser, 0.27, 177)

        def straight(T):
            return {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + Vector((0, -0.04, -1)).normalized() * 0.884, 0.5) for s, sgn in SIDES}

        def bent(T):
            out = {}
            for s, sgn in SIDES:
                h = T @ poser.head0[f"thigh_{s}"]
                knee = h + Vector((0, -0.25, -1)).normalized() * poser.len[f"thigh_{s}"]
                out[s] = hanging_foot(knee + Vector((sgn * -0.02, 1, -0.55)).normalized() * poser.len[f"calf_{s}"], 0.5)
            return out
        legs_fn = kneeling_legs(poser) if extra == "assisted" else straight if legs == "straight" else bent
        drop, fwd = DIP_BOTTOM["triceps" if lean[1] < 10 else "chest"]
        p = on_dip_bars(poser, lerp(top, drop, e), lerp(lean[0], lean[1], e), legs_fn, lerp(0.0, fwd, e))
        T = p["torso"]
        if extra == "weighted":
            belt_plate(poser, T, p)
        elif extra == "assisted":
            assist_pad(poser, T, p)
        if rings:
            p["props"] = {f"Ring.{s.upper()}": Matrix.Translation(Vector((sgn * 0.27, 0.0, DIP_Z - 0.03))) for s, sgn in SIDES}
            p["cables"] = [(Vector((sgn * 0.27, 0.0, DIP_Z + 0.15)), Vector((sgn * 0.27, 0.0, 3.2)), 0.012, "strap") for s, sgn in SIDES]
        return p
    return move


def dip_kit(extra=None, rings=False):
    def build():
        out = {} if rings else {"Bars": kit.dip_station(DIP_Z)}
        if extra == "weighted":
            out["Plate"] = kit.plate(0.32)
        if extra == "assisted":
            out["Pad"] = kit.flat_pad("Pad", (0.42, 0.40, 0.06))
            out["Assist"] = kit.assist_frame(0.0, DIP_Z + 0.4)
        if rings:
            out.update({f"Ring.{s}": kit.ring(f"Ring.{s}") for s in "LR"})
        return out
    return build


def bench_dip(floor=False):
    """Bench dip: hands on the edge of a bench behind the hips, legs out straight on the heels; the hips go down in front
    of the bench until the elbows bend to about a right angle. floor: seated on the floor, hands behind, knees bent,
    torso leaning back; the hips lift as the arms straighten and sink toward the floor as they bend."""
    def move(poser, k, t):
        a = poser.head0["foot_l"]
        e = ease(k)
        x = poser.head0["upperarm_l"].x
        edge = Vector((0, 0.20, 0.035 if floor else 0.44 + 0.035))
        wrists = {s: Vector((sgn * 0.21, edge.y + 0.02, edge.z)) for s, sgn in SIDES}
        w = wrists["l"]
        if floor:
            top = Vector((x, w.y - 0.05, w.z + straight_drop(poser, 0.21, 176) * 0.99))
            bottom = Vector((x, w.y - 0.22, 0.38))
            lean = -55
        else:
            top = Vector((x, w.y - 0.06, w.z + straight_drop(poser, 0.21, 176)))
            bottom = Vector((x, w.y - 0.37, w.z + 0.15))
            lean = lerp(-4, -14, e)
        T = torso_to(poser, "upperarm_l", lerp(top, bottom, e), rotx(lean))
        if floor:
            hip = T @ poser.head0["thigh_l"]
            feet = {s: planted(poser, s, (sgn * 0.14, hip.y - 0.42, a.z), 6) for s, sgn in SIDES}
            knees = {"l": Z, "r": Z}
            fingers = FWD
        else:
            feet = {s: hanging_foot((sgn * 0.13, -0.75, 0.10), 0.1) for s, sgn in SIDES}
            knees = {"l": Z + FWD * 0.2, "r": Z + FWD * 0.2}
            fingers = (FWD + DOWN * 0.6).normalized()
        hands = {s: hand(wrists[s], fingers, DOWN, grip=0.3 if floor else 0.9) for s, sgn in SIDES}
        return base(T, feet, hands, knees=knees, elbows={s: BACK + X * (0.15 * sgn) for s, sgn in SIDES}, neck=rad(5))
    return move


# ---- triceps extensions and pushdowns

def ext_arm(poser, sh, s, sgn, u, n, bend, palm_fn, spread=0.0):
    """An arm extending: upper arm along u, forearm bent `bend` radians from straight toward n; palm_fn(f) → palm."""
    elbow = sh + u * poser.len[f"upperarm_{s}"]
    f = (u * math.cos(bend) + n * math.sin(bend) + X * (sgn * spread)).normalized()
    wrist = elbow + f * poser.len[f"lowerarm_{s}"]
    palm = palm_fn(f)
    return hand(wrist, f, palm, elbow=elbow), grip_at(wrist, f, palm)


OVERHEAD_LOW = (0, 0.75, 0.15)
OVERHEAD_HIGH = (0, 0.95, 2.05)


def overhead_ext(tool="barbell", one=False, lean=-2, pulley=None):
    """Overhead triceps extension, standing: upper arms straight up by the head and still; the forearms lower behind
    the head and extend to straight. tool: barbell, dumbbell (one, both hands under its top head), dumbbells-one (one
    arm), rope (from a low pulley behind, or a high one with the body leaning forward)."""
    def move(poser, k, t):
        T = torso(poser, lean=lean, move=(0, 0.04 if lean > 10 else 0, 0))
        R = T.to_3x3()
        up, bk, _ = _frame(R)
        p = base(T, stance(poser, 0.15, 8) if lean < 10 else {"l": planted(poser, "l", (0.14, -0.30, poser.head0["foot_l"].z), 8),
                                                                "r": planted(poser, "r", (-0.14, 0.25, poser.head0["foot_l"].z), 8)},
                 knees={"l": FWD, "r": FWD}, grip=1.3, neck=-rad(lean) * 0.3 if lean > 10 else 0.0)
        M = poser.trunk(p)
        bend = rad(lerp(8, 118, k))
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = poser.shoulder(M, s)
            if one and s == "r":
                hands[s] = on_hips(poser, M, s)
                continue
            u = (up + bk * -0.08 + X * (sgn * (0.02 if tool != "barbell" else 0.0))).normalized()
            n = (bk - u * u.dot(bk)).normalized()
            if tool == "barbell":
                h, g = ext_arm(poser, sh, s, sgn, u, n, bend, lambda f: -f.cross(X).normalized(), -0.12)
            elif tool == "dumbbell":
                h, g = ext_arm(poser, sh, s, sgn, u, n, bend, lambda f: -f.cross(X).normalized(), -0.40)
                h = hand(h["wrist"], (bk * 0.3 - X * sgn + up * 0.2).normalized(), up, elbow=h["elbow"], grip=0.5)
                g = h["wrist"] + up * 0.03 - X * (sgn * 0.04)
            else:  # one dumbbell in one hand or a rope: palms in
                h, g = ext_arm(poser, sh, s, sgn, u, n, bend, lambda f, sgn=sgn: -sgn * X, -0.35 if tool == "rope" else -0.12)
            hands[s], grips[s] = h, g
        p["hands"] = hands
        p["elbow_hint"] = {s: up + X * (0.2 * sgn) for s, sgn in SIDES}
        if tool == "barbell":
            p["props"] = {"EZ": Matrix.Translation((grips["l"] + grips["r"]) / 2)}
        elif tool == "dumbbell":
            top = (grips["l"] + grips["r"]) / 2
            p["props"] = {"Dumbbell.R": Matrix.Translation(top - Z * 0.11) @ Matrix(((0, 0, 1), (0, 1, 0), (-1, 0, 0))).to_4x4()}
        elif tool == "dumbbells-one":
            p["props"] = {"Dumbbell.L": held(hands["l"]["wrist"], hands["l"]["fingers"], hands["l"]["palm"])}
        else:
            p["cables"] = rope(pulley_at(*pulley), [grips["l"], grips["r"]], 0.16)
        return p
    return move


def skull_dumbbells(poser, k, t):
    """Dumbbell skullcrusher: lying on a bench, palms facing in, the dumbbells lower beside the head by bending only the
    elbows."""
    T = lying(poser)
    hands = {}
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((-sgn * 0.02, math.sin(rad(14)), math.cos(rad(14)))).normalized()
        n = (Y - u * u.dot(Y)).normalized()
        hands[s], _ = ext_arm(poser, sh, s, sgn, u, n, rad(lerp(6, 104, ease(k))), lambda f, sgn=sgn: -sgn * X, 0.04)
    return base(T, stance(poser, 0.32, 20, forward=0.15), hands, knees={s: Z - Y * 0.3 + X * (0.3 * sgn) for s, sgn in SIDES},
                neck=rad(8), grip=1.3, props={f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"]) for s, _ in SIDES})


def jm_press(poser, k, t):
    """JM press: lying, close grip; the bar lowers toward the chin as the elbows bend and travel toward the feet, half
    a close-grip press and half a skullcrusher, then presses back to straight arms over the shoulders."""
    T = lying(poser)
    hands, bars = {}, []
    e = ease(k)
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        a = rad(lerp(4, -42, e))  # upper arm tips toward the feet (-Y)
        u = Vector((-sgn * 0.05, math.sin(a), math.cos(a))).normalized()
        n = (Y - u * u.dot(Y)).normalized()
        h, g = ext_arm(poser, sh, s, sgn, u, n, rad(lerp(6, 100, e)), lambda f: X.cross(f).normalized(), -0.06)
        hands[s] = h
        bars.append(g)
    return base(T, stance(poser, 0.32, 20, forward=0.15), hands, knees={s: Z - Y * 0.3 + X * (0.3 * sgn) for s, sgn in SIDES},
                neck=rad(8), grip=1.3, props={"Barbell": Matrix.Translation((bars[0] + bars[1]) / 2)})


EXT_MACHINE = {"pad": 60, "seat_z": 0.50}


def ext_machine(poser, k, t):
    """Seated triceps extension machine: upper arms resting on a pad rising 60° in front, elbows on its top edge; the
    handles (on a lever pivoting at the elbows) lower from straight arms to the forehead and extend back up."""
    a = poser.head0["foot_l"]
    T = torso(poser, lean=6, move=(0, 0.05, EXT_MACHINE["seat_z"] + 0.11 - poser.head0["pelvis"].z))
    hip_y = (T @ poser.head0["thigh_l"]).y
    feet = {s: planted(poser, s, (sgn * 0.18, hip_y - 0.50, a.z), 10) for s, sgn in SIDES}
    pa = rad(EXT_MACHINE["pad"])
    u0 = Vector((0, -math.cos(pa), math.sin(pa)))
    n = Vector((0, math.sin(pa), math.cos(pa)))
    hands, grips, cables = {}, {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = (u0 + X * (sgn * 0.03)).normalized()
        hands[s], grips[s] = ext_arm(poser, sh, s, sgn, u, n, rad(lerp(8, 112, k)), lambda f: X.cross(f).normalized(), -0.06)
        cables.append((hands[s]["elbow"] + X * (sgn * 0.17), grips[s] + X * (sgn * 0.17), 0.018, "frame"))
    p = base(T, feet, hands, knees={"l": FWD, "r": FWD}, grip=1.3, neck=-rad(6))
    p["props"] = {"Handle": Matrix.Translation((grips["l"] + grips["r"]) / 2) @ Matrix.Diagonal((0.68 / 0.5, 1, 1, 1))}
    p["cables"] = cables
    return p


def ext_machine_kit():
    sh = torso_pt(SH_REST, 6, (0, 0.05, EXT_MACHINE["seat_z"] + 0.11 - PEL_REST.z))
    pa = rad(EXT_MACHINE["pad"])
    u = Vector((0, -math.cos(pa), math.sin(pa)))
    n = Vector((0, math.sin(pa), math.cos(pa)))
    c = sh + u * 0.15 - n * 0.075
    parts = kit.seat_parts(0.10, EXT_MACHINE["seat_z"]) + [kit.box((0.50, 0.32, 0.06), tuple(c), kit.pad(), 0.02, tilt=("X", math.pi - pa)),
                                                            kit.rod((0, c.y + 0.05, c.z - 0.12), (0, c.y + 0.25, 0.03), 0.03, kit.frame())]
    return {"Machine": kit.machine("Machine", parts), "Handle": kit.handle("bar", "Handle")}


TRX_BEHIND = Vector((0, 1.9, 2.45))


def suspension_ext(poser, k, t):
    """Suspension triceps extension: facing away from the anchor, leaning forward on straight legs with the hands
    overhead in front; bend the elbows to bring the hands to the forehead, then extend to push the body back up."""
    a = poser.head0["foot_l"]
    beta = rad(lerp(24, 34, k))
    feet = {s: planted(poser, s, (sgn * 0.14, 0.05, a.z), 6) for s, sgn in SIDES}
    reach = poser.head0["pelvis"].z - a.z
    pel = Vector((0, 0.05 - 0.02 - math.sin(beta) * reach, a.z + math.cos(beta) * reach))
    T = torso_to(poser, "pelvis", pel, rotx(math.degrees(beta)))
    R = T.to_3x3()
    up, bk, fwd = _frame(R)
    p = base(T, feet, knees={"l": FWD, "r": FWD}, grip=1.25, neck=-rad(10))
    hands, cables = {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = (up * 0.85 + fwd * 0.55 + X * (sgn * 0.04)).normalized()
        n = (bk - u * u.dot(bk)).normalized()
        hands[s], g = ext_arm(poser, sh, s, sgn, u, n, rad(lerp(10, 112, k)), lambda f: X.cross(f).normalized(), -0.06)
        cables.append((TRX_BEHIND + X * (0.03 * sgn), g, 0.013, "strap"))
    p["hands"], p["cables"] = hands, cables
    p["elbow_hint"] = {s: up + X * (0.2 * sgn) for s, sgn in SIDES}
    return p


def pushdown_v(handle="bar", grip="pron", one=False):
    """Triceps pushdown variations on a high cable: a straight bar overhand or underhand (reverse grip), a V-bar, a
    rope (hands spreading apart at the bottom), or one arm with a D-handle."""
    def move(poser, k, t):
        T = torso(poser, lean=10, move=(0, 0.04, 0))
        p = base(T, stance(poser, 0.15, 8), grip=1.3)
        M = poser.trunk(p)
        phi = rad(lerp(96, 6, ease(k)))
        hands, grips = {}, {}
        for s, sgn in SIDES:
            if one and s == "r":
                hands[s] = on_hips(poser, M, s)
                continue
            sh = at(T, poser, f"upperarm_{s}")
            elbow = sh + Vector((-sgn * 0.04, -0.2, -1)).normalized() * poser.len[f"upperarm_{s}"]
            inward = {"bar": 0.22, "v": 0.45, "rope": lerp(0.45, -0.05, ease(k)), "d": 0.15}[handle]
            f = Vector((-sgn * inward, -math.sin(phi), -math.cos(phi))).normalized()
            wrist = elbow + f * poser.len[f"lowerarm_{s}"]
            if handle in ("rope", "d"):
                palm = -sgn * X
            elif handle == "v":
                palm = (X.cross(f) - X * (sgn * 0.8)).normalized()
            else:
                palm = X.cross(f) if grip == "pron" else -X.cross(f)
            hands[s] = hand(wrist, f, palm, elbow=elbow)
            grips[s] = grip_at(wrist, f, palm)
        p["hands"] = hands
        pul = pulley_at(*PUSHDOWN)
        if handle == "rope":
            p["cables"] = rope(pul, [grips["l"], grips["r"]], 0.14)
        elif one:
            p["props"] = {"Handle.L": held(hands["l"]["wrist"], hands["l"]["fingers"], hands["l"]["palm"])}
            p["cables"] = [(pul, grips["l"])]
        else:
            c = (grips["l"] + grips["r"]) / 2
            p["props"] = {"Handle": Matrix.Translation(c)}
            p["cables"] = [(pul, c)]
        return p
    return move


# ---- deadlifts and hinges

def dl_v(load="barbell", width=0.14, toe=8, x=0.25, start_z=0.225, lean0=64, lean_mid=52, bar_dy=-0.10, knees_out=0.2):
    """Deadlift variations: from the floor (or rack pins at start_z), shoulders just ahead of the bar, chest over it
    until it passes the knees, then hips through to a full lockout. load: barbell, smith (bar on rails), dumbbells (beside
    the feet, palms in), band (under the feet), trap (hex bar, palms in at the sides)."""
    neutral = load in ("dumbbells", "trap")

    def move(poser, k, t):
        feet = stance(poser, width, toe)
        ankle = feet["l"]["ankle"]
        fingers, palm = (DOWN, -X) if neutral else (DOWN, BACK)
        bar_y = ankle.y + bar_dy
        wy = bar_y - (0.0 if neutral else PALM[1])
        sh0 = poser.head0["upperarm_l"]
        w0 = wrist_for(Vector((x, bar_y, start_z)), fingers, palm)
        sh_start = Vector((sh0.x, w0.y - (0.0 if neutral else 0.025), 0))
        sh_start.z = reach_z(Vector((sh0.x, sh_start.y, w0.z)), (w0.x, w0.y), 0.533, up=True)
        m0 = torso_to(poser, "upperarm_l", sh_start, rotx(lean0)).translation - torso(poser, lean=lean0).translation
        lean = lerp(lean0, lean_mid, min(1.0, k / 0.42)) if k < 0.42 else lerp(lean_mid, -1.0, ease((k - 0.42) / 0.58))
        T = torso(poser, lean=lean, move=lerp(m0, Vector((0, 0.0, 0.009)), ease(k)))
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            pm = -sgn * X if neutral else palm
            wz = reach_z(sh, (sgn * x, wy), 0.533)
            hands[s] = hand(Vector((sgn * x, wy, wz)), fingers, pm)
            grips[s] = grip_at(hands[s]["wrist"], fingers, pm)
        p = base(T, feet, hands, knees={"l": FWD + X * knees_out, "r": FWD - X * knees_out},
                 elbows={"l": BACK + X * 0.4, "r": BACK - X * 0.4}, neck=-rad(lean) * 0.45, grip=1.3)
        mid = Vector((0, grips["l"].y, (grips["l"].z + grips["r"].z) / 2))
        if load in ("barbell", "smith"):
            p["props"] = {"Barbell": Matrix.Translation(mid)}
        elif load == "trap":
            p["props"] = {"Trap": Matrix.Translation(mid)}
        elif load == "dumbbells":
            p["props"] = {f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], fingers, -sgn * X) for s, sgn in SIDES}
        elif load == "band":
            p["cables"] = [(ball_of(poser, s, width, toe) - Z * 0.02, grips[s], 0.011) for s, _ in SIDES]
        return p
    return move


def rdl_v(load="barbell", lean=66, move=(0, 0.20, -0.06), x=0.25, smith=False):
    """Romanian deadlift family: soft knees, hips pushed back, the weight close to the legs. load: barbell, dumbbells
    (in front of the thighs), back (a good morning: the bar on the upper back), rope (a cable pull-through from a low
    pulley behind, the rope between the legs)."""
    def mv(poser, k, t):
        feet = stance(poser, 0.17 if load == "rope" else 0.14, 10 if load == "rope" else 8)
        L = lerp(3, lean, k)
        T = torso(poser, lean=L, move=tuple(lerp(0.0, v, k) for v in move))
        p = base(T, feet, knees={"l": FWD + X * 0.15, "r": FWD - X * 0.15}, elbows={"l": BACK + X * 0.4, "r": BACK - X * 0.4},
                 neck=-rad(L) * 0.45, grip=1.3)
        if load == "back":
            load_back_bar(poser, p, T, {s: at(T, poser, f"upperarm_{s}") for s, _ in SIDES}, k)
            return p
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            if load == "rope":
                w = Vector((sgn * 0.05, sh.y + 0.02, 0))
                w.z = reach_z(sh, (w.x, w.y), 0.532)
                hands[s] = hand(w, DOWN, -sgn * X)
            else:
                wy = SMITH_RDL_Y + PALM[1] if smith else lerp(-0.145, -0.135, k)
                fingers, palm = DOWN, BACK
                hands[s] = hand(Vector((sgn * x, wy, reach_z(sh, (sgn * x, wy), 0.532))), fingers, palm)
            grips[s] = grip_at(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"])
        p["hands"] = hands
        if load == "rope":
            p["cables"] = rope(pulley_at(*PULL_THROUGH), [grips["l"], grips["r"]], 0.18)
        elif load == "dumbbells":
            p["props"] = {f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], DOWN, BACK) for s, _ in SIDES}
        else:
            p["props"] = {"Barbell": Matrix.Translation(Vector((0, grips["l"].y, grips["l"].z)))}
        return p
    return mv


SMITH_RDL_Y = -0.17
PULL_THROUGH = (0, 1.25, 0.15)


def kettlebell_swing(poser, k, t):
    """Kettlebell swing: a hip hinge done fast; the bell swings back between the legs as the hips go back, then the hips
    snap through and the straight arms float it to chest height."""
    feet = stance(poser, 0.20, 14)
    L = lerp(0, 62, k)
    T = torso(poser, lean=L, move=(0, lerp(0.0, 0.18, k), lerp(0.0, -0.10, k)))
    p = base(T, feet, knees={"l": FWD + X * 0.3, "r": FWD - X * 0.3}, neck=-rad(L) * 0.4, grip=1.3)
    a = rad(lerp(88, -28, k))  # arm angle from straight down, forward positive
    d = Vector((0, -math.sin(a), -math.cos(a)))
    hands, grips = {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        w = sh + (d * 0.52 + X * (-sgn * 0.13))
        hands[s] = hand(w, d, Vector((0, math.cos(a), -math.sin(a))), grip=1.3)  # overhand on the handle
        grips.append(grip_at(w, d, hands[s]["palm"]))
    g = (grips[0] + grips[1]) / 2
    zz = -d  # the bell swings out along the arms
    ax = X
    p["hands"] = hands
    p["elbow_hint"] = {s: BACK + X * (0.3 * sgn) for s, sgn in SIDES}
    p["props"] = {"Kettlebell": Matrix.Translation(g) @ Matrix((ax, zz.cross(ax), zz)).transposed().to_4x4()}
    return p


# ---- bridges and hip thrusts

def bridge_v(floor=False, load=None, one_leg=False, partial=False, smith=False):
    """Hip thrust (upper back on a bench) or glute bridge (shoulders on the floor): feet flat, the hips drive up until
    shoulders, hips and knees line up. load: None (hands out on the bench or floor), barbell, dumbbell (held on the
    hips), machine (a padded lever over the hips). one_leg: the other knee drawn up. partial: only the top half."""
    def move(poser, k, t):
        a = poser.head0["foot_l"]
        x = poser.head0["upperarm_l"].x
        if floor:
            b = rad(lerp(10 if partial else 0, 26, k))  # hips rise above the shoulders
            sh = Vector((x, 0.30, FLOOR_Z))
            up = Vector((0, math.cos(b), -math.sin(b)))
            b_top = rad(26)
            up_top = Vector((0, math.cos(b_top), -math.sin(b_top)))
        else:
            b = rad(lerp(16 if partial else 34, 0, k))
            sh = Vector((x, 0.30, BENCH_TOP + 0.08))
            up = Vector((0, math.cos(b), math.sin(b)))
            up_top = Vector((0, 1, 0))
        T = torso_to(poser, "upperarm_l", sh, orient(up))
        hip_top = sh - up_top * 0.472
        knee_top = hip_top - up_top * poser.len["thigh_l"]
        feet = {s: planted(poser, s, (sgn * 0.16, knee_top.y - 0.02, a.z), 10) for s, sgn in SIDES}
        knees = {"l": Z + X * 0.2, "r": Z - X * 0.2}
        if one_leg:
            hr = T @ poser.head0["thigh_r"]
            knee = hr + (-up + Z * 2.2).normalized() * poser.len["thigh_r"]
            feet["r"] = hanging_foot(knee + Vector((0, -1, 0.15)).normalized() * poser.len["calf_r"], 0.3)
            knees["r"] = FWD + Z
        p = base(T, feet, knees=knees, neck=b if not floor else 0.0)
        R = T.to_3x3()
        pel = T @ Vector((0, poser.head0["pelvis"].y - 0.13, poser.head0["pelvis"].z - 0.04)) + R @ (FWD * 0.05)
        if load is None:
            z = FLOOR_Z - 0.07 if floor else BENCH_TOP + 0.03
            p["hands"] = {s: floor_hand(Vector((sgn * 0.42, sh.y - (0.25 if floor else 0.05), z + 0.0)), -Y) for s, sgn in SIDES}
            p["elbow_hint"] = {"l": X, "r": -X}
            return p
        if smith:
            pel = Vector((0, SMITH_HT_Y, pel.z))
        if load == "dumbbell":
            top = pel + R @ (FWD * 0.04)
            p["hands"] = {s: hand(top + R @ Vector((sgn * 0.09, 0.02, 0.0)), (R @ DOWN + X * (-sgn * 0.4)).normalized(), -(R @ FWD), grip=0.7)
                          for s, sgn in SIDES}
            p["props"] = {"Dumbbell.R": Matrix.Translation(top + R @ (FWD * 0.03)) @ Matrix.Rotation(math.pi / 2, 4, "Z")}
        else:
            half = 0.33 if load != "machine" else 0.30
            p["hands"] = {s: hand(wrist_for(pel + X * (half * sgn), R @ DOWN, -(R @ FWD)), R @ DOWN, -(R @ FWD)) for s, sgn in SIDES}
            if load == "machine":
                p["props"] = {"Pad": Matrix.Translation(pel + R @ (FWD * 0.02))}
                p["cables"] = [(pel + X * (sgn * 0.30), Vector((sgn * 0.30, pel.y - 0.75, 0.30)), 0.025, "frame") for s, sgn in SIDES]
            else:
                p["props"] = {"Barbell": Matrix.Translation(pel)}
        p["elbow_hint"] = {s: X * sgn + Z * 0.3 for s, sgn in SIDES}
        return p
    return move


SMITH_HT_Y = -0.18


def bridge_kit(floor=False, load=None, smith=False):
    def build():
        out = {} if floor else {"Bench": kit.bench_across(0.42)}
        if load == "barbell":
            out["Barbell"] = kit.barbell(0.45)
        if load == "dumbbell":
            out["Dumbbell.R"] = kit.dumbbell("Dumbbell.R", head=0.075)
        if load == "machine":
            out["Pad"] = kit.pad_roller("Pad", 0.62, 0.07)
        if smith:
            out["Smith"] = kit.smith(SMITH_HT_Y)
        return out
    return build


# ---- seated rows

def cable_row_v(handle="bar", one=False):
    """Seated cable row with any handle: bar (shoulder width), wide (a long bar), v (a V-handle, palms in, hands close),
    d (one arm, the other hand on the thigh)."""
    def move(poser, k, t):
        e = ease(k)
        T = seated(poser, 0.12, 0.40, lean=lerp(10, -4, e))
        feet = {s: {"ankle": Vector((sgn * 0.15, -0.60, 0.30)), "rot": rotx(-68) @ Quaternion(Z, sgn * rad(8))} for s, sgn in SIDES}
        M = poser.trunk({"torso": T})
        hands, grips = {}, {}
        half = {"bar": 0.15, "wide": 0.32, "v": 0.05, "d": 0.12}[handle]
        for s, sgn in SIDES:
            sh = poser.shoulder(M, s)
            if one and s == "r":
                knee = T @ poser.head0["thigh_r"] + Vector((0, -0.40, 0.08))
                hands[s] = hand(knee, (FWD + DOWN * 0.5).normalized(), DOWN, grip=0.4)
                continue
            reach = sh + (ROW_PULLEY + X * (half * sgn) - sh).normalized() * 0.53
            belly = T @ Vector((sgn * max(half, 0.13), poser.head0["pelvis"].y - 0.17, poser.head0["pelvis"].z + 0.18))
            wrist = lerp(reach, belly, e)
            f = (ROW_PULLEY - wrist).normalized()
            palm = -sgn * X if handle in ("v", "d") else DOWN
            hands[s] = hand(wrist, f, palm)
            grips[s] = grip_at(wrist, f, palm)
        p = base(T, feet, hands, knees={"l": Z + FWD * 0.3, "r": Z + FWD * 0.3},
                 elbows={s: BACK + DOWN * 0.6 + X * (0.2 * sgn) for s, sgn in SIDES}, grip=1.3)
        c = sum(grips.values(), Vector()) / len(grips)
        name = "Handle.L" if one else "Handle"
        p["props"] = {name: held(hands["l"]["wrist"], hands["l"]["fingers"], hands["l"]["palm"]) if one else Matrix.Translation(c)}
        p["cables"] = [(ROW_PULLEY, c)]
        return p
    return move


def cable_row_kit(handle="bar"):
    def build():
        out = seated_row_kit()
        del out["Handle"]
        if handle == "d":
            out["Handle.L"] = kit.handle("d", "Handle.L")
        elif handle == "wide":
            out["Handle"] = kit.lat_bar()
        else:
            out["Handle"] = kit.handle("v" if handle == "v" else "bar")
        return out
    return build


MROW = {"seat_y": 0.10, "seat_z": 0.47, "lean": 4}
# line: (slope of the pull, where the hands finish relative to the shoulder: x out, y, z), elbows ending near 75°
MROW_LINES = {"mid": (-0.05, (0.08, -0.12, -0.28)), "high": (0.62, (0.10, -0.22, -0.20)), "low": (-0.75, (0.0, 0.06, -0.33))}


def machine_row(line="mid", neutral=True):
    """Chest-supported row machine: seated, chest against a pad, the handles pulled along the machine's line (mid:
    horizontal; high: from above and in front, down and back; low: from below, up and back) until the hands are beside
    the body and the elbows well behind it."""
    dz, end = MROW_LINES[line]

    def move(poser, k, t):
        e = ease(k)
        T = seated(poser, MROW["seat_y"], MROW["seat_z"], lean=MROW["lean"])
        p = base(T, seated_feet(poser, T, 0.50, 0.18), knees={"l": FWD, "r": FWD}, grip=1.3)
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            d = Vector((sgn * 0.03, -1, dz)).normalized()
            start = sh + d * 0.525
            stop = sh + Vector((sgn * end[0], end[1], end[2]))
            w = lerp(start, stop, e)
            f = (start + d * 0.2 - w).normalized()
            palm = -sgn * X if neutral else DOWN
            hands[s], grips[s] = hand(w, f, palm), grip_at(w, f, palm)
        p["hands"] = hands
        p["elbow_hint"] = {s: BACK + (DOWN * 0.5 if line != "high" else X * (0.5 * sgn)) + X * (0.3 * sgn) for s, sgn in SIDES}
        p["props"] = {f"Handle.{s.upper()}": held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"]) for s, _ in SIDES}
        p["cables"] = []
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            d = Vector((sgn * 0.03, -1, dz)).normalized()
            pivot = sh + d * 1.15 + Vector((sgn * 0.08, 0, -0.10))
            p["cables"].append((pivot, grips[s] + X * (sgn * 0.08), 0.022, "frame"))
        return p
    return move


def machine_row_kit(line="mid", plates=True):
    def build():
        T_sh = torso_pt(SH_REST, MROW["lean"], (0, 0, 0))
        sh_y = MROW["seat_y"] + (T_sh.y - torso_pt(PEL_REST + Vector((0.111, 0.01, -0.005)), MROW["lean"], (0, 0, 0)).y)
        chest = Vector((0, sh_y - 0.21, MROW["seat_z"] + 0.48))
        parts = kit.seat_parts(MROW["seat_y"], MROW["seat_z"]) + [
            kit.box((0.34, 0.07, 0.36), tuple(chest), kit.pad(), 0.02),
            kit.rod((0, chest.y - 0.05, chest.z - 0.15), (0, chest.y - 0.35, 0.03), 0.03, kit.frame()),
            kit.box((0.5, 0.06, 0.04), (0, chest.y - 0.35, 0.02), kit.frame())]
        dz = MROW_LINES[line][0]
        for sgn in (-1, 1):
            d = Vector((sgn * 0.03, -1, dz)).normalized()
            piv = Vector((0.2 * sgn, sh_y, MROW["seat_z"] + 0.095 + 0.47)) + d * 1.15 + Vector((sgn * 0.08, 0, -0.10))
            parts.append(kit.box((0.08, 0.08, max(piv.z, 0.1)), (piv.x, piv.y, max(piv.z, 0.1) / 2), kit.frame()))
        if not plates:
            parts += kit.stack_parts(0, sh_y - 1.45, 1.8)
        out = {"Machine": kit.machine("Machine", parts)}
        out.update({f"Handle.{s}": kit.handle("d", f"Handle.{s}") for s in "LR"})
        return out
    return build


# ---- pulldowns

BAND_HIGH = Vector((0, -0.85, 2.45))


def lpd_v(handle="wide", kneel=False, band=False, one=False, lever=False):
    """Lat pulldown variations: handle wide (overhand), close (a V-handle, palms in), under (shoulder width, palms
    toward the face), one (a D-handle, one arm), lever (a machine's separate handles moving on arcs); band: a band
    anchored high in front instead of the cable, seated on a bench or kneeling tall on the floor."""
    def move(poser, k, t):
        e = ease(k)
        if kneel:
            a = poser.head0["foot_l"]
            T = torso(poser, lean=lerp(-4, -10, e), move=(0, 0.05, 0.06 + poser.len["thigh_l"] + 0.005 - poser.head0["thigh_l"].z))
            feet = {}
            for s, sgn in SIDES:
                knee = Vector((sgn * 0.13, 0.06, 0.06))
                feet[s] = hanging_foot(knee + Vector((0, poser.len[f"calf_{s}"] - 0.02, 0.0)), 1.2)
            knees = {"l": FWD, "r": FWD}
        else:
            T = seated(poser, 0.05, 0.46, lean=lerp(-8, -16, e))
            feet, knees = seated_feet(poser, T, 0.50, 0.17), {"l": FWD + X * 0.1, "r": FWD - X * 0.1}
        p = base(T, feet, knees=knees, grip=1.3, neck=-rad(10) * e)
        M = poser.trunk(p)
        half = {"wide": 0.42, "close": 0.06, "under": 0.20, "one": 0.18, "lever": 0.34}[handle]
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = poser.shoulder(M, s)
            if one and s == "r":
                hands[s] = hand(T @ poser.head0["thigh_r"] + Vector((0.0, -0.30, 0.10)), (FWD + DOWN * 0.5).normalized(), DOWN, grip=0.4)
                continue
            fingers = Z
            palm = BACK if handle == "under" else (-sgn * X if handle in ("close", "one", "lever") else FWD)
            top_w = Vector((sgn * half, sh.y - 0.06, reach_z(sh, (sgn * half, sh.y - 0.06), 0.533, up=True)))
            bottom_w = Vector((sgn * max(half, 0.10 if handle == "close" else half), sh.y - 0.17,
                               sh.z - (0.05 if handle in ("wide", "lever") else 0.10 if handle == "close" else 0.04)))
            if handle == "close":
                bottom_w.x = sgn * 0.06
            w = path([top_w, (top_w + bottom_w) / 2 + FWD * 0.06, bottom_w], e)
            hands[s], grips[s] = hand(w, fingers, palm), grip_at(w, fingers, palm)
        p["hands"] = hands
        p["elbow_hint"] = {s: DOWN + X * ((0.7 if handle in ("wide", "lever") else 0.3) * sgn) + BACK * 0.25 for s, sgn in SIDES}
        c = sum(grips.values(), Vector()) / len(grips)
        if band:
            p["cables"] = [(BAND_HIGH + X * (0.04 * sgn), grips[s], 0.011) for s, sgn in SIDES]
        elif lever:
            p["props"] = {f"Handle.{s.upper()}": held(hands[s]["wrist"], Z, hands[s]["palm"]) for s, _ in SIDES}
            p["cables"] = [(Vector((sgn * 0.42, 0.55, 2.25)), grips[s] + X * (sgn * 0.07), 0.022, "frame") for s, sgn in SIDES]
        elif one:
            p["props"] = {"Handle.L": held(hands["l"]["wrist"], Z, hands["l"]["palm"])}
            p["cables"] = [(LPD_PULLEY + X * 0.15, grips["l"])]
        else:
            p["props"] = {"Handle": Matrix.Translation(c) if handle != "under" else Matrix.Translation(c)}
            p["cables"] = [(LPD_PULLEY, c)]
        return p
    return move


def lpd_kit(handle="wide", band=False, kneel=False, lever=False):
    def build():
        if band:
            return {} if kneel else {"Bench": kit.box((0.36, 0.36, 0.46), (0, 0.05, 0.23), kit.pad(), 0.02)}
        out = lat_pulldown_kit()
        if lever:
            del out["Handle"]
            parts = [kit.box((0.08, 0.08, 2.3), (sgn * 0.42, 0.55, 1.15), kit.frame()) for sgn in (-1, 1)]
            out["Levers"] = kit.machine("Levers", parts)
            out.update({f"Handle.{s}": kit.handle("d", f"Handle.{s}") for s in "LR"})
        elif handle == "close":
            out["Handle"] = kit.handle("v")
        elif handle == "under":
            out["Handle"] = kit.handle("bar")
        elif handle == "one":
            del out["Handle"]
            out["Handle.L"] = kit.handle("d", "Handle.L")
        return out
    return build


# ---- raises, shrugs, calf raises, upright rows

FRONT_CABLE = (0, 0.85, 0.12)


def front_raise_v(tool="barbell"):
    """Front raise to shoulder height with straight arms. tool: barbell (overhand, shoulder width), plate (held at
    its sides), band (under the feet), cable (a bar from a low pulley behind, the cable between the legs)."""
    def move(poser, k, t):
        T = torso(poser, lean=1)
        p = base(T, stance(poser, 0.15, 8), grip=1.35)
        a = rad(lerp(6, 92, k))
        half = {"barbell": 0.22, "plate": 0.17, "band": 0.20, "cable": 0.16}[tool]
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            inward = (half - sh.x) / 0.53
            u = Vector((sgn * inward, -math.sin(a), -math.cos(a))).normalized()
            elbow = sh + u * poser.len[f"upperarm_{s}"]
            f = Vector((sgn * inward, -math.sin(a + rad(4)), -math.cos(a + rad(4)))).normalized()
            wrist = elbow + f * poser.len[f"lowerarm_{s}"]
            palm = -sgn * X if tool == "plate" else Vector((0, math.cos(a), -math.sin(a)))
            hands[s], grips[s] = hand(wrist, f, palm, elbow=elbow), grip_at(wrist, f, palm)
        p["hands"] = hands
        c = (grips["l"] + grips["r"]) / 2
        if tool == "barbell":
            p["props"] = {"Barbell": Matrix.Translation(c)}
        elif tool == "plate":
            f = hands["l"]["fingers"]
            p["props"] = {"Plate": Matrix.Translation(c) @ Matrix((X, f.cross(X), f)).transposed().to_4x4()}
        elif tool == "band":
            p["cables"] = [(ball_of(poser, s, 0.15, 8) - Z * 0.02, grips[s], 0.011) for s, _ in SIDES]
        else:
            p["props"] = {"Handle": Matrix.Translation(c)}
            p["cables"] = [(pulley_at(*FRONT_CABLE), Vector((0, 0.05, 0.55))), (Vector((0, 0.05, 0.55)), c)]
        return p
    return move


def suspension_raise(poser, k, t):
    """Suspension front raise: leaning back from the heels holding the straps with straight arms in front; raising
    the arms overhead pulls the body up."""
    a = poser.head0["foot_l"]
    beta = rad(lerp(28, 18, k))
    feet = {s: planted(poser, s, (sgn * 0.14, 0.05, a.z), 6) for s, sgn in SIDES}
    reach = poser.head0["pelvis"].z - a.z
    pel = Vector((0, 0.03 + math.sin(beta) * reach, a.z + math.cos(beta) * reach))
    T = torso_to(poser, "pelvis", pel, rotx(-math.degrees(beta)))
    R = T.to_3x3()
    up, bk, fwd = _frame(R)
    p = base(T, feet, knees={"l": FWD, "r": FWD}, grip=1.25)
    hands, cables = {}, []
    arm = rad(lerp(80, 168, k))  # from the torso line, toward the head
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        d = (-up * math.cos(arm) + fwd * math.sin(arm) + X * (sgn * 0.05)).normalized()
        w = sh + d * 0.52
        palm = (-up * math.sin(arm) - fwd * math.cos(arm)).normalized()  # palms down on the handles
        hands[s] = hand(w, d, palm, grip=1.2)
        cables.append((SUSPENSION + X * (0.03 * sgn), grip_at(w, d, palm), 0.013, "strap"))
    p["hands"], p["cables"] = hands, cables
    return p


LAT_TOWERS = ((-0.85, 0.05, 0.15), (0.85, 0.05, 0.15))


def lateral_raise_v(tool="band", seated=False):
    """Lateral raise variations (front view): a band under both feet, cables crossing in front from two low pulleys,
    seated with dumbbells, or a machine whose pads lift at the elbows."""
    def move(poser, k, t):
        a0 = poser.head0["foot_l"]
        if seated or tool == "machine":
            T = torso(poser, lean=2, move=(0, 0.05, 0.47 + 0.11 - poser.head0["pelvis"].z))
            hip_y = (T @ poser.head0["thigh_l"]).y
            feet = {s: planted(poser, s, (sgn * 0.20, hip_y - 0.50, a0.z), 10) for s, sgn in SIDES}
        else:
            T = torso(poser, lean=2)
            feet = stance(poser, 0.15, 8)
        p = base(T, feet, knees={"l": FWD + X * 0.1, "r": FWD - X * 0.1}, grip=1.35)
        a = rad(lerp(10, 88, k))
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            u = Vector((sgn * math.sin(a), -0.12, -math.cos(a))).normalized()
            elbow = sh + u * poser.len[f"upperarm_{s}"]
            af = a - rad(14 if tool != "machine" else 70)
            f = Vector((sgn * math.sin(af), -0.2, -math.cos(af))).normalized()
            if tool == "machine":
                f = (Vector((0, -1, 0.15)) + u * 0.3).normalized()  # forearms forward, hands on the handles
            wrist = elbow + f * poser.len[f"lowerarm_{s}"]
            palm = Vector((-sgn * math.cos(af), 0, -math.sin(af))) if tool != "machine" else -sgn * X
            hands[s], grips[s] = hand(wrist, f, palm, elbow=elbow, grip=1.35 if tool != "machine" else 1.1), grip_at(wrist, f, palm)
        p["hands"] = hands
        if tool == "dumbbells":
            p["props"] = {f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"]) for s, _ in SIDES}
        elif tool == "band":
            p["cables"] = [(ball_of(poser, s, 0.15, 8) - Z * 0.02, grips[s], 0.011) for s, _ in SIDES]
        elif tool == "cable":  # each hand holds the cable from the opposite side's low pulley
            p["props"] = {f"Handle.{s.upper()}": held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"]) for s, _ in SIDES}
            p["cables"] = [(pulley_at(*LAT_TOWERS[0 if s == "l" else 1]), grips[s]) for s, _ in SIDES]
        else:
            p["props"] = {f"Pad.{s.upper()}": Matrix.Translation(hands[s]["elbow"] + X * (sgn * 0.06)) @ Matrix.Rotation(math.pi / 2, 4, "Y")
                          for s, sgn in SIDES}
            p["cables"] = [(Vector((sgn * 0.20, 0.10, at(T, poser, f"upperarm_{s}").z)), hands[s]["elbow"] + X * (sgn * 0.06), 0.022, "frame")
                           for s, sgn in SIDES]
        return p
    return move


def lateral_raise_kit(tool, seated=False):
    def build():
        out = {}
        if seated or tool == "machine":
            parts = kit.seat_parts(0.05, 0.47) + (kit.back_parts(0.18, 0.50, rad(4), 0.55) if tool == "machine" else [])
            out["Seat"] = kit.machine("Seat", parts)
        if tool == "dumbbells":
            out.update(DUMBBELLS())
        elif tool == "cable":
            out.update(towers(*LAT_TOWERS, handles=(("d", "Handle.L"), ("d", "Handle.R")))())
        elif tool == "machine":
            out.update({f"Pad.{s}": kit.pad_roller(f"Pad.{s}", 0.22, 0.06) for s in "LR"})
        return out
    return build


SHRUG_CABLE = (0, -0.75, 0.12)


def shrug_v(tool="barbell", smith=False):
    """Shrug with a barbell (or Smith bar) in front of the thighs, a cable bar from a low pulley in front, or a
    machine's handles at the sides: straight arms, shoulders up toward the ears and down."""
    def move(poser, k, t):
        p = base(torso(poser, lean=1), stance(poser, 0.15, 8), shrug=rad(lerp(0, 26, k)), grip=1.35)
        M = poser.trunk(p)
        hands, grips = {}, {}
        for s, sgn in SIDES:
            sh = poser.shoulder(M, s)
            if tool == "machine":
                w = sh + Vector((sgn * 0.06, -0.02, -0.528))
                hands[s] = hand(w, DOWN, -sgn * X)
            else:
                y = SMITH_SHRUG_Y + PALM[1] if smith else sh.y - 0.10
                w = Vector((sgn * 0.24, y, 0))
                w.z = reach_z(sh, (w.x, w.y), 0.528)
                hands[s] = hand(w, DOWN, BACK)
            grips[s] = grip_at(hands[s]["wrist"], DOWN, hands[s]["palm"])
        p["hands"] = hands
        c = Vector((0, grips["l"].y, grips["l"].z))
        if tool in ("barbell", "smith"):
            p["props"] = {"Barbell": Matrix.Translation(c)}
        elif tool == "cable":
            p["props"] = {"Handle": Matrix.Translation(c) @ Matrix.Diagonal((1.2, 1, 1, 1))}
            p["cables"] = [(pulley_at(*SHRUG_CABLE), c)]
        else:
            p["props"] = {f"Handle.{s.upper()}": held(hands[s]["wrist"], DOWN, -sgn * X) for s, sgn in SIDES}
            p["cables"] = [(grips[s] + Vector((sgn * 0.05, 0.0, 0.0)), Vector((sgn * 0.30, 0.55, 0.30)), 0.022, "frame") for s, sgn in SIDES]
        return p
    return move


SMITH_SHRUG_Y = -0.12


def calf_v(load="dumbbells", one=False, step=0.0, smith=False):
    """Standing calf raise with a barbell (or Smith bar) on the back, dumbbells, or a machine's shoulder pads; step: the
    balls of the feet on a block that high, so the heels drop below it first. one: on the near foot only."""
    def move(poser, k, t):
        heel = lerp(-14 if step else 0, 30, k)
        width = 0.12 if one else 0.14
        ball = {s: ball_of(poser, s, width, 8) + Z * step for s, _ in SIDES}
        feet = {s: on_toes(poser, s, ball[s], heel) for s, _ in SIDES}
        rise = feet["l"]["ankle"].z - poser.head0["foot_l"].z
        T = torso(poser, lean=1, move=(0.035 if one else 0.0, feet["l"]["ankle"].y - poser.head0["foot_l"].y, rise))
        if one:
            hip_r = T @ poser.head0["thigh_r"]
            feet["r"] = hanging_foot(hip_r + Vector((-0.02, 0.24, -0.58)), 0.5)
        p = base(T, feet, knees={"l": FWD, "r": FWD}, grip=1.3)
        sh = {s: at(T, poser, f"upperarm_{s}") for s, _ in SIDES}
        if load == "barbell":
            load_back_bar(poser, p, T, sh, k)
        elif load == "dumbbells":
            if one:
                M = poser.trunk(p)
                w = sh["l"] + Vector((0.06, 0.0, -0.528))
                p["hands"] = {"l": hand(w, DOWN, -X), "r": on_hips(poser, M, "r")}
                p["props"] = {"Dumbbell.L": held(w, DOWN, -X)}
            else:
                load_dumbbells_hang(poser, p, T, sh, k)
        else:  # machine: shoulders under the pads, hands on the handles beside them
            R = T.to_3x3()
            p["hands"] = {s: hand(sh[s] + R @ Vector((sgn * 0.12, -0.06, 0.12)), Z, -sgn * X, grip=1.2) for s, sgn in SIDES}
            p["elbow_hint"] = {s: DOWN + X * (0.5 * sgn) for s, sgn in SIDES}
            p["props"] = {"Pads": Matrix.Translation(at(T, poser, "neck_01") + R @ Vector((0, 0.0, -0.01)))}
        if smith:
            bar = p["props"]["Barbell"].translation
            p["props"]["Barbell"] = Matrix.Translation(Vector((0, SMITH_CALF_Y, bar.z)))
        return p
    return move


SMITH_CALF_Y = 0.055


def calf_kit(load="dumbbells", one=False, step=0.0, smith=False):
    def build():
        out = {}
        if step:
            out["Block"] = kit.box((0.6, 0.18, step), (0, -0.10, step / 2), kit.frame(), 0.01)
        if load == "barbell":
            out["Barbell"] = kit.barbell()
        if load == "dumbbells":
            out.update({"Dumbbell.L": kit.dumbbell("Dumbbell.L")} if one else DUMBBELLS())
        if load == "machine":
            parts = [kit.box((0.62, 0.16, 0.10), (0, 0, 0), kit.pad(), 0.02)]
            out["Pads"] = kit.machine("Pads", parts)
            out["Frame"] = kit.machine("Frame", kit.stack_parts(0, 0.55, 2.0) + [kit.box((0.08, 0.08, 2.0), (sgn * 0.42, 0.30, 1.0), kit.frame())
                                                                                   for sgn in (-1, 1)])
        if smith:
            out["Smith"] = kit.smith(SMITH_CALF_Y)
        return out
    return build


UPRIGHT_CABLE = (0, -0.85, 0.12)  # a floor-level pulley in front (pulley_at puts it at y = -0.75)


def upright_row_v(tool="dumbbells"):
    """Upright row with dumbbells or a cable bar from a low pulley in front: the hands rise close to the body to the
    chest, elbows leading high (front view)."""
    def move(poser, k, t):
        T = torso(poser, lean=1)
        e = ease(k)
        hands, grips = {}, {}
        for s, sgn in SIDES:
            x = 0.16 if tool == "dumbbells" else 0.12
            g = path([(sgn * x, -0.125, 0.84), (sgn * x, -0.15, 1.06), (sgn * (x + 0.02), -0.16, 1.27)], e)
            hands[s] = hand(wrist_for(g, DOWN, BACK), DOWN, BACK)
            grips[s] = Vector(g)
        p = base(T, stance(poser, 0.15, 8), hands, elbows={s: X * sgn + Z * 0.35 + BACK * 0.2 for s, sgn in SIDES}, grip=1.3)
        if tool == "dumbbells":
            p["props"] = {f"Dumbbell.{s.upper()}": held(hands[s]["wrist"], DOWN, BACK) for s, _ in SIDES}
        else:
            c = (grips["l"] + grips["r"]) / 2
            p["props"] = {"Handle": Matrix.Translation(c)}
            p["cables"] = [(pulley_at(*UPRIGHT_CABLE), c)]
        return p
    return move


# ---- flyes, crunches, seated presses, raises on bars, thrusters, leg presses, reverse flyes

def fly_v(tool="pec", seated=True):
    """Chest fly variations (front view), arms nearly straight: open wide, then together in front. tool: pec (a pec
    deck's handles on levers pivoting above the shoulders), band (anchored behind), low (cables from low pulleys, up
    and together), cable (seated between pulleys at shoulder height), straps (suspension, leaning forward)."""
    def move(poser, k, t):
        a0 = poser.head0["foot_l"]
        if seated:
            T = torso(poser, lean=-4, move=(0, 0.05, 0.47 + 0.11 - poser.head0["pelvis"].z))
            hip_y = (T @ poser.head0["thigh_l"]).y
            feet = {s: planted(poser, s, (sgn * 0.20, hip_y - 0.50, a0.z), 10) for s, sgn in SIDES}
        elif tool == "straps":
            beta = rad(32)
            feet = {s: planted(poser, s, (sgn * 0.14, 0.30, a0.z), 6) for s, sgn in SIDES}
            reach = poser.head0["pelvis"].z - a0.z
            T = torso_to(poser, "pelvis", Vector((0, 0.28 - math.sin(beta) * reach, a0.z + math.cos(beta) * reach)), rotx(32))
        else:
            T = torso(poser, lean=4)
            feet = stance(poser, 0.17, 8)
        p = base(T, feet, knees={"l": FWD + X * 0.1, "r": FWD - X * 0.1}, grip=1.3, elbow_hint={"l": BACK, "r": BACK})
        M = poser.trunk(p)
        R = T.to_3x3()
        up, bk, fwd = _frame(R)
        hands, props, cables = {}, {}, []
        for s, sgn in SIDES:
            sh = poser.shoulder(M, s)
            if tool == "low":
                open_, close = sh + Vector((sgn * 0.42, -0.10, -0.40)), sh + Vector((-sgn * 0.13, -0.42, -0.08))
            elif tool == "straps":
                open_, close = sh + X * (sgn * 0.50) + fwd * 0.12 - up * 0.05, sh + X * (-sgn * 0.13) + fwd * 0.50 - up * 0.08
            else:
                open_, close = sh + Vector((sgn * 0.50, -0.06, -0.05)), sh + Vector((-sgn * 0.13, -0.50, -0.06))
            target = path([open_, lerp(open_, close, 0.5) + Vector((sgn * 0.12, -0.12, 0)), close], ease(k))
            # exactly straight: the arms point at the camera on the way in, where any bend reads as a large false angle
            hands[s], g = front_arm(poser, M, s, target, lambda d: (FWD - d * d.dot(FWD)) + DOWN * 0.4 if tool != "low" else (Z - d * d.dot(Z)),
                                    straight=True)
            props[f"Handle.{s.upper()}"] = held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"])
            if tool == "pec":
                cables.append((Vector((sgn * 0.20, sh.y + 0.08, sh.z + 0.50)), g + Vector((0, 0, 0.05)), 0.022, "frame"))
            elif tool == "band":
                cables.append((Vector((sgn * 0.45, 0.85, sh.z)), g, 0.011))
            elif tool == "low":
                cables.append((pulley_at(*FLY_LOW[0 if s == "l" else 1]), g))
            elif tool == "cable":
                cables.append((pulley_at(*FLY_MID[0 if s == "l" else 1]), g))
            else:
                cables.append((TRX_BEHIND + X * (0.04 * sgn), g, 0.013, "strap"))
        p.update(hands=hands, props=props if tool not in ("band", "straps") else {}, cables=cables)
        return p
    return move


FLY_LOW = ((1.05, 0.15, 0.20), (-1.05, 0.15, 0.20))
FLY_MID = ((1.05, 0.10, 1.10), (-1.05, 0.10, 1.10))


def fly_kit(tool="pec", seated=True):
    def build():
        out = {}
        if seated:
            parts = kit.seat_parts(0.05, 0.47) + (kit.back_parts(0.14, 0.50, rad(4), 0.70) if tool == "pec" else [])
            if tool == "pec":
                parts += kit.stack_parts(0, 0.75, 1.9)
            out["Seat"] = kit.machine("Seat", parts)
        if tool in ("pec", "low", "cable"):
            out.update({f"Handle.{s}": kit.handle("d", f"Handle.{s}") for s in "LR"})
        if tool == "low":
            out.update(towers(*FLY_LOW)())
        if tool == "cable":
            out.update(towers(*FLY_MID)())
        return out
    return build


def lying_fly(bench="incline"):
    """Dumbbell fly on an incline or decline bench (seen from the feet): dumbbells together over the chest open in a wide
    arc, elbows softly bent, until the arms are level with the body, then come back together."""
    angle = PRESS_BENCH[bench][0]
    tilt = rotx(angle).to_matrix()

    def move(poser, k, t):
        T = torso_to(poser, "pelvis", PRESS_BENCH[bench][1], rotx(-90 + angle))
        feet, knees = press_feet(poser, T, bench)
        hands, props = {}, {}
        a = rad(lerp(8, 84, ease(k)))
        for s, sgn in SIDES:
            sh = at(T, poser, f"upperarm_{s}")
            u = tilt @ Vector((sgn * math.sin(a), 0, math.cos(a)))
            af = a - rad(28)
            f = tilt @ Vector((sgn * math.sin(af), 0, math.cos(af)))
            elbow = sh + u * poser.len[f"upperarm_{s}"]
            wrist = elbow + f * poser.len[f"lowerarm_{s}"]
            palm = tilt @ Vector((-sgn * math.cos(af), 0, math.sin(af)))
            hands[s] = hand(wrist, f, palm, elbow=elbow)
            props[f"Dumbbell.{s.upper()}"] = held(wrist, f, palm)
        return base(T, feet, hands, knees=knees, neck=rad(8), grip=1.35, props=props)
    return move


def crunch_v(weighted=False, decline=False, toe_touch=False):
    """Crunch variations: a plate held on the chest, on a decline bench (feet hooked under the roller), or a toe touch
    (legs straight up, hands reaching for the toes as the shoulders curl up)."""
    def move(poser, k, t):
        if decline:
            T = torso_to(poser, "pelvis", PRESS_BENCH["decline"][1], rotx(-105))
            feet, knees = press_feet(poser, T, "decline")
            flex = rad(lerp(0, 52, k))
        else:
            T = supine(poser)
            if toe_touch:
                feet = {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + Vector((0, -0.08, 0.88)), 0.6) for s, sgn in SIDES}
                knees = {"l": FWD, "r": FWD}
            else:
                feet, knees = bent_knees(poser, T), {"l": Z + X * 0.1, "r": Z - X * 0.1}
            flex = rad(lerp(0, 40, k))
        p = base(T, feet, knees=knees, flex=flex, flex_w=(0.05, 0.4, 0.55), neck=rad(lerp(5, 18, k)), grip=0.5)
        M = poser.trunk(p)
        if toe_touch:
            toes = (feet["l"]["ankle"] + feet["r"]["ankle"]) / 2
            p["hands"] = {}
            for s, sgn in SIDES:
                sh = poser.shoulder(M, s)
                d = (toes + X * (sgn * 0.08) - sh).normalized()
                p["hands"][s] = hand(sh + d * 0.52, d, -sgn * X, grip=0.3)
            return p
        p["hands"] = {s: on_chest(poser, M, s) for s, _ in SIDES}
        if weighted:
            c = (p["hands"]["l"]["wrist"] + p["hands"]["r"]["wrist"]) / 2
            Rc = (M["spine_03"] @ poser.rest["spine_03"].inverted()).to_3x3()
            p["props"] = {"Plate": Matrix.Translation(c + Rc @ (FWD * 0.03)) @ Rc.to_4x4()}
        return p
    return move


def seated_press_v(tool="iso", incline=0):
    """Seated press variations, from straight arms (Forma counts from there): iso (plate-loaded levers, handles at
    chest height), incline (back reclined, pressing up and forward), band (standing, a band anchored behind)."""
    def move(poser, k, t):
        e = ease(k)
        if tool == "band":
            T = torso(poser, lean=6)
            feet = {"l": planted(poser, "l", (0.14, -0.25, poser.head0["foot_l"].z), 8), "r": planted(poser, "r", (-0.14, 0.22, poser.head0["foot_l"].z), 8)}
        else:
            T = seated(poser, 0.12, 0.48, lean=-12 - incline)
            feet = seated_feet(poser, T, 0.50)
        M = poser.trunk({"torso": T})
        hands, props, cables = {}, {}, []
        lift = math.sin(rad(incline)) if incline else 0.0  # the hands angle up with the press line
        for s, sgn in SIDES:
            sh = poser.shoulder(M, s)
            d = Vector((0, -math.cos(rad(incline * 1.5)), math.sin(rad(incline * 1.5))))
            out = sh + (d * 0.52 + Vector((-sgn * 0.02, 0, -0.10))).normalized() * 0.525  # wrist at arm's length: straight
            near = sh + Vector((sgn * 0.05, -0.12, -0.12))
            w = lerp(out, near, e)
            fingers = (FWD + Z * 0.15 + Z * lift).normalized()
            hands[s] = hand(w, fingers, -sgn * X, grip=1.25)
            g = grip_at(w, fingers, -sgn * X)
            if tool == "band":
                cables.append((Vector((sgn * 0.30, 0.85, sh.z - 0.05)), g, 0.011))
            else:
                props[f"Handle.{s.upper()}"] = held(w, fingers, -sgn * X)
                cables.append(lever((sgn * 0.36, sh.y + 0.22, 1.85 if not incline else 0.35), g + Vector((sgn * 0.05, 0, 0.0))))
        return base(T, feet, hands, elbows={s: BACK + DOWN * 0.6 + X * (0.5 * sgn) for s, sgn in SIDES}, props=props, cables=cables)
    return move


def seated_press_kit(tool="iso", incline=0):
    def build():
        if tool == "band":
            return {}
        out = chest_press_kit()
        return out
    return build


def bars_raise(straight=False):
    """Knee (or straight-leg) raise supported on straight arms on parallel bars: the thighs rise to level or above."""
    def move(poser, k, t):
        e = ease(k)

        def legs(T):
            R = T.to_3x3()
            out = {}
            hip_deg = lerp(2, 98 if straight else 105, e)
            knee_deg = 0 if straight else lerp(6, 100, e)
            for s, sgn in SIDES:
                h = T @ poser.head0[f"thigh_{s}"]
                a = rad(hip_deg)
                knee = h + R @ Vector((0, -math.sin(a), -math.cos(a))) * poser.len[f"thigh_{s}"]
                b = rad(hip_deg - knee_deg)
                out[s] = hanging_foot(knee + R @ Vector((0, -math.sin(b), -math.cos(b))) * poser.len[f"calf_{s}"], 0.45)
            return out
        p = on_dip_bars(poser, straight_drop(poser, 0.27, 177), lerp(0, -8, e), legs)
        p["knee_hint"] = {s: FWD * 0.2 + Z for s, _ in SIDES} if not straight else {"l": FWD, "r": FWD}
        return p
    return move


def lying_raise(straight=False):
    """Lying knee or leg raise: flat on the back, hands under the hips; the legs rise from just off the floor to vertical
    (straight) or the knees come to the chest."""
    def move(poser, k, t):
        e = ease(k)
        T = supine(poser)
        R = T.to_3x3()
        hip_deg = lerp(8, 92 if straight else 112, e)
        knee_deg = 0 if straight else lerp(8, 105, e)
        feet = {}
        for s, sgn in SIDES:
            h = T @ poser.head0[f"thigh_{s}"]
            a = rad(hip_deg)
            thigh = Vector((0, -math.cos(a), math.sin(a)))
            knee = h + thigh * poser.len[f"thigh_{s}"]
            b = rad(hip_deg + knee_deg)
            shin = Vector((0, -math.cos(b), math.sin(b)))
            feet[s] = hanging_foot(knee + shin * poser.len[f"calf_{s}"], 0.5)
        p = base(T, feet, knees={"l": Z, "r": Z} if not straight else {"l": Z + FWD, "r": Z + FWD}, grip=0.3)
        hip = T @ poser.head0["pelvis"]
        p["hands"] = {s: floor_hand(Vector((sgn * 0.17, hip.y + 0.02, 0.035)), -Y) for s, sgn in SIDES}
        p["elbow_hint"] = {s: X * sgn + Z * 0.2 for s, sgn in SIDES}
        return p
    return move


def kb_thruster(poser, k, t):
    """Kettlebell thruster: two bells racked at the shoulders, front squat to parallel, then drive up and press both
    overhead in one move; lower to the rack and repeat."""
    down, up = segment(t, 0.10, 0.38), segment(t, 0.44, 0.66)
    press, lower = segment(t, 0.52, 0.76), segment(t, 0.84, 0.96)
    depth = down - up
    T = torso(poser, lean=lerp(3, 26, depth), move=(0, lerp(0, 0.14, depth), lerp(0, -0.52, depth)))
    p = base(T, stance(poser, 0.20, 14), knees={"l": FWD + X * 0.3, "r": FWD - X * 0.3}, grip=1.3,
             neck=-rad(lerp(3, 26, depth)) * 0.4)
    lift = press - lower
    hands, props = {}, {}
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        g = _press_up(sh, s, sgn, lift, rack=(-0.04, -0.13, 0.0))
        palm = lerp(-sgn * X + FWD * 0.3, FWD, segment(lift, 0.1, 0.8)).normalized()
        hands[s] = hand(wrist_for(g, Z, palm), Z, palm)
        props[f"Kettlebell.{s.upper()}"] = racked_bell(g, Z, palm)
    p["hands"], p["props"] = hands, props
    p["elbow_hint"] = {s: FWD * 0.6 + DOWN + X * (0.3 * sgn) for s, sgn in SIDES}
    return p


def landmine_thruster(poser, k, t):
    """Landmine squat and press: the end of a landmine bar held at the chest in both hands, squat to parallel, then
    stand and press it up and forward until the arms are straight."""
    down, up = segment(t, 0.10, 0.38), segment(t, 0.44, 0.66)
    press, lower = segment(t, 0.52, 0.76), segment(t, 0.84, 0.96)
    depth = down - up
    T = torso(poser, lean=lerp(10, 30, depth), move=(0, lerp(0, 0.14, depth), lerp(0, -0.52, depth)))
    p = base(T, stance(poser, 0.20, 14), knees={"l": FWD + X * 0.3, "r": FWD - X * 0.3}, grip=1.2, neck=-rad(6))
    sh = {s: at(T, poser, f"upperarm_{s}") for s, _ in SIDES}
    chest = at(T, poser, "neck_01") + T.to_3x3() @ Vector((0, -0.22, -0.18))
    shm = (sh["l"] + sh["r"]) / 2
    top_dir = (Vector((0, -0.55, 0.83))).normalized()
    top = shm + top_dir * 0.60
    g = lerp(chest, top, press - lower)
    g = LANDMINE_THRUSTER_PIVOT + (g - LANDMINE_THRUSTER_PIVOT).normalized() * landmine_thruster_reach()  # the bar end's arc
    fingers = (Z * 0.7 + FWD * 0.3).normalized()
    p["hands"] = {s: hand(wrist_for(g + X * (0.05 * sgn), fingers, -sgn * X), fingers, -sgn * X) for s, sgn in SIDES}
    p["elbow_hint"] = {s: DOWN + X * (0.3 * sgn) for s, sgn in SIDES}
    d = (g - LANDMINE_THRUSTER_PIVOT).normalized()
    p["props"] = {"Landmine": Matrix.Translation(LANDMINE_THRUSTER_PIVOT) @ X.rotation_difference(d).to_matrix().to_4x4()}
    return p


LANDMINE_THRUSTER_PIVOT = Vector((0, -2.0, 0.08))


def landmine_thruster_reach():
    """Pivot to the hands, standing with the bar end at the chest."""
    chest = torso_pt(PEL_REST + Vector((0, -0.012 - 0.22, 1.529 - 0.961 - 0.18)), 10, (0, 0, 0))
    return (chest - LANDMINE_THRUSTER_PIVOT).length


def single_leg_press(poser, k, t):
    """Single-leg press on the 45° sled: one foot in the middle of the plate, the other leg resting bent beside it."""
    p = leg_press(poser, k, t)
    T = p["torso"]
    l = p["feet"]["l"]
    l["ankle"] = l["ankle"] + X * (-0.06)
    hip_r = T @ poser.head0["thigh_r"]
    p["feet"]["r"] = hanging_foot(hip_r + Vector((-0.10, -0.42, -0.30)), 0.4)
    p["knee_hint"]["r"] = Z + FWD
    return p


def horizontal_leg_press(poser, k, t):
    """Horizontal leg press: seated with the back reclined, feet on an upright plate at hip height; the legs bend
    until the knees are well past a right angle, then press the plate away."""
    e = ease(k)
    T = seated(poser, 0.25, 0.45, lean=-22)
    feet = {}
    for s, sgn in SIDES:
        hip = T @ poser.head0[f"thigh_{s}"]
        ankle = Vector((sgn * 0.14, hip.y - lerp(0.875, 0.45, e), hip.z + 0.06))
        feet[s] = {"ankle": ankle, "rot": Quaternion(Z, sgn * rad(10)) @ rotx(-90)}
    balls = [feet[s]["ankle"] + feet[s]["rot"].to_matrix() @ (poser.head0[f"ball_{s}"] - poser.head0[f"foot_{s}"]) for s in ("l", "r")]
    plate = (balls[0] + balls[1]) / 2 + Vector((0, -0.04, 0.05))
    hands = {s: hand((T @ poser.head0[f"thigh_{s}"]) + Vector((sgn * 0.2, 0.08, 0.0)), FWD, -sgn * X, grip=1.2) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": Z, "r": Z}, elbows={s: X * sgn + DOWN for s, sgn in SIDES}, neck=rad(5),
                props={"Sled": Matrix.Translation(plate)})


def horizontal_leg_press_kit():
    parts = kit.seat_parts(0.25, 0.45) + kit.back_parts(0.42, 0.48, rad(22), 0.75)
    parts += [kit.box((0.9, 1.6, 0.06), (0, -0.55, 0.03), kit.frame()), kit.box((0.08, 0.08, 0.9), (0, -1.45, 0.45), kit.frame())]
    return {"Machine": kit.machine("Machine", parts), "Sled": kit.sled()}


def reverse_fly_v(tool="cable"):
    """Rear-delt reverse fly (front view): cable (standing between two pulleys at shoulder height, each hand holding the
    other side's cable, crossing in front) or machine (seated facing the pad, handles in front): straight arms sweep out
    and back to level with the body."""
    def move(poser, k, t):
        a0 = poser.head0["foot_l"]
        if tool == "machine":
            T = torso(poser, lean=4, move=(0, 0.10, 0.47 + 0.11 - poser.head0["pelvis"].z))
            hip_y = (T @ poser.head0["thigh_l"]).y
            feet = {s: planted(poser, s, (sgn * 0.20, hip_y - 0.48, a0.z), 10) for s, sgn in SIDES}
        else:
            T = torso(poser, lean=4)
            feet = stance(poser, 0.17, 8)
        p = base(T, feet, knees={"l": FWD, "r": FWD}, grip=1.3, elbow_hint={"l": BACK, "r": BACK})
        M = poser.trunk(p)
        hands, props, cables = {}, {}, []
        for s, sgn in SIDES:
            sh = poser.shoulder(M, s)
            close, open_ = sh + Vector((-sgn * 0.13, -0.50, -0.04)), sh + Vector((sgn * 0.52, 0.02, -0.04))
            target = path([close, lerp(close, open_, 0.5) + Vector((sgn * 0.10, -0.12, 0)), open_], ease(k))
            hands[s], g = front_arm(poser, M, s, target, lambda d, sgn=sgn: -sgn * X if tool == "machine" else (DOWN - d * d.dot(DOWN)), straight=True)
            props[f"Handle.{s.upper()}"] = held(hands[s]["wrist"], hands[s]["fingers"], hands[s]["palm"])
            if tool == "cable":
                cables.append((pulley_at(*FLY_MID[1 if s == "l" else 0]), g))
            else:
                cables.append((Vector((sgn * 0.12, sh.y - 0.62, sh.z + 0.40)), g + Vector((0, 0, 0.05)), 0.022, "frame"))
        p.update(hands=hands, props=props, cables=cables)
        return p
    return move


def reverse_fly_kit(tool="cable"):
    def build():
        out = {f"Handle.{s}": kit.handle("d", f"Handle.{s}") for s in "LR"}
        if tool == "cable":
            out.update(towers(*FLY_MID)())
        else:
            parts = kit.seat_parts(0.10, 0.47) + [kit.box((0.32, 0.07, 0.45), (0, -0.16, 0.95), kit.pad(), 0.02),
                                                    kit.box((0.08, 0.08, 1.95), (0, -0.62, 0.975), kit.frame())]
            out["Machine"] = kit.machine("Machine", parts)
        return out
    return build


# ---- single variations: small changes to an existing movement

def tweak(move, fn):
    """A movement with its pose changed by fn(poser, p, k, t) after it is built."""
    def mv(poser, k, t):
        p = move(poser, k, t)
        fn(poser, p, k, t)
        return p
    return mv


def chest_plate(poser, p):
    """A plate held flat against the chest by both hands (already on the chest)."""
    M = poser.trunk(p)
    c = (p["hands"]["l"]["wrist"] + p["hands"]["r"]["wrist"]) / 2
    Rc = (M["spine_03"] @ poser.rest["spine_03"].inverted()).to_3x3()
    p.setdefault("props", {})["Plate"] = Matrix.Translation(c + Rc @ (FWD * 0.03)) @ Rc.to_4x4()


def lifted(move, dz):
    """A movement raised dz m (onto a machine's pad), hands and all."""
    def mv(poser, k, t):
        p = move(poser, k, t)
        L = Matrix.Translation((0, 0, dz))
        p["torso"] = L @ p["torso"]
        for f in p["feet"].values():
            f["ankle"] = f["ankle"] + Z * dz
        for h in p.get("hands", {}).values():
            h["wrist"] = h["wrist"] + Z * dz
            if "elbow" in h:
                h["elbow"] = h["elbow"] + Z * dz
        return p
    return mv


def _assist_straps(poser, p, k, t):
    M = poser.trunk(p)
    p["hands"], p["cables"] = {}, []
    for s, sgn in SIDES:
        sh = poser.shoulder(M, s)
        d = (SUSPENSION + X * (0.08 * sgn) - sh).normalized()
        w = sh + d * 0.46
        p["hands"][s] = hand(w, d, -sgn * X, grip=1.2)
        p["cables"].append((SUSPENSION + X * (0.03 * sgn), grip_at(w, d, -sgn * X), 0.013, "strap"))
    p["elbow_hint"] = {s: DOWN + X * (0.4 * sgn) for s, sgn in SIDES}


def _weighted_chest(poser, p, k, t):
    chest_plate(poser, p)


def _bodyweight_side_bend(poser, p, k, t):
    p["props"] = {}
    p["hands"]["r"]["grip"] = 0.25  # open hand sliding down the thigh


def _step_up_bodyweight(poser, p, k, t):
    p["props"] = {}
    with_hands(poser, p, lambda M, s, sgn: relaxed(poser, M, s))


def _one_leg_extension(poser, p, k, t):
    T = p["torso"]
    hip = T @ poser.head0["thigh_r"]
    knee = hip + Vector((0, -1, -0.03)).normalized() * poser.len["thigh_r"]
    phi = rad(92)
    p["feet"]["r"] = hanging_foot(knee + Vector((0, -math.cos(phi), -math.sin(phi))) * poser.len["calf_r"], 0.05)
    pad = p["props"]["Pad"].translation
    p["props"]["Pad"] = Matrix.Translation(Vector((0.11, pad.y, pad.z))) @ Matrix.Diagonal((0.5, 1, 1, 1))


def _sl_rdl_barbell(poser, p, k, t):
    T = p["torso"]
    hands, grips = {}, {}
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        w = Vector((sgn * 0.25 + 0.04, sh.y - 0.02, 0))
        w.z = reach_z(sh, (w.x, w.y), 0.532)
        hands[s] = hand(w, DOWN, BACK)
        grips[s] = grip_at(w, DOWN, BACK)
    p["hands"] = hands
    p["props"] = {"Barbell": Matrix.Translation(Vector((0.04, grips["l"].y, grips["l"].z)))}


CABLE_KICK = (0.20, -0.85, 0.15)


def _cable_kickback(poser, p, k, t):
    T = p["torso"]
    M = poser.trunk(p)
    h = p["hands"]["l"]
    p["props"] = {"Handle.L": held(h["wrist"], h["fingers"], -X)}
    p["hands"]["l"] = hand(h["wrist"], h["fingers"], -X, elbow=h["elbow"])
    p["cables"] = [(pulley_at(*CABLE_KICK), grip_at(h["wrist"], h["fingers"], -X))]
    knee_r = T @ poser.head0["thigh_r"] + Vector((0, -0.30, -0.30))
    p["hands"]["r"] = hand(knee_r, (FWD + DOWN).normalized(), DOWN, grip=0.4)
    p["elbow_hint"] = {"l": Z + BACK, "r": BACK - X * 0.3}


ABD_CABLE = (-0.85, 0.05, 0.12)


def _abduction_cable(poser, p, k, t):
    ankle = p["feet"]["l"]["ankle"]
    p["cables"] = [(pulley_at(*ABD_CABLE), ankle + Vector((0.0, 0.0, 0.03)))]


def rope_straight_arm(poser, k, t):
    """Rope straight-arm pulldown: hinged slightly, straight arms sweep a rope from overhead down to the thighs."""
    T = torso(poser, lean=26, move=(0, 0.1, -0.03))
    a = rad(lerp(126, 14, ease(k)))
    hands, grips = {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((-sgn * 0.20, -math.sin(a), -math.cos(a))).normalized()
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        f = Vector((-sgn * 0.20, -math.sin(a - rad(14)), -math.cos(a - rad(14)))).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        hands[s] = hand(wrist, f, -sgn * X, elbow=elbow)
        grips.append(grip_at(wrist, f, -sgn * X))
    return base(T, stance(poser, 0.15, 8), hands, knees={"l": FWD + X * 0.1, "r": FWD - X * 0.1}, grip=1.3,
                cables=rope(pulley_at(*STRAIGHT_ARM), grips, 0.16))


def chest_supported_reverse_fly(poser, k, t):
    """Chest-supported reverse fly (front view): chest on an incline pad, dumbbells hanging; straight arms sweep out to
    the sides until level with the shoulders."""
    a0 = poser.head0["foot_l"]
    T = torso_to(poser, "pelvis", PRONE["pelvis"], rotx(PRONE["lean"]))
    feet = {s: planted(poser, s, (sgn * 0.15, 0.74, a0.z), 6) for s, sgn in SIDES}
    p = base(T, feet, knees={"l": FWD, "r": FWD}, neck=-rad(25), grip=1.35)
    hands, props = {}, {}
    a = rad(lerp(8, 82, k))
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        u = Vector((sgn * math.sin(a), -0.15, -math.cos(a))).normalized()
        elbow = sh + u * poser.len[f"upperarm_{s}"]
        af = a - rad(18)
        f = Vector((sgn * math.sin(af), -0.2, -math.cos(af))).normalized()
        wrist = elbow + f * poser.len[f"lowerarm_{s}"]
        palm = Vector((-sgn * math.cos(af), 0, -math.sin(af)))
        hands[s] = hand(wrist, f, palm, elbow=elbow)
        props[f"Dumbbell.{s.upper()}"] = held(wrist, f, palm)
    p["hands"], p["props"] = hands, props
    return p


def machine_crunch(poser, k, t):
    """Seated ab crunch machine: hands on the handles above the shoulders, the trunk curls forward and down, then
    uncurls."""
    a0 = poser.head0["foot_l"]
    L = lerp(0, 22, k)
    T = torso(poser, lean=L, move=(0, 0.05, 0.47 + 0.11 - poser.head0["pelvis"].z))
    hip_y = (T @ poser.head0["thigh_l"]).y
    feet = {s: planted(poser, s, (sgn * 0.17, hip_y - 0.50, a0.z), 8) for s, sgn in SIDES}
    p = base(T, feet, knees={"l": FWD, "r": FWD}, flex=rad(lerp(0, 34, k)), flex_w=(0.25, 0.4, 0.35), neck=rad(lerp(0, 12, k)), grip=1.25)
    M = poser.trunk(p)
    R = (M["spine_03"] @ poser.rest["spine_03"].inverted()).to_3x3()
    hands, cables = {}, []
    for s, sgn in SIDES:
        sh = poser.shoulder(M, s)
        w = sh + R @ Vector((sgn * 0.02, -0.10, 0.16))
        hands[s] = hand(w, R @ (Z + FWD * 0.2), -sgn * X, grip=1.2)
        cables.append((Vector((sgn * 0.20, 0.30, 1.55)), grip_at(w, R @ Z, -sgn * X), 0.02, "frame"))
    p["hands"], p["cables"] = hands, cables
    p["elbow_hint"] = {s: DOWN + FWD * 0.5 + X * (0.3 * sgn) for s, sgn in SIDES}
    return p


def suspension_row(poser, k, t):
    """Suspension low row: body straight from the heels leaning back, straight arms to the straps; row the chest up to
    the hands, elbows back past the body, then lower."""
    a0 = poser.head0["foot_l"]
    beta = rad(lerp(42, 30, k))
    feet = {s: planted(poser, s, (sgn * 0.14, 0.05, a0.z), 6) for s, sgn in SIDES}
    reach = poser.head0["pelvis"].z - a0.z
    pel = Vector((0, 0.03 + math.sin(beta) * reach, a0.z + math.cos(beta) * reach))
    T = torso_to(poser, "pelvis", pel, rotx(-math.degrees(beta)))
    p = base(T, feet, knees={"l": FWD, "r": FWD}, grip=1.25, neck=rad(5))
    hands, cables = {}, []
    for s, sgn in SIDES:
        sh = at(T, poser, f"upperarm_{s}")
        d = (SUSPENSION + X * (0.10 * sgn) - sh).normalized()
        out = sh + d * 0.525
        chest = T @ Vector((sgn * 0.17, poser.head0["pelvis"].y - 0.20, poser.head0["pelvis"].z + 0.38))
        w = lerp(out, chest, ease(k))
        hands[s] = hand(w, d, -sgn * X, grip=1.2)
        cables.append((SUSPENSION + X * (0.03 * sgn), grip_at(w, d, -sgn * X), 0.013, "strap"))
    p["hands"], p["cables"] = hands, cables
    p["elbow_hint"] = {s: BACK + DOWN * 0.5 + X * (0.3 * sgn) for s, sgn in SIDES}
    return p


CABLE_DONKEY = (0, -0.95, 0.12)


def cable_donkey_kick(poser, k, t):
    """Standing cable glute kickback: hinged forward holding the cable column, a cuff on the near ankle; the bent leg
    drives back and up until the hip is fully open, then returns."""
    e = ease(k)
    T = torso(poser, lean=42, move=(0.03, 0.14, -0.07))
    right = planted(poser, "r", stance(poser, 0.12, 6)["r"]["ankle"], 6)
    hip = T @ poser.head0["thigh_l"]
    a = rad(lerp(-30, 36, e))
    knee = hip + Vector((0, math.sin(a), -math.cos(a))) * poser.len["thigh_l"]
    phi = rad(lerp(80, 72, e))
    ankle = knee + Vector((0, math.sin(a + phi), -math.cos(a + phi))) * poser.len["calf_l"]
    pul = pulley_at(*CABLE_DONKEY)
    hands = {s: hand(Vector((sgn * 0.10, pul.y + 0.10, 1.10)), (FWD + DOWN * 0.2).normalized(), -sgn * X, grip=1.2) for s, sgn in SIDES}
    return base(T, {"l": hanging_foot(ankle, 0.05), "r": right}, hands, knees={"l": FWD, "r": FWD},
                elbows={s: BACK + X * (0.3 * sgn) for s, sgn in SIDES}, neck=-rad(20), cables=[(pul, ankle + Vector((0, 0, 0.03)))])


HACK = {"lean": -40, "top": Vector((0, 0.0, 0.92)), "travel": 0.48, "ankle_y": -0.45, "plate": 0.10}


def hack_squat_machine(poser, k, t):
    """Hack squat machine: back against the sled's pad and shoulders under its pads, feet forward on the platform;
    the sled runs down its rails until the thighs pass parallel, then back up to nearly straight legs."""
    r = Vector((0, -math.sin(rad(-HACK["lean"])), -math.cos(rad(-HACK["lean"]))))
    pel = HACK["top"] + r * (HACK["travel"] * ease(k))
    T = torso_to(poser, "pelvis", pel, rotx(HACK["lean"]))
    a = poser.head0["foot_l"]
    feet = {s: planted(poser, s, (sgn * 0.20, HACK["ankle_y"], a.z + HACK["plate"]), 15) for s, sgn in SIDES}
    p = base(T, feet, knees={"l": FWD + X * 0.4, "r": FWD - X * 0.4}, grip=1.2, neck=rad(10))
    M = poser.trunk(p)
    R = T.to_3x3()
    p["hands"] = {s: hand(poser.shoulder(M, s) + R @ Vector((sgn * 0.17, -0.06, 0.10)), R @ Z, -sgn * (R @ X), grip=1.2) for s, sgn in SIDES}
    p["elbow_hint"] = {s: R @ (DOWN + X * (0.6 * sgn)) for s, sgn in SIDES}
    p["props"] = {"Sled": T.copy()}  # the sled is built around the resting body, so the torso's transform places it
    return p


def hack_kit():
    r = Vector((0, -math.sin(rad(40)), -math.cos(rad(40))))
    back = rotx(HACK["lean"]) @ Y
    parts = [kit.box((0.42, 0.07, 0.80), (0, 0.13, 1.20), kit.pad(), 0.02)]
    parts += [kit.box((0.13, 0.22, 0.08), (s * 0.15, 0.02, 1.53), kit.pad(), 0.02) for s in (-1, 1)]
    sled = kit.join("Sled", parts)
    frame_parts = [kit.box((0.75, 0.55, HACK["plate"]), (0, HACK["ankle_y"] + 0.05, HACK["plate"] / 2), kit.frame(), 0.01)]
    mid = HACK["top"] + r * 0.24 + back * 0.30
    for s in (-1, 1):
        a = mid + X * (s * 0.28) - r * 0.75
        b = mid + X * (s * 0.28) + r * 0.95
        frame_parts.append(kit.rod(tuple(a), tuple(b), 0.03, kit.steel()))
        frame_parts.append(kit.box((0.07, 0.07, a.z), (a.x, a.y, a.z / 2), kit.frame()))
    return {"Sled": sled, "Frame": kit.join("Frame", frame_parts)}


def ghr_kit():
    H = 0.55
    parts = [kit.box((0.42, 0.40, 0.08), (0, 0.06, H + 0.01), kit.pad(), 0.02), kit.box((0.42, 0.06, 0.30), (0, 0.54, H + 0.12), kit.pad(), 0.02),
             kit.box((0.08, 0.6, H - 0.04), (0, 0.28, (H - 0.04) / 2), kit.frame()), kit.box((0.6, 0.9, 0.05), (0, 0.28, 0.025), kit.frame())]
    return {"GHD": kit.join("GHD", parts)}


def calf_extension(poser, k, t):
    """Calf extension machine: seated, legs straight with the balls of the feet on a plate; the ankles point to push it
    away, then flex back."""
    e = ease(k)
    T = seated(poser, 0.25, 0.45, lean=-22)
    feet, balls = {}, []
    for s, sgn in SIDES:
        hip = T @ poser.head0[f"thigh_{s}"]
        ankle = Vector((sgn * 0.14, hip.y - 0.875, hip.z + 0.06))
        # the loop starts pointed: on this upright plate the toes are lowest there, where Forma starts counting
        q = Quaternion(Z, sgn * rad(10)) @ rotx(-90 + lerp(28, -8, e))
        feet[s] = {"ankle": ankle, "rot": q}
        balls.append(ankle + q.to_matrix() @ (poser.head0[f"ball_{s}"] - poser.head0[f"foot_{s}"]))
    plate = (balls[0] + balls[1]) / 2 + Vector((0, -0.04, 0.05))
    hands = {s: hand((T @ poser.head0[f"thigh_{s}"]) + Vector((sgn * 0.2, 0.08, 0.0)), FWD, -sgn * X, grip=1.2) for s, sgn in SIDES}
    return base(T, feet, hands, knees={"l": Z, "r": Z}, elbows={s: X * sgn + DOWN for s, sgn in SIDES}, neck=rad(5),
                props={"Sled": Matrix.Translation(plate)})


# ---- Bryan's answers (Dec 24): hack squat behind the legs, pendulum squat, lying decline machine, walking lunges

def load_behind(poser, p, T, sh, k):
    """Barbell held behind the legs (a barbell hack squat): straight arms, overhand, the bar against the backs of the
    thighs and calves."""
    hands, grips = {}, {}
    for s, sgn in SIDES:
        w = Vector((sgn * 0.25, max(sh[s].y + 0.10, 0.14), 0))
        w.z = reach_z(sh[s], (w.x, w.y), 0.530)
        hands[s] = hand(w, DOWN, FWD)
        grips[s] = grip_at(w, DOWN, FWD)
    p["hands"] = hands
    p["elbow_hint"] = {s: FWD + X * (0.3 * sgn) for s, sgn in SIDES}
    p["props"] = {"Barbell": Matrix.Translation(Vector((0, grips["l"].y, grips["l"].z)))}


PENDULUM = {"pivot": Vector((0, -1.10, 1.55)), "s0": 1.30, "swing": -34, "lean": (-15, -49), "ankle_y": -0.70, "plate": 0.10}


def pendulum_squat(poser, k, t):
    """Pendulum squat machine: shoulders under the pads of a long lever that pivots in front, above head height; the
    pads swing down and a little forward on the lever's arc while the knees travel well forward over the feet."""
    e = ease(k)
    piv = PENDULUM["pivot"]
    s0 = Vector((poser.head0["upperarm_l"].x, 0.05, PENDULUM["s0"]))
    q = rotx(PENDULUM["swing"] * e)
    sh = piv + q @ (s0 - piv)
    T = torso_to(poser, "upperarm_l", sh, rotx(lerp(*PENDULUM["lean"], e)))
    a = poser.head0["foot_l"]
    feet = {s: planted(poser, s, (sgn * 0.20, PENDULUM["ankle_y"], a.z + PENDULUM["plate"]), 15) for s, sgn in SIDES}
    p = base(T, feet, knees={"l": FWD + X * 0.4, "r": FWD - X * 0.4}, grip=1.2, neck=rad(8))
    M = poser.trunk(p)
    R = T.to_3x3()
    p["hands"] = {s: hand(poser.shoulder(M, s) + R @ Vector((sgn * 0.17, -0.06, 0.10)), R @ Z, -sgn * (R @ X), grip=1.2) for s, sgn in SIDES}
    p["elbow_hint"] = {s: R @ (DOWN + X * (0.6 * sgn)) for s, sgn in SIDES}
    top = piv + q @ (s0 + Vector((-s0.x, 0, 0.17)) - piv)  # where the lever meets the shoulder pads
    horn = piv + (top - piv) * 1.75
    p["props"] = {"Sled": T.copy(), "Plate": Matrix.Translation(horn + X * 0.12) @ Matrix.Rotation(math.pi / 2, 4, "Z")}
    p["cables"] = [(piv, horn, 0.035, "frame"), (horn, horn + X * 0.22, 0.02, "frame")]
    return p


def pendulum_kit():
    piv = PENDULUM["pivot"]
    sled = kit.join("Sled", [kit.box((0.42, 0.07, 0.70), (0, 0.13, 1.18), kit.pad(), 0.02)] +
                    [kit.box((0.13, 0.22, 0.08), (s * 0.15, 0.02, 1.53), kit.pad(), 0.02) for s in (-1, 1)])
    plate_y = PENDULUM["ankle_y"]
    frame = [kit.box((0.80, 0.60, 0.06), (0, plate_y - 0.05, PENDULUM["plate"] - 0.03), kit.frame(), 0.01, tilt=("X", rad(-12))),
             kit.box((0.08, 0.08, piv.z), (0.30, piv.y, piv.z / 2), kit.frame()), kit.cyl(0.05, 0.12, kit.steel(), at=(0.24, piv.y, piv.z)),
             kit.box((0.10, 1.6, 0.05), (0.30, -0.2, 0.025), kit.frame())]
    return {"Sled": sled, "Plate": kit.plate(0.45), "Frame": kit.join("Frame", frame)}


def decline_machine_press():
    """Lying decline press machine: on a decline bench, handles on lever arms that pivot behind the head; pressed from
    the lower chest to straight arms."""
    angle = PRESS_BENCH["decline"][0]
    tilt = rotx(angle)

    def move(poser, k, t):
        T = torso_to(poser, "pelvis", PRESS_BENCH["decline"][1], rotx(-90 + angle))
        sh = {s: at(T, poser, f"upperarm_{s}") for s, _ in SIDES}
        touch = T @ (poser.head0["pelvis"] + Vector((0, -0.145, PRESS_BENCH["decline"][2])))
        feet, knees = press_feet(poser, T, "decline")
        p = base(T, feet, knees=knees, neck=rad(8), grip=1.3)
        hands, props, cables = {}, {}, []
        for s, sgn in SIDES:
            fingers, palm = tilt @ (Z + Y * 0.35), -sgn * X
            y_top = sh[s].y - 0.01
            top = Vector((sgn * 0.26, y_top, _lockout_z(sh[s], sgn * 0.26, y_top, fingers, palm)))
            bot = Vector((sgn * 0.33, touch.y, touch.z - 0.02))
            g = lerp(top, bot, k)
            hands[s] = hand(wrist_for(g, fingers, palm), fingers, palm)
            props[f"Handle.{s.upper()}"] = held(hands[s]["wrist"], fingers, palm)
            cables.append((Vector((sgn * 0.42, touch.y + 0.80, 0.40)), g + X * (sgn * 0.07), 0.024, "frame"))
        p["hands"], p["props"], p["cables"] = hands, props, cables
        p["elbow_hint"] = {s: tilt @ (X * sgn - Y * 0.45 - Z * 0.5) for s, sgn in SIDES}
        return p
    return move


def decline_machine_kit():
    out = press_kit("decline", None)()
    y = _touch("decline").y + 0.80
    out["Posts"] = kit.join("Posts", [kit.box((0.08, 0.08, 0.40), (sgn * 0.42, y, 0.20), kit.frame()) for sgn in (-1, 1)])
    out.update({f"Handle.{s}": kit.handle("d", f"Handle.{s}") for s in "LR"})
    return out


def load_sandbag(poser, p, T, sh, k):
    """A sandbag hugged against the chest."""
    R = T.to_3x3()
    up, bk, fwd = _frame(R)
    c = _chest(poser, T, 0.27, 0.26)
    p["hands"] = {s: hand(c + R @ Vector((sgn * 0.17, 0.02, -0.06)), (fwd - R @ X * (0.6 * sgn)).normalized(), -(R @ X) * sgn, grip=1.0)
                  for s, sgn in SIDES}
    p["elbow_hint"] = {s: -up + X * (0.6 * sgn) for s, sgn in SIDES}
    p["props"] = {"Sandbag": Matrix.Translation(c) @ R.to_4x4()}


def walking_lunge(load=load_hips):
    """Walking lunge, in place as on a treadmill: two strides per loop (left foot forward, then right). Each stride lowers
    into a lunge, rises, and the back foot swings through to become the front foot; the planted feet slide back the
    length of a stride while it happens."""
    A = 0.5  # share of the stride spent in the lunge itself

    def move(poser, k, t):
        a = poser.head0["foot_l"]
        stride = 0 if t < 0.5 else 1
        u = (t * 2) % 1.0
        front, back = ("l", "r") if stride == 0 else ("r", "l")
        fx = 0.12 if front == "l" else -0.12
        flat = planted(poser, front, (fx, -0.42, a.z), 5)
        dball = flat["rot"].to_matrix() @ (poser.head0[f"ball_{front}"] - poser.head0[f"foot_{front}"])
        S = 0.50 - (-0.42 + dball.y)  # ball to ball: the front foot slides back to exactly where the back foot started
        slide = S * u
        feet = {}
        if u < A:
            d = bump(u, 0.0, A)
            feet[front] = planted(poser, front, (fx, -0.42 + slide, a.z), 5)
            feet[back] = on_toes(poser, back, (-fx, 0.50 + slide, 0.012), lerp(32, 52, d))
            ty, tz = 0.02 + slide, lerp(-0.13, -0.42, d)
        else:
            b = (u - A) / (1 - A)
            e = ease(b)
            ball = Vector((fx, -0.42 + slide + dball.y, 0.012))  # the front foot rolls onto its toes as it slides back
            feet[front] = on_toes(poser, front, ball, 32 * e, 5)
            start = on_toes(poser, back, (-fx, 0.50 + S * A, 0.012), 32)["ankle"]
            stop = Vector((-fx, -0.42, a.z))
            ankle = path([start, (start + stop) / 2 + Vector((0, 0, 0.16)), stop], e)
            feet[back] = hanging_foot(ankle, lerp(0.9, 0.05, e)) if b < 0.92 else planted(poser, back, stop, 5)
            ty, tz = lerp(0.02 + S * A, 0.02, e), -0.13 + 0.09 * bump(b, 0.0, 1.0)
        T = torso(poser, lean=5, move=(0, ty, tz))
        p = base(T, feet, knees={"l": FWD, "r": FWD}, grip=1.35)
        load(poser, p, T, {s: at(T, poser, f"upperarm_{s}") for s, _ in SIDES}, k)
        return p
    return move


def preacher_v_kit(tool="barbell", angle=45, seat_up=0.0):
    def build():
        sz = PREACHER["seat_z"] + seat_up
        sh = Vector((0, 0.10 - 0.47 * math.sin(rad(22)), sz + 0.11 + 0.47 * math.cos(rad(22))))
        pa = rad(angle)
        center = Vector((0, sh.y + 0.04 - 0.14 * math.cos(pa) - 0.02, sh.z - 0.05 - 0.14 * math.sin(pa) - 0.07))
        out = {"Preacher": kit.preacher_bench(PREACHER["seat_y"], sz, center, pa)}
        out.update(DUMBBELLS() if tool == "dumbbells" else {"Handle": kit.handle("bar", "Handle")} if tool == "machine"
                   else {"Barbell": kit.barbell(0.30)})
        return out
    return build


# ---------------------------------------------------------------- the guides

SIDE = lambda z=0.95, h=2.2, y=0.0: {"at": (0, y, z), "from": "side", "height": h}
FRONT = lambda z=0.95, h=2.2, y=0.0: {"at": (0, y, z), "from": "front", "height": h}

DUMBBELLS = lambda: {"Dumbbell.L": kit.dumbbell("Dumbbell.L"), "Dumbbell.R": kit.dumbbell("Dumbbell.R")}
ONE_DUMBBELL = lambda: {"Dumbbell.R": kit.dumbbell("Dumbbell.R")}
BARBELL = lambda d=0.30: (lambda: {"Barbell": kit.barbell(d)})

# Timelines, seconds: hold at the start, move, hold at the turn, return, hold before the loop.
REP = (0.4, 1.2, 0.25, 1.2, 0.35)
SLOW = (0.45, 1.35, 0.25, 1.15, 0.35)
HOLD = (0, 0, 3.0, 0, 0)

# slug: title (Hevy's), move, timeline, kit, camera
GUIDES = {
    "squat-barbell": ("Squat (Barbell)", squat, SLOW, BARBELL(), SIDE(0.92)),
    "bench-press-barbell": ("Bench Press (Barbell)", bench_press, (0.45, 1.35, 0.25, 1.05, 0.35),
                            lambda: {"Barbell": kit.barbell(), "Bench": kit.bench()}, SIDE(0.6, 1.8, 0.42)),
    "bicep-curl-dumbbell": ("Bicep Curl (Dumbbell)", curl, (0.4, 1.0, 0.25, 1.25, 0.3), DUMBBELLS, SIDE(0.95, 2.15)),
    # batch 1
    "deadlift-barbell": ("Deadlift (Barbell)", deadlift, (0.5, 1.3, 0.35, 1.3, 0.35), BARBELL(0.45), SIDE(0.92)),
    "romanian-deadlift-barbell": ("Romanian Deadlift (Barbell)", romanian_deadlift, SLOW, BARBELL(0.40), SIDE(0.92)),
    "bent-over-row-barbell": ("Bent Over Row (Barbell)", bent_over_row, (0.4, 0.9, 0.3, 1.1, 0.3), BARBELL(0.40), SIDE(0.9, 2.0)),
    "overhead-press-barbell": ("Overhead Press (Barbell)", overhead_press, SLOW, BARBELL(), SIDE(1.12, 2.5)),
    "lateral-raise-dumbbell": ("Lateral Raise (Dumbbell)", lateral_raise, REP, DUMBBELLS, FRONT(1.0, 2.25)),
    "front-raise-dumbbell": ("Front Raise (Dumbbell)", front_raise, REP, DUMBBELLS, SIDE(1.0, 2.25)),
    "shrug-dumbbell": ("Shrug (Dumbbell)", shrug, (0.4, 0.8, 0.45, 0.9, 0.35), DUMBBELLS, SIDE(0.95, 2.2)),
    "upright-row-barbell": ("Upright Row (Barbell)", upright_row, REP, BARBELL(), FRONT(1.0, 2.25)),
    "standing-calf-raise": ("Standing Calf Raise", calf_raise, (0.4, 0.8, 0.45, 1.0, 0.35), None, SIDE(1.0, 2.3)),
    "single-leg-standing-calf-raise": ("Single Leg Standing Calf Raise", one_leg_calf_raise, (0.4, 0.8, 0.45, 1.0, 0.35), None, SIDE(1.0, 2.3)),
    "lunge-dumbbell": ("Lunge (Dumbbell)", lunge, SLOW, DUMBBELLS, SIDE(0.9, 2.2)),
    "thruster-barbell": ("Thruster (Barbell)", thruster, (0, 4.2, 0, 0, 0), BARBELL(), SIDE(1.12, 2.5)),
    "side-bend-dumbbell": ("Side Bend (Dumbbell)", side_bend, REP, ONE_DUMBBELL, FRONT(1.0, 2.25)),
    "drag-curl": ("Drag Curl", drag_curl, REP, BARBELL(), SIDE(1.0, 2.2)),
    "plate-press": ("Plate Press", plate_press, REP, lambda: {"Plate": kit.plate(0.32)}, SIDE(1.0, 2.2)),
    "overhead-plate-raise": ("Overhead Plate Raise", overhead_plate_raise, SLOW, lambda: {"Plate": kit.plate(0.45)}, SIDE(1.12, 2.5)),
    "triceps-kickback-dumbbell": ("Triceps Kickback (Dumbbell)", triceps_kickback, REP, DUMBBELLS, SIDE(0.85, 2.0)),
    "rear-delt-reverse-fly-dumbbell": ("Rear Delt Reverse Fly (Dumbbell)", rear_delt_fly, REP, DUMBBELLS, FRONT(0.85, 2.1)),
    "single-leg-romanian-deadlift-dumbbell": ("Single Leg Romanian Deadlift (Dumbbell)", single_leg_rdl, SLOW, ONE_DUMBBELL, SIDE(0.85, 2.3)),
    "dumbbell-step-up": ("Dumbbell Step Up", step_up, SLOW, lambda: {**DUMBBELLS(), "Box": kit.step_box(BOX_H, (0, -0.36, 0))},
                         SIDE(1.2, 2.75, -0.15)),
    "pistol-squat": ("Pistol Squat", pistol_squat, SLOW, None, SIDE(0.85, 2.2, -0.15)),
    "sissy-squat-weighted": ("Sissy Squat (Weighted)", sissy_squat, SLOW, lambda: {"Plate": kit.plate(0.40)}, SIDE(0.9, 2.2)),
    "wall-sit": ("Wall Sit", wall_sit, HOLD, lambda: {"Wall": kit.wall(0.14)}, SIDE(0.8, 2.0, -0.15)),
    "standing-leg-curls": ("Standing Leg Curls", standing_leg_curl, REP, None, SIDE(0.95, 2.2)),
    "lateral-leg-raises": ("Lateral Leg Raises", lateral_leg_raise, REP, None, FRONT(0.95, 2.2)),
    # batch 2: bench and floor
    "push-up": ("Push Up", push_up, REP, None, SIDE(0.42, 2.15, -0.25)),
    "plank": ("Plank", plank, HOLD, None, SIDE(0.4, 2.15, -0.25)),
    "side-plank": ("Side Plank", side_plank, HOLD, None, {"at": (0.0, 0, 0.45), "from": "front", "height": 2.15}),
    "reverse-plank": ("Reverse Plank", reverse_plank, HOLD, None, SIDE(0.45, 1.9, 0.05)),
    "crunch": ("Crunch", crunch, REP, None, SIDE(0.4, 1.9, 0.0)),
    "sit-up": ("Sit Up", sit_up, SLOW, None, SIDE(0.55, 2.0, 0.0)),
    "reverse-crunch": ("Reverse Crunch", reverse_crunch, REP, None, SIDE(0.45, 1.9, 0.2)),
    "v-up": ("V Up", v_up, REP, None, SIDE(0.55, 2.65, 0.22)),
    "frog-pumps-dumbbell": ("Frog Pumps (Dumbbell)", frog_pump, REP, ONE_DUMBBELL, SIDE(0.4, 1.9, 0.15)),
    "superman": ("Superman", superman, HOLD, None, SIDE(0.4, 2.6, -0.15)),
    "clamshell": ("Clamshell", clamshell, REP, None, {"at": (-0.12, 0, 0.35), "from": Vector((0, -1, 0.35)), "height": 2.3}),
    "glute-kickback-on-floor": ("Glute Kickback on Floor", glute_kickback, REP, None, SIDE(0.5, 1.9, 0.1)),
    "hollow-rock": ("Hollow Rock", hollow_hold, HOLD, None, SIDE(0.4, 2.0, 0.0)),
    "ab-wheel": ("Ab Wheel", ab_wheel, SLOW, lambda: {"Wheel": kit.ab_wheel()}, SIDE(0.45, 2.25, -0.32)),
    "pike-pushup": ("Pike Pushup", pike_pushup, REP, None, SIDE(0.55, 2.0, 0.35)),
    "plank-pushup": ("Plank Pushup", plank_pushup, (0, 5.0, 0, 0, 0), None, SIDE(0.42, 2.15, -0.25)),
    "nordic-hamstrings-curls": ("Nordic Hamstrings Curls", nordic_curl, SLOW, lambda: {"Pad": kit.knee_pad_roller(0.0, 0.44)}, SIDE(0.7, 2.0, -0.05)),
    "hip-thrust-barbell": ("Hip Thrust (Barbell)", hip_thrust, REP, lambda: {"Barbell": kit.barbell(0.45), "Bench": kit.bench_across(0.42)},
                           SIDE(0.5, 1.9, -0.15)),
    "single-leg-hip-thrust": ("Single Leg Hip Thrust", single_leg_hip_thrust, REP, lambda: {"Bench": kit.bench_across(0.42)}, SIDE(0.55, 1.9, -0.15)),
    "skullcrusher-barbell": ("Skullcrusher (Barbell)", skullcrusher, REP, lambda: {"Barbell": kit.barbell(), "Bench": kit.bench()}, SIDE(0.7, 1.9, 0.42)),
    "chest-fly-dumbbell": ("Chest Fly (Dumbbell)", chest_fly, REP, lambda: {**DUMBBELLS(), "Bench": kit.bench()},
                           {"at": (0, 0.55, 0.65), "from": Vector((0, -1, 0.42)), "height": 1.9}),
    "pullover-dumbbell": ("Pullover (Dumbbell)", pullover, SLOW, lambda: {"Dumbbell.R": kit.dumbbell("Dumbbell.R", head=0.07), "Bench": kit.bench()},
                          SIDE(0.75, 2.0, 0.55)),
    "wide-elbow-triceps-press-dumbbell": ("Wide-Elbow Triceps Press (Dumbbell)", tate_press, REP, lambda: {**DUMBBELLS(), "Bench": kit.bench()},
                                          {"at": (0, 0.55, 0.65), "from": Vector((0, -1, 0.42)), "height": 1.9}),
    "preacher-curl-barbell": ("Preacher Curl (Barbell)", preacher_curl, REP, preacher_kit, SIDE(0.9, 2.0, -0.1)),
    "dragon-flag": ("Dragon Flag", dragon_flag, SLOW, lambda: {"Bench": kit.bench(y0=-0.2, length=1.55)}, SIDE(1.0, 2.55, 0.4)),
    # batch 3: bars, dips, hanging, suspension
    "pull-up": ("Pull Up", pull_up, (0.4, 1.1, 0.35, 1.4, 0.35), lambda: {"Station": kit.pullup_station(BAR_Z)}, SIDE(1.67, 2.55, 0.1)),
    "dead-hang": ("Dead Hang", dead_hang, HOLD, lambda: {"Station": kit.pullup_station(BAR_Z)}, SIDE(1.47, 2.7, 0.1)),
    "scapular-pull-ups": ("Scapular Pull Ups", scapular_pull_up, (0.4, 0.8, 0.45, 0.9, 0.35), lambda: {"Station": kit.pullup_station(BAR_Z)}, SIDE(1.47, 2.7, 0.1)),
    "negative-pull-up": ("Negative Pull Up", negative_pull_up, (0.4, 3.0, 0.3, 0.9, 0.3), lambda: {"Station": kit.pullup_station(BAR_Z)}, SIDE(1.67, 2.55, 0.1)),
    "hanging-knee-raise": ("Hanging Knee Raise", hanging_knee_raise, REP, lambda: {"Station": kit.pullup_station(BAR_Z)}, SIDE(1.47, 2.7, 0.0)),
    "hanging-leg-raise": ("Hanging Leg Raise", hanging_leg_raise, SLOW, lambda: {"Station": kit.pullup_station(BAR_Z)}, SIDE(1.47, 2.7, -0.1)),
    "toes-to-bar": ("Toes to Bar", toes_to_bar, SLOW, lambda: {"Station": kit.pullup_station(BAR_Z)}, SIDE(1.52, 2.7, -0.05)),
    "front-lever-hold": ("Front Lever Hold", front_lever_hold, HOLD, lambda: {"Station": kit.pullup_station(BAR_Z, back=-0.55)}, SIDE(1.7, 2.5, 0.85)),
    "front-lever-raise": ("Front Lever Raise", front_lever_raise, SLOW, lambda: {"Station": kit.pullup_station(BAR_Z, back=-0.55)}, SIDE(1.5, 2.9, 0.75)),
    "chest-dip": ("Chest Dip", chest_dip, REP, lambda: {"Bars": kit.dip_station(DIP_Z)}, SIDE(1.35, 2.4, 0.0)),
    "l-sit-hold": ("L-Sit Hold", l_sit, HOLD, lambda: {"Bars": kit.dip_station(DIP_Z)}, SIDE(1.4, 2.3, -0.25)),
    "inverted-row": ("Inverted Row", inverted_row, REP, lambda: {"Station": kit.pullup_station(ROW_BAR, back=0.45)}, SIDE(0.6, 2.1, -0.15)),
    "handstand-hold": ("Handstand Hold", handstand, HOLD, None, SIDE(1.1, 2.4, 0.0)),
    "jack-knife-suspension": ("Jack Knife (Suspension)", suspension_jackknife, REP, None, SIDE(0.9, 2.6, 0.75)),
    # batch 4: cables
    "triceps-pushdown": ("Triceps Pushdown", triceps_pushdown, REP, towers(PUSHDOWN, handles=(("bar", "Handle"),)), SIDE(1.1, 2.4, -0.2)),
    "face-pull": ("Face Pull", face_pull, REP, towers(FACE_PULL), SIDE(1.1, 2.3, -0.5)),
    "straight-arm-lat-pulldown-cable": ("Straight Arm Lat Pulldown (Cable)", straight_arm_pulldown, REP, towers(STRAIGHT_ARM, handles=(("bar", "Handle"),)),
                                        SIDE(1.1, 2.4, -0.4)),
    "single-arm-cable-crossover": ("Single Arm Cable Crossover", cable_crossover_one, REP, towers(CROSSOVER_ONE, handles=(("d", "Handle.R"),)),
                                   FRONT(1.05, 2.6, 0.0)),
    "single-arm-lateral-raise-cable": ("Single Arm Lateral Raise (Cable)", cable_lateral_raise, REP, towers(LATERAL_CABLE, handles=(("d", "Handle.R"),)),
                                       FRONT(1.0, 2.35, 0.0)),
    "standing-y-raise-cable": ("Standing Y Raise (Cable)", y_raise, REP, towers(*Y_RAISE, handles=(("d", "Handle.L"), ("d", "Handle.R"))),
                               FRONT(1.15, 2.6, 0.0)),
    "reverse-fly-single-arm-cable": ("Reverse Fly Single Arm (Cable)", cable_reverse_fly_one, REP, towers(REVERSE_FLY_CABLE, handles=(("d", "Handle.R"),)),
                                     FRONT(1.05, 2.4, 0.0)),
    "hip-adduction-cable": ("Hip Adduction (Cable)", cable_hip_adduction, REP, towers(ADDUCTION), FRONT(0.95, 2.35, 0.0)),
    "cable-crunch": ("Cable Crunch", cable_crunch, REP, towers(CRUNCH_CABLE), SIDE(0.95, 2.3, -0.1)),
    "overhead-curl-cable": ("Overhead Curl (Cable)", overhead_cable_curl, REP, towers(*OVERHEAD_CURL, handles=(("d", "Handle.L"), ("d", "Handle.R"))),
                            FRONT(1.1, 2.7, 0.0)),
    "squat-row": ("Squat Row", squat_row, (0, 4.4, 0, 0, 0), towers(SQUAT_ROW, handles=(("bar", "Handle"),)), SIDE(0.95, 2.3, -0.45)),
    "band-pullaparts": ("Band Pullaparts", band_pullaparts, REP, None, FRONT(1.05, 2.3, 0.0)),
    "cable-fly-crossovers": ("Cable Fly Crossovers", cable_fly, REP, towers(*FLY_TOWERS, handles=(("d", "Handle.L"), ("d", "Handle.R"))),
                             FRONT(1.1, 2.65, 0.0)),
    # batch 5: machines
    "lat-pulldown-cable": ("Lat Pulldown (Cable)", lat_pulldown, REP, lat_pulldown_kit, SIDE(1.25, 2.55, -0.25)),
    "seated-cable-row-bar-grip": ("Seated Cable Row - Bar Grip", seated_cable_row, REP, seated_row_kit, SIDE(0.75, 2.3, -0.45)),
    "leg-press-machine": ("Leg Press (Machine)", leg_press, SLOW, leg_press_kit, SIDE(0.85, 2.1, -0.3)),
    "calf-press-machine": ("Calf Press (Machine)", calf_press, (0.4, 0.8, 0.45, 1.0, 0.35), leg_press_kit, SIDE(0.85, 2.1, -0.3)),
    "leg-extension-machine": ("Leg Extension (Machine)", leg_extension, REP, leg_extension_kit, SIDE(0.8, 2.1, -0.15)),
    "lying-leg-curl-machine": ("Lying Leg Curl (Machine)", lying_leg_curl, REP, lying_leg_curl_kit, SIDE(0.75, 2.3, 0.05)),
    "seated-leg-curl-machine": ("Seated Leg Curl (Machine)", seated_leg_curl, REP, seated_leg_curl_kit, SIDE(0.8, 2.1, -0.15)),
    "hip-abduction-machine": ("Hip Abduction (Machine)", hip_abduction, REP, hip_machine_kit, FRONT(0.8, 2.0, 0.0)),
    "hip-adduction-machine": ("Hip Adduction (Machine)", hip_adduction, REP, hip_machine_kit, FRONT(0.8, 2.0, 0.0)),
    "seated-calf-raise": ("Seated Calf Raise", seated_calf_raise, (0.4, 0.8, 0.45, 1.0, 0.35), seated_calf_kit, SIDE(0.75, 2.0, -0.15)),
    "chest-press-machine": ("Chest Press (Machine)", chest_press, REP, chest_press_kit, SIDE(1.0, 2.3, 0.0)),
    "seated-dip-machine": ("Seated Dip Machine", dip_machine, REP, dip_machine_kit, SIDE(1.0, 2.2, 0.15)),
    "pullover-machine": ("Pullover (Machine)", pullover_machine, SLOW, pullover_machine_kit, SIDE(1.15, 2.6, 0.1)),
    "back-extension-machine": ("Back Extension (Machine)", back_extension_machine, REP, back_extension_machine_kit, SIDE(0.95, 2.2, 0.0)),
    "back-extension-hyperextension": ("Back Extension (Hyperextension)", back_extension, SLOW, hyper_kit, SIDE(0.95, 2.4, 0.0)),
    "reverse-hyperextension": ("Reverse Hyperextension", reverse_hyper, REP, reverse_hyper_kit, SIDE(1.0, 2.4, 0.1)),
    "glute-kickback-machine": ("Glute Kickback (Machine)", glute_kickback_machine, REP, kickback_machine_kit, SIDE(1.0, 2.3, 0.0)),
    # step 3: squat variations
    "front-squat": ("Front Squat", squat_v(load_front_rack, lean=24, drop=0.60, back=0.11), SLOW, BARBELL(), SIDE(0.92)),
    "full-squat": ("Full Squat", squat_v(lean=40, drop=0.68, back=0.17, width=0.18), SLOW, BARBELL(), SIDE(0.9)),
    "pause-squat-barbell": ("Pause Squat (Barbell)", squat_v(), (0.4, 1.2, 1.2, 1.2, 0.35), BARBELL(), SIDE(0.92)),
    "box-squat-barbell": ("Box Squat (Barbell)", squat_v(lean=42, drop=0.55, back=0.27, width=0.24, knees_out=0.45), SLOW,
                          lambda: {"Barbell": kit.barbell(), "Box": kit.step_box(0.36, (0, 0.42, 0), (0.45, 0.40))}, SIDE(0.92)),
    "squat-smith-machine": ("Squat (Smith Machine)", squat_v(lean=30, drop=0.58, back=0.0, forward=0.14, smith=True), SLOW,
                            lambda: {"Barbell": kit.barbell(), "Smith": kit.smith(0.023)}, SIDE(1.05, 2.5)),
    "goblet-squat": ("Goblet Squat", squat_v(load_goblet, lean=26, drop=0.60, back=0.12, width=0.22, knees_out=0.5), SLOW, ONE_DUMBBELL, SIDE(0.9)),
    "kettlebell-goblet-squat": ("Kettlebell Goblet Squat", squat_v(load_goblet_bell, lean=26, drop=0.60, back=0.12, width=0.22, knees_out=0.5),
                                SLOW, lambda: {"Kettlebell": kit.kettlebell()}, SIDE(0.9)),
    "overhead-squat": ("Overhead Squat", squat_v(load_overhead, lean=18, drop=0.62, back=0.07, width=0.23, toe_out=18, knees_out=0.5),
                       SLOW, BARBELL(), SIDE(1.1, 2.7)),
    "zercher-squat": ("Zercher Squat", squat_v(load_zercher, lean=24, drop=0.58, back=0.11, width=0.23, knees_out=0.55), SLOW, BARBELL(), SIDE(0.9)),
    "squat-dumbbell": ("Squat (Dumbbell)", squat_v(lambda *a: load_dumbbells_hang(*a, out=0.10), lean=30, drop=0.57, back=0.15, width=0.17, toe_out=10, knees_out=0.15),
                       SLOW, DUMBBELLS, SIDE(0.9)),
    "squat-bodyweight": ("Squat (Bodyweight)", squat_v(load_arms_forward, lean=34, drop=0.58, back=0.17), SLOW, None, SIDE(0.9)),
    "squat-band": ("Squat (Band)", squat_v(load_band_shoulders, lean=28, drop=0.58, back=0.13), SLOW, None, SIDE(0.9)),
    "squat-suspension": ("Squat (Suspension)", squat_v(load_straps, lean=12, drop=0.60, back=0.30), SLOW, None, SIDE(1.1, 2.7, -0.35)),
    "belt-squat-machine": ("Belt Squat (Machine)", squat_v(load_belt, lean=14, drop=0.58, back=0.10, lift=BELT_LIFT, knees_out=0.45), SLOW,
                           lambda: {"Platforms": kit.platforms(BELT_LIFT, 0.22, rail=BELT_RAIL)}, SIDE(1.1, 2.5, -0.1)),
    "sumo-squat": ("Sumo Squat", squat_v(load_prayer, lean=18, drop=0.55, back=0.07, width=0.36, toe_out=35, knees_out=1.2), SLOW, None, SIDE(0.9)),
    "sumo-squat-barbell": ("Sumo Squat (Barbell)", squat_v(lean=26, drop=0.52, back=0.10, width=0.36, toe_out=35, knees_out=1.2), SLOW,
                           BARBELL(), SIDE(0.92)),
    "sumo-squat-dumbbell": ("Sumo Squat (Dumbbell)", squat_v(load_dumbbell_between, lean=20, drop=0.53, back=0.07, width=0.38, toe_out=35,
                                                              knees_out=1.2), SLOW, ONE_DUMBBELL, SIDE(0.9)),
    "sumo-squat-kettlebell": ("Sumo Squat (Kettlebell)", squat_v(load_bell_between, lean=20, drop=0.53, back=0.07, width=0.38, toe_out=35,
                                                                  knees_out=1.2), SLOW, lambda: {"Kettlebell": kit.kettlebell()}, SIDE(0.9)),
    # step 3: curls
    "bicep-curl-barbell": ("Bicep Curl (Barbell)", curl_v("barbell"), (0.4, 1.0, 0.25, 1.25, 0.3), BARBELL(), SIDE(0.95, 2.15)),
    "ez-bar-biceps-curl": ("EZ Bar Biceps Curl", curl_v("ez", "semi"), (0.4, 1.0, 0.25, 1.25, 0.3), lambda: {"EZ": kit.ez_bar()}, SIDE(0.95, 2.15)),
    "reverse-curl-barbell": ("Reverse Curl (Barbell)", curl_v("barbell", "pron"), (0.4, 1.0, 0.25, 1.25, 0.3), BARBELL(), SIDE(0.95, 2.15)),
    "hammer-curl-dumbbell": ("Hammer Curl (Dumbbell)", curl_v("dumbbells", "neutral"), (0.4, 1.0, 0.25, 1.25, 0.3), DUMBBELLS, SIDE(0.95, 2.15)),
    "reverse-curl-dumbbell": ("Reverse Curl (Dumbbell)", curl_v("dumbbells", "pron"), (0.4, 1.0, 0.25, 1.25, 0.3), DUMBBELLS, SIDE(0.95, 2.15)),
    "zottman-curl-dumbbell": ("Zottman Curl (Dumbbell)", curl_v("dumbbells", "zottman"), ZOTTMAN, DUMBBELLS, SIDE(0.95, 2.15)),
    "waiter-curl-dumbbell": ("Waiter Curl (Dumbbell)", waiter_curl, (0.4, 1.0, 0.25, 1.25, 0.3), ONE_DUMBBELL, SIDE(0.95, 2.15)),
    "kettlebell-curl": ("Kettlebell Curl", curl_v("kettlebell", "neutral"), (0.4, 1.0, 0.25, 1.25, 0.3), lambda: {"Kettlebell": kit.kettlebell()},
                        SIDE(0.95, 2.15)),
    "plate-curl": ("Plate Curl", curl_v("plate", "neutral"), (0.4, 1.0, 0.25, 1.25, 0.3), lambda: {"Plate": kit.plate(0.40)},
                   {"at": (0, -0.05, 0.95), "from": Vector((1, -0.38, 0.12)), "height": 2.15}),
    "hammer-curl-band": ("Hammer Curl (Band)", curl_v("band", "neutral"), (0.4, 1.0, 0.25, 1.25, 0.3), None, SIDE(0.95, 2.15)),
    "bicep-curl-cable": ("Bicep Curl (Cable)", curl_v("bar", pulley=LOW_CURL), REP, towers(LOW_CURL, handles=(("bar", "Handle"),)), SIDE(0.95, 2.2, -0.2)),
    "reverse-curl-cable": ("Reverse Curl (Cable)", curl_v("bar", "pron", pulley=LOW_CURL), REP, towers(LOW_CURL, handles=(("bar", "Handle"),)),
                           SIDE(0.95, 2.2, -0.2)),
    "hammer-curl-cable": ("Hammer Curl (Cable)", curl_v("rope", "neutral", pulley=LOW_CURL), REP, towers(LOW_CURL), SIDE(0.95, 2.2, -0.2)),
    "rope-cable-curl": ("Rope Cable Curl", curl_v("rope", "neutral", pulley=LOW_CURL), REP, towers(LOW_CURL), SIDE(0.95, 2.2, -0.2)),
    "single-arm-curl-cable": ("Single Arm Curl (Cable)", curl_v("d", one=True, pulley=LOW_CURL_ONE), REP, towers(LOW_CURL_ONE, handles=(("d", "Handle.L"),)),
                              SIDE(0.95, 2.2, -0.2)),
    "behind-the-back-curl-cable": ("Behind the Back Curl (Cable)", curl_v("d", one=True, pulley=BEHIND_CURL, upper=(-22, -16), fore=(-6, 112)), REP,
                                   towers(BEHIND_CURL, handles=(("d", "Handle.L"),)), SIDE(0.95, 2.2, 0.2)),
    "bicep-curl-machine": ("Bicep Curl (Machine)", preacher_v("machine", 30, 0.06), REP, preacher_v_kit("machine", 30, 0.06), SIDE(0.9, 2.0, -0.1)),
    "bicep-curl-suspension": ("Bicep Curl (Suspension)", suspension_curl, REP, None, SIDE(1.1, 2.7, -0.4)),
    "seated-incline-curl-dumbbell": ("Seated Incline Curl (Dumbbell)", incline_curl("sup"), REP, incline_curl_kit, SIDE(0.8, 2.0, 0.0)),
    "seated-incline-hammer-curl-dumbbell": ("Seated Incline Hammer Curl (Dumbbell)", incline_curl("neutral"), REP, incline_curl_kit, SIDE(0.8, 2.0, 0.0)),
    # step 3: supported curls
    "preacher-curl-dumbbell": ("Preacher Curl (Dumbbell)", preacher_v("dumbbells"), REP, preacher_v_kit("dumbbells"), SIDE(0.9, 2.0, -0.1)),
    "preacher-curl-machine": ("Preacher Curl (Machine)", preacher_v("machine"), REP, preacher_v_kit("machine"), SIDE(0.9, 2.0, -0.1)),
    "spider-curl-barbell": ("Spider Curl (Barbell)", spider_curl("barbell"), REP, lambda: spider_kit("barbell"), SIDE(0.8, 2.1, 0.15)),
    "spider-curl-dumbbell": ("Spider Curl (Dumbbell)", spider_curl("dumbbells"), REP, lambda: spider_kit("dumbbells"), SIDE(0.8, 2.1, 0.15)),
    "concentration-curl": ("Concentration Curl", concentration_curl("sup"), REP, concentration_kit,
                           {"at": (0, -0.05, 0.65), "from": Vector((1, -0.35, 0.25)), "height": 1.7}),
    "reverse-grip-concentration-curl": ("Reverse Grip Concentration Curl", concentration_curl("pron"), REP, concentration_kit,
                                        {"at": (0, -0.05, 0.65), "from": Vector((1, -0.35, 0.25)), "height": 1.7}),
    # step 3: bench press variations
    "bench-press-dumbbell": ("Bench Press (Dumbbell)", press_v("flat", "dumbbells"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("flat", "dumbbells"), SIDE(0.62, 1.8, 0.42)),
    "bench-press-smith-machine": ("Bench Press (Smith Machine)", press_v("flat", "smith"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("flat", "smith"), SIDE(0.8, 2.2, 0.42)),
    "bench-press-close-grip-barbell": ("Bench Press - Close Grip (Barbell)", press_v(half=0.22), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit(), SIDE(0.6, 1.8, 0.42)),
    "bench-press-wide-grip-barbell": ("Bench Press - Wide Grip (Barbell)", press_v(half=0.52), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit(), SIDE(0.6, 1.8, 0.42)),
    "bench-press-cable": ("Bench Press (Cable)", press_v("flat", "cable"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("flat", "cable"),
                          {"at": (0, 0.42, 0.62), "from": Vector((1, 0.25, 0.10)), "height": 1.9}),
    "dumbbell-squeeze-press": ("Dumbbell Squeeze Press", press_v("flat", "squeeze"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("flat", "squeeze"), SIDE(0.62, 1.8, 0.42)),
    "hex-press-dumbbell": ("Hex Press (Dumbbell)", press_v("flat", "hex"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("flat", "hex"), SIDE(0.62, 1.8, 0.42)),
    "feet-up-bench-press-barbell": ("Feet Up Bench Press (Barbell)", press_v(feet_up=True), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit(), SIDE(0.65, 1.9, 0.35)),
    "incline-bench-press-barbell": ("Incline Bench Press (Barbell)", press_v("incline"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("incline"), SIDE(0.8, 2.0, 0.15)),
    "incline-bench-press-dumbbell": ("Incline Bench Press (Dumbbell)", press_v("incline", "dumbbells"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("incline", "dumbbells"),
                                     SIDE(0.8, 2.0, 0.15)),
    "incline-bench-press-smith-machine": ("Incline Bench Press (Smith Machine)", press_v("incline", "smith"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("incline", "smith"),
                                          SIDE(0.95, 2.3, 0.15)),
    "decline-bench-press-barbell": ("Decline Bench Press (Barbell)", press_v("decline"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("decline"), SIDE(0.62, 2.0, 0.05)),
    "decline-bench-press-dumbbell": ("Decline Bench Press (Dumbbell)", press_v("decline", "dumbbells"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("decline", "dumbbells"),
                                     SIDE(0.62, 2.0, 0.05)),
    "decline-bench-press-smith-machine": ("Decline Bench Press (Smith Machine)", press_v("decline", "smith"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("decline", "smith"),
                                          SIDE(0.85, 2.3, 0.05)),
    "floor-press-barbell": ("Floor Press (Barbell)", press_v("floor"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("floor"), SIDE(0.4, 1.8, 0.35)),
    "floor-press-dumbbell": ("Floor Press (Dumbbell)", press_v("floor", "dumbbells"), (0.45, 1.35, 0.25, 1.05, 0.35), press_kit("floor", "dumbbells"), SIDE(0.4, 1.8, 0.35)),
    # step 3: rows
    "bent-over-row-dumbbell": ("Bent Over Row (Dumbbell)", row_v("dumbbells"), (0.4, 0.9, 0.3, 1.1, 0.3), DUMBBELLS, SIDE(0.9, 2.0)),
    "bent-over-row-band": ("Bent Over Row (Band)", row_v("band"), (0.4, 0.9, 0.3, 1.1, 0.3), None, SIDE(0.9, 2.0)),
    "bent-over-row-smith-machine": ("Bent Over Row (Smith Machine)", row_v("barbell", smith=True), (0.4, 0.9, 0.3, 1.1, 0.3),
                                    lambda: {"Barbell": kit.barbell(0.40), "Smith": kit.smith(smith_row_y())}, SIDE(1.05, 2.4)),
    "pendlay-row-barbell": ("Pendlay Row (Barbell)", pendlay_row, (0.5, 0.7, 0.3, 1.0, 0.4), BARBELL(0.45), SIDE(0.8, 2.0)),
    "gorilla-row-kettlebell": ("Gorilla Row (Kettlebell)", gorilla_row, (0.4, 0.9, 0.3, 1.1, 0.3),
                               lambda: {"Kettlebell.L": kit.kettlebell("Kettlebell.L"), "Kettlebell.R": kit.kettlebell("Kettlebell.R")}, SIDE(0.75, 1.9)),
    "dumbbell-row": ("Dumbbell Row", one_arm_row, (0.4, 0.9, 0.3, 1.1, 0.3), one_arm_row_kit, SIDE(0.75, 1.9, 0.05)),
    "landmine-row": ("Landmine Row", landmine_row("v"), (0.4, 0.9, 0.3, 1.1, 0.3), landmine_kit("v"), SIDE(0.85, 2.3, 0.45)),
    "t-bar-row": ("T Bar Row", landmine_row("t"), (0.4, 0.9, 0.3, 1.1, 0.3), landmine_kit("t"), SIDE(0.85, 2.3, 0.45)),
    "meadows-rows-barbell": ("Meadows Rows (Barbell)", meadows_row, (0.4, 0.9, 0.3, 1.1, 0.3), meadows_kit, SIDE(0.85, 2.1)),
    "seal-row-barbell": ("Seal Row (Barbell)", seal_row("barbell"), (0.4, 0.9, 0.3, 1.1, 0.3), seal_kit("barbell"), SIDE(0.75, 2.1, 0.35)),
    "seal-row-dumbbell": ("Seal Row (Dumbbell)", seal_row("dumbbells"), (0.4, 0.9, 0.3, 1.1, 0.3), seal_kit("dumbbells"), SIDE(0.75, 2.1, 0.35)),
    "chest-supported-incline-row-dumbbell": ("Chest Supported Incline Row (Dumbbell)", chest_supported_row("dumbbells"), (0.4, 0.9, 0.3, 1.1, 0.3),
                                             chest_supported_kit("dumbbells"), SIDE(0.85, 2.0, 0.2)),
    "chest-supported-t-bar-row": ("Chest Supported T Bar Row", chest_supported_row("tbar"), (0.4, 0.9, 0.3, 1.1, 0.3), chest_supported_kit("tbar"), SIDE(0.85, 2.1, 0.0)),
    # step 3: lunges
    "split-squat-dumbbell": ("Split Squat (Dumbbell)", lunge_v(), SLOW, DUMBBELLS, SIDE(0.9, 2.2)),
    "bulgarian-split-squat-dumbbell": ("Bulgarian Split Squat (Dumbbell)", lunge_v(rear="bench"), SLOW,
                                       lambda: {**DUMBBELLS(), "Bench": kit.bench_across(0.66)}, SIDE(0.9, 2.2)),
    "bulgarian-split-squat-barbell": ("Bulgarian Split Squat (Barbell)", lunge_v(load_back_bar, rear="bench"), SLOW,
                                      lambda: {"Barbell": kit.barbell(), "Bench": kit.bench_across(0.66)}, SIDE(0.92, 2.3)),
    "lunge": ("Lunge", lunge_v(load_hips, step="forward"), (0.4, 1.6, 0.25, 1.6, 0.35), None, SIDE(0.9, 2.3, -0.45)),
    "lunge-barbell": ("Lunge (Barbell)", lunge_v(load_back_bar, step="forward"), (0.4, 1.6, 0.25, 1.6, 0.35), BARBELL(), SIDE(0.92, 2.35, -0.45)),
    "overhead-dumbbell-lunge": ("Overhead Dumbbell Lunge", lunge_v(load_dumbbells_overhead, step="forward"), (0.4, 1.6, 0.25, 1.6, 0.35), DUMBBELLS, SIDE(1.1, 2.6, -0.45)),
    "reverse-lunge": ("Reverse Lunge", lunge_v(load_hips, step="back"), (0.4, 1.6, 0.25, 1.6, 0.35), None, SIDE(0.9, 2.3, 0.4)),
    "reverse-lunge-barbell": ("Reverse Lunge (Barbell)", lunge_v(load_back_bar, step="back"), (0.4, 1.6, 0.25, 1.6, 0.35), BARBELL(), SIDE(0.92, 2.35, 0.4)),
    "reverse-lunge-dumbbell": ("Reverse Lunge (Dumbbell)", lunge_v(step="back"), (0.4, 1.6, 0.25, 1.6, 0.35), DUMBBELLS, SIDE(0.9, 2.3, 0.4)),
    "curtsy-lunge-dumbbell": ("Curtsy Lunge (Dumbbell)", lunge_v(step="back", rear="curtsy"), (0.4, 1.6, 0.25, 1.6, 0.35), DUMBBELLS, SIDE(0.9, 2.3, 0.4)),
    # step 3: overhead presses
    "overhead-press-dumbbell": ("Overhead Press (Dumbbell)", ohp_v("dumbbells"), SLOW, DUMBBELLS, SIDE(1.12, 2.5)),
    "standing-military-press-barbell": ("Standing Military Press (Barbell)", ohp_v("barbell", stance_w=0.10), SLOW, BARBELL(), SIDE(1.12, 2.5)),
    "push-press": ("Push Press", ohp_v("barbell", dip=True), (0, 3.2, 0, 0, 0), BARBELL(), SIDE(1.12, 2.5)),
    "overhead-press-smith-machine": ("Overhead Press (Smith Machine)", ohp_v("smith", smith=True), SLOW,
                                     lambda: {"Barbell": kit.barbell(), "Smith": kit.smith(SMITH_OHP_Y, height=2.5)}, SIDE(1.2, 2.7)),
    "arnold-press-dumbbell": ("Arnold Press (Dumbbell)", arnold_press(), SLOW, DUMBBELLS, SIDE(1.12, 2.5)),
    "kettlebell-shoulder-press": ("Kettlebell Shoulder Press", kettlebell_press, SLOW, lambda: {"Kettlebell": kit.kettlebell()}, SIDE(1.12, 2.5)),
    "single-arm-landmine-press-barbell": ("Single Arm Landmine Press (Barbell)", landmine_press, SLOW, landmine_press_kit, SIDE(1.0, 2.5, -0.55)),
    "seated-overhead-press-barbell": ("Seated Overhead Press (Barbell)", ohp_v("barbell", seated=True), SLOW, seated_bench_kit(BARBELL()), SIDE(1.0, 2.4, 0.0)),
    "seated-overhead-press-dumbbell": ("Seated Overhead Press (Dumbbell)", ohp_v("dumbbells", seated=True), SLOW, seated_bench_kit(DUMBBELLS),
                                       SIDE(1.0, 2.4, 0.0)),
    "shoulder-press-dumbbell": ("Shoulder Press (Dumbbell)", ohp_v("dumbbells", seated=True), SLOW, seated_bench_kit(DUMBBELLS), SIDE(1.0, 2.4, 0.0)),
    "seated-shoulder-press-machine": ("Seated Shoulder Press (Machine)", shoulder_machine(), SLOW, shoulder_machine_kit(), SIDE(1.0, 2.4, 0.1)),
    "shoulder-press-machine-plates": ("Shoulder Press (Machine Plates)", shoulder_machine(plates=True), SLOW, shoulder_machine_kit(True), SIDE(1.0, 2.4, 0.1)),
    # step 3: pull-ups
    "wide-pull-up": ("Wide Pull Up", pull_up_v(half=0.55), (0.4, 1.1, 0.35, 1.4, 0.35), pull_kit(), SIDE(1.67, 2.55, 0.1)),
    "chin-up": ("Chin Up", pull_up_v(half=0.20, under=True), (0.4, 1.1, 0.35, 1.4, 0.35), pull_kit(), SIDE(1.67, 2.55, 0.1)),
    "chin-up-weighted": ("Chin Up (Weighted)", pull_up_v(half=0.20, under=True, extra="weighted"), (0.4, 1.1, 0.35, 1.4, 0.35), pull_kit("weighted"), SIDE(1.6, 2.7, 0.1)),
    "chin-up-assisted": ("Chin Up (Assisted)", pull_up_v(half=0.20, under=True, extra="assisted"), (0.4, 1.1, 0.35, 1.4, 0.35), pull_kit("assisted"), SIDE(1.67, 2.55, 0.15)),
    "pull-up-weighted": ("Pull Up (Weighted)", pull_up_v(extra="weighted"), (0.4, 1.1, 0.35, 1.4, 0.35), pull_kit("weighted"), SIDE(1.6, 2.7, 0.1)),
    "pull-up-assisted": ("Pull Up (Assisted)", pull_up_v(extra="assisted"), (0.4, 1.1, 0.35, 1.4, 0.35), pull_kit("assisted"), SIDE(1.67, 2.55, 0.15)),
    "pull-up-band": ("Pull Up (Band)", pull_up_v(extra="band"), (0.4, 1.1, 0.35, 1.4, 0.35), pull_kit(), SIDE(1.67, 2.55, 0.1)),
    "ring-pull-up": ("Ring Pull Up", pull_up_v(half=0.26, rings=True), (0.4, 1.1, 0.35, 1.4, 0.35), pull_kit(rings=True), SIDE(1.7, 2.7, 0.1)),
    "sternum-pull-up-gironda": ("Sternum Pull up (Gironda)", pull_up_v(half=0.30, lean_top=-38, top_drop=0.02, top_y=0.20), (0.4, 1.1, 0.35, 1.4, 0.35), pull_kit(),
                                SIDE(1.67, 2.55, 0.15)),
    # step 3: push-ups
    "push-up-close-grip": ("Push Up - Close Grip", push_up_v("close"), REP, None, SIDE(0.42, 2.15, -0.25)),
    "diamond-push-up": ("Diamond Push Up", push_up_v("diamond"), REP, None, SIDE(0.42, 2.15, -0.25)),
    "decline-push-up": ("Decline Push Up", push_up_v(feet_z=0.45), REP, lambda: {"Box": kit.step_box(0.45, (0, 0.74, 0), (0.6, 0.4))},
                        SIDE(0.5, 2.15, -0.2)),
    "incline-push-ups": ("Incline Push Ups", push_up_v(hand_z=0.44), REP, lambda: {"Bench": kit.bench_across(0.0)}, SIDE(0.6, 2.15, -0.2)),
    "kneeling-push-up": ("Kneeling Push Up", push_up_v(on="knees"), REP, None, SIDE(0.4, 1.9, -0.15)),
    "push-up-weighted": ("Push Up (Weighted)", push_up_v(weighted=True), REP, lambda: {"Plate": kit.plate(0.45)}, SIDE(0.42, 2.15, -0.25)),
    "ring-push-up": ("Ring Push Up", push_up_v(rings=True), REP, lambda: {f"Ring.{s}": kit.ring(f"Ring.{s}") for s in "LR"}, SIDE(0.45, 2.15, -0.25)),
    "clap-push-ups": ("Clap Push Ups", clap_push_up, (0, 2.6, 0, 0, 0), None, SIDE(0.45, 2.15, -0.25)),
    "handstand-push-up": ("Handstand Push Up", handstand_push_up, SLOW, lambda: {"Wall": kit.wall(-0.30)}, SIDE(1.1, 2.5, 0.0)),
    # step 3: dips
    "triceps-dip": ("Triceps Dip", dip_v(lean=(3, 7), legs="straight"), REP, dip_kit(), SIDE(1.25, 2.5, 0.0)),
    "triceps-dip-weighted": ("Triceps Dip (Weighted)", dip_v(lean=(3, 7), legs="straight", extra="weighted"), REP, dip_kit("weighted"), SIDE(1.2, 2.6, 0.0)),
    "triceps-dip-assisted": ("Triceps Dip (Assisted)", dip_v(lean=(3, 7), extra="assisted"), REP, dip_kit("assisted"), SIDE(1.3, 2.4, 0.1)),
    "chest-dip-weighted": ("Chest Dip (Weighted)", dip_v(extra="weighted"), REP, dip_kit("weighted"), SIDE(1.3, 2.5, 0.0)),
    "chest-dip-assisted": ("Chest Dip (Assisted)", dip_v(extra="assisted"), REP, dip_kit("assisted"), SIDE(1.3, 2.4, 0.1)),
    "ring-dips": ("Ring Dips", dip_v(lean=(6, 16), rings=True), REP, dip_kit(rings=True), SIDE(1.35, 2.5, 0.0)),
    "bench-dip": ("Bench Dip", bench_dip(), REP, lambda: {"Bench": kit.bench_across(0.34)}, SIDE(0.6, 1.8, -0.2)),
    "floor-triceps-dip": ("Floor Triceps Dip", bench_dip(floor=True), REP, None, SIDE(0.35, 1.6, -0.15)),
    # step 3: triceps extensions and pushdowns
    "jm-press-barbell": ("JM Press (Barbell)", jm_press, REP, lambda: {"Barbell": kit.barbell(), "Bench": kit.bench()}, SIDE(0.7, 1.9, 0.42)),
    "skullcrusher-dumbbell": ("Skullcrusher (Dumbbell)", skull_dumbbells, REP, lambda: {**DUMBBELLS(), "Bench": kit.bench()}, SIDE(0.7, 1.9, 0.42)),
    "triceps-extension-barbell": ("Triceps Extension (Barbell)", overhead_ext("barbell"), REP, lambda: {"EZ": kit.barbell(0.30, name="EZ")},
                                  SIDE(1.2, 2.6)),
    "triceps-extension-dumbbell": ("Triceps Extension (Dumbbell)", overhead_ext("dumbbell"), REP, ONE_DUMBBELL, SIDE(1.2, 2.6)),
    "single-arm-tricep-extension-dumbbell": ("Single Arm Tricep Extension (Dumbbell)", overhead_ext("dumbbells-one", one=True), REP,
                                             lambda: {"Dumbbell.L": kit.dumbbell("Dumbbell.L")}, SIDE(1.2, 2.6)),
    "overhead-triceps-extension-cable": ("Overhead Triceps Extension (Cable)", overhead_ext("rope", pulley=OVERHEAD_LOW), REP, towers(OVERHEAD_LOW),
                                         SIDE(1.2, 2.6, 0.2)),
    "triceps-extension-cable": ("Triceps Extension (Cable)", overhead_ext("rope", lean=35, pulley=OVERHEAD_HIGH), REP, towers(OVERHEAD_HIGH),
                                SIDE(1.15, 2.6, 0.2)),
    "triceps-extension-machine": ("Triceps Extension (Machine)", ext_machine, REP, ext_machine_kit, SIDE(1.0, 2.3, 0.0)),
    "triceps-extension-suspension": ("Triceps Extension (Suspension)", suspension_ext, REP, None, SIDE(1.2, 2.7, 0.0)),
    "reverse-grip-triceps-pushdown": ("Reverse Grip Triceps Pushdown", pushdown_v("bar", "sup"), REP, towers(PUSHDOWN, handles=(("bar", "Handle"),)),
                                      SIDE(1.1, 2.4, -0.2)),
    "triceps-pressdown": ("Triceps Pressdown", pushdown_v("v"), REP, towers(PUSHDOWN, handles=(("v", "Handle"),)), SIDE(1.1, 2.4, -0.2)),
    "triceps-rope-pushdown": ("Triceps Rope Pushdown", pushdown_v("rope"), REP, towers(PUSHDOWN), SIDE(1.1, 2.4, -0.2)),
    "single-arm-triceps-pushdown-cable": ("Single Arm Triceps Pushdown (Cable)", pushdown_v("d", one=True), REP,
                                          towers(PUSHDOWN, handles=(("d", "Handle.L"),)), SIDE(1.1, 2.4, -0.2)),
    # step 3: deadlifts and hinges
    "sumo-deadlift": ("Sumo Deadlift", dl_v(width=0.36, toe=35, x=0.17, lean0=46, lean_mid=40, knees_out=1.0), (0.5, 1.3, 0.35, 1.3, 0.35), BARBELL(0.45), SIDE(0.92)),
    "deadlift-trap-bar": ("Deadlift (Trap bar)", dl_v("trap", x=0.29, start_z=0.225, lean0=44, lean_mid=36, bar_dy=-0.03), (0.5, 1.3, 0.35, 1.3, 0.35),
                          lambda: {"Trap": kit.trap_bar()}, SIDE(0.92)),
    "deadlift-dumbbell": ("Deadlift (Dumbbell)", dl_v("dumbbells", x=0.25, start_z=0.09, lean0=40, lean_mid=34, bar_dy=-0.05), (0.5, 1.3, 0.35, 1.3, 0.35),
                          lambda: {f"Dumbbell.{s}": kit.dumbbell(f"Dumbbell.{s}", head=0.09) for s in "LR"}, SIDE(0.92)),
    "deadlift-band": ("Deadlift (Band)", dl_v("band", x=0.20, start_z=0.30, lean0=58, lean_mid=48), (0.5, 1.3, 0.35, 1.3, 0.35), None, SIDE(0.92)),
    "deadlift-smith-machine": ("Deadlift (Smith Machine)", dl_v("smith", start_z=0.30, lean0=58, lean_mid=48), (0.5, 1.3, 0.35, 1.3, 0.35),
                               lambda: {"Barbell": kit.barbell(0.30), "Smith": kit.smith(-0.114)}, SIDE(1.05, 2.4)),
    "rack-pull": ("Rack Pull", dl_v(start_z=0.52, lean0=36, lean_mid=30), (0.5, 1.3, 0.35, 1.3, 0.35), lambda: {"Barbell": kit.barbell(0.45), "Rack": kit.rack(0.49, -0.114)},
                  SIDE(1.05, 2.4)),
    "romanian-deadlift-dumbbell": ("Romanian Deadlift (Dumbbell)", rdl_v("dumbbells", x=0.18), SLOW, DUMBBELLS, SIDE(0.92)),
    "romanian-deadlift-smith-machine": ("Romanian Deadlift (Smith Machine)", rdl_v(smith=True), SLOW,
                                        lambda: {"Barbell": kit.barbell(0.40), "Smith": kit.smith(SMITH_RDL_Y)}, SIDE(1.05, 2.4)),
    "straight-leg-deadlift": ("Straight Leg Deadlift", rdl_v(lean=82, move=(0, 0.25, -0.02)), SLOW, BARBELL(0.45), SIDE(0.92)),
    "good-morning-barbell": ("Good Morning (Barbell)", rdl_v("back", lean=72, move=(0, 0.20, -0.05)), SLOW, BARBELL(), SIDE(0.92)),
    "cable-pull-through": ("Cable Pull Through", rdl_v("rope", lean=68, move=(0, 0.22, -0.07)), SLOW, towers(PULL_THROUGH), SIDE(0.9, 2.3, 0.3)),
    "kettlebell-swing": ("Kettlebell Swing", kettlebell_swing, (0.15, 0.6, 0.08, 0.6, 0.15), lambda: {"Kettlebell": kit.kettlebell()}, SIDE(0.92)),
    # step 3: bridges and hip thrusts
    "glute-bridge": ("Glute Bridge", bridge_v(floor=True), REP, bridge_kit(True), SIDE(0.35, 1.8, 0.0)),
    "glute-bridge-barbell": ("Glute Bridge (Barbell)", bridge_v(floor=True, load="barbell"), REP, bridge_kit(True, "barbell"), SIDE(0.4, 1.8, 0.0)),
    "partial-glute-bridge-barbell": ("Partial Glute Bridge (Barbell)", bridge_v(floor=True, load="barbell", partial=True), REP,
                                     bridge_kit(True, "barbell"), SIDE(0.4, 1.8, 0.0)),
    "single-leg-glute-bridge": ("Single Leg Glute Bridge", bridge_v(floor=True, one_leg=True), REP, bridge_kit(True), SIDE(0.4, 1.8, 0.0)),
    "hip-thrust": ("Hip Thrust", bridge_v(), REP, bridge_kit(), SIDE(0.5, 1.9, -0.15)),
    "hip-thrust-dumbbell": ("Hip Thrust (Dumbbell)", bridge_v(load="dumbbell"), REP, bridge_kit(load="dumbbell"), SIDE(0.5, 1.9, -0.15)),
    "hip-thrust-machine": ("Hip Thrust (Machine)", bridge_v(load="machine"), REP, bridge_kit(load="machine"), SIDE(0.5, 1.9, -0.25)),
    "hip-thrust-smith-machine": ("Hip Thrust (Smith Machine)", bridge_v(load="barbell", smith=True), REP, bridge_kit(load="barbell", smith=True),
                                 SIDE(0.8, 2.3, -0.15)),
    "single-leg-hip-thrust-dumbbell": ("Single Leg Hip Thrust (Dumbbell)", bridge_v(load="dumbbell", one_leg=True), REP, bridge_kit(load="dumbbell"),
                                       SIDE(0.55, 1.9, -0.15)),
    # step 3: seated rows
    "seated-cable-row-bar-wide-grip": ("Seated Cable Row - Bar Wide Grip", cable_row_v("wide"), REP, cable_row_kit("wide"), SIDE(0.75, 2.3, -0.45)),
    "seated-cable-row-v-grip-cable": ("Seated Cable Row - V Grip (Cable)", cable_row_v("v"), REP, cable_row_kit("v"), SIDE(0.75, 2.3, -0.45)),
    "single-arm-cable-row": ("Single Arm Cable Row", cable_row_v("d", one=True), REP, cable_row_kit("d"), SIDE(0.75, 2.3, -0.45)),
    "iso-lateral-row-machine": ("Iso-Lateral Row (Machine)", machine_row("mid"), REP, machine_row_kit("mid"), SIDE(1.0, 2.4, -0.45)),
    "iso-lateral-high-row-machine": ("Iso-Lateral High Row (Machine)", machine_row("high"), REP, machine_row_kit("high"), SIDE(1.15, 2.6, -0.45)),
    "iso-lateral-low-row": ("Iso-Lateral Low Row", machine_row("low"), REP, machine_row_kit("low"), SIDE(0.9, 2.4, -0.45)),
    "seated-row-machine": ("Seated Row (Machine)", machine_row("mid", neutral=False), REP, machine_row_kit("mid", plates=False), SIDE(1.0, 2.5, -0.55)),
    # step 3: pulldowns
    "lat-pulldown-close-grip-cable": ("Lat Pulldown - Close Grip (Cable)", lpd_v("close"), REP, lpd_kit("close"), SIDE(1.25, 2.55, -0.25)),
    "reverse-grip-lat-pulldown-cable": ("Reverse Grip Lat Pulldown (Cable)", lpd_v("under"), REP, lpd_kit("under"), SIDE(1.25, 2.55, -0.25)),
    "single-arm-lat-pulldown": ("Single Arm Lat Pulldown", lpd_v("one", one=True), REP, lpd_kit("one"), SIDE(1.25, 2.55, -0.25)),
    "lat-pulldown-machine": ("Lat Pulldown (Machine)", lpd_v("wide", lever=True), REP, lpd_kit(lever=True), SIDE(1.25, 2.55, 0.0)),
    "vertical-traction-machine": ("Vertical Traction (Machine)", lpd_v("lever", lever=True), REP, lpd_kit(lever=True), SIDE(1.25, 2.55, 0.0)),
    "lat-pulldown-band": ("Lat Pulldown (Band)", lpd_v("wide", band=True), REP, lpd_kit(band=True), SIDE(1.25, 2.6, -0.3)),
    "kneeling-pulldown-band": ("Kneeling Pulldown (band)", lpd_v("wide", kneel=True, band=True), REP, lpd_kit(band=True, kneel=True),
                               SIDE(1.2, 2.6, -0.3)),
    # step 3: raises, shrugs, calf raises, upright rows
    "front-raise-barbell": ("Front Raise (Barbell)", front_raise_v("barbell"), REP, BARBELL(), SIDE(1.0, 2.25)),
    "plate-front-raise": ("Plate Front Raise", front_raise_v("plate"), REP, lambda: {"Plate": kit.plate(0.40)}, {"at": (0, -0.05, 1.0), "from": Vector((1, -0.38, 0.12)), "height": 2.25}),
    "front-raise-band": ("Front Raise (Band)", front_raise_v("band"), REP, None, SIDE(1.0, 2.25)),
    "front-raise-cable": ("Front Raise (Cable)", front_raise_v("cable"), REP, towers(FRONT_CABLE, handles=(("bar", "Handle"),)), SIDE(1.0, 2.3, 0.25)),
    "front-raise-suspension": ("Front Raise (Suspension)", suspension_raise, REP, None, SIDE(1.1, 2.7, -0.4)),
    "lateral-raise-band": ("Lateral Raise (Band)", lateral_raise_v("band"), REP, lateral_raise_kit("band"), FRONT(1.0, 2.25)),
    "lateral-raise-cable": ("Lateral Raise (Cable)", lateral_raise_v("cable"), REP, lateral_raise_kit("cable"), FRONT(1.05, 2.4)),
    "lateral-raise-machine": ("Lateral Raise (Machine)", lateral_raise_v("machine"), REP, lateral_raise_kit("machine"), FRONT(0.95, 2.2)),
    "seated-lateral-raise-dumbbell": ("Seated Lateral Raise (Dumbbell)", lateral_raise_v("dumbbells", seated=True), REP,
                                      lateral_raise_kit("dumbbells", seated=True), FRONT(0.95, 2.2)),
    "shrug-barbell": ("Shrug (Barbell)", shrug_v("barbell"), (0.4, 0.8, 0.45, 1.0, 0.35), BARBELL(), SIDE(0.95, 2.2)),
    "shrug-smith-machine": ("Shrug (Smith Machine)", shrug_v("smith", smith=True), (0.4, 0.8, 0.45, 1.0, 0.35),
                            lambda: {"Barbell": kit.barbell(), "Smith": kit.smith(SMITH_SHRUG_Y)}, SIDE(1.05, 2.4)),
    "shrug-cable": ("Shrug (Cable)", shrug_v("cable"), (0.4, 0.8, 0.45, 1.0, 0.35), towers(SHRUG_CABLE, handles=(("bar", "Handle"),)), SIDE(0.95, 2.2, -0.2)),
    "shrug-machine": ("Shrug (Machine)", shrug_v("machine"), (0.4, 0.8, 0.45, 1.0, 0.35),
                      lambda: {"Handle.L": kit.handle("d", "Handle.L"), "Handle.R": kit.handle("d", "Handle.R"),
                               "Frame": kit.machine("Frame", kit.stack_parts(0, 0.75, 1.6))}, SIDE(0.95, 2.2, 0.2)),
    "standing-calf-raise-barbell": ("Standing Calf Raise (Barbell)", calf_v("barbell"), (0.4, 0.8, 0.45, 1.0, 0.35), calf_kit("barbell"), SIDE(1.0, 2.3)),
    "standing-calf-raise-dumbbell": ("Standing Calf Raise (Dumbbell)", calf_v("dumbbells"), (0.4, 0.8, 0.45, 1.0, 0.35), calf_kit("dumbbells"), SIDE(1.0, 2.3)),
    "standing-calf-raise-machine": ("Standing Calf Raise (Machine)", calf_v("machine", step=0.10), (0.4, 0.8, 0.45, 1.0, 0.35), calf_kit("machine", step=0.10),
                                    SIDE(1.05, 2.4, 0.15)),
    "standing-calf-raise-smith": ("Standing Calf Raise (Smith)", calf_v("barbell", step=0.10, smith=True), (0.4, 0.8, 0.45, 1.0, 0.35),
                                  calf_kit("barbell", step=0.10, smith=True), SIDE(1.05, 2.45)),
    "single-leg-standing-calf-raise-barbell": ("Single Leg Standing Calf Raise (Barbell)", calf_v("barbell", one=True), (0.4, 0.8, 0.45, 1.0, 0.35), calf_kit("barbell"),
                                               SIDE(1.0, 2.3)),
    "single-leg-standing-calf-raise-dumbbell": ("Single Leg Standing Calf Raise (Dumbbell)", calf_v("dumbbells", one=True), (0.4, 0.8, 0.45, 1.0, 0.35),
                                                calf_kit("dumbbells", one=True), SIDE(1.0, 2.3)),
    "single-leg-standing-calf-raise-machine": ("Single Leg Standing Calf Raise (Machine)", calf_v("machine", one=True, step=0.10), (0.4, 0.8, 0.45, 1.0, 0.35),
                                               calf_kit("machine", step=0.10), SIDE(1.05, 2.4, 0.15)),
    "upright-row-dumbbell": ("Upright Row (Dumbbell)", upright_row_v("dumbbells"), REP, DUMBBELLS, FRONT(1.0, 2.25)),
    "upright-row-cable": ("Upright Row (Cable)", upright_row_v("cable"), REP,
                          lambda: {"Handle": kit.handle("bar", "Handle"),
                                   "Pulley": kit.join("Pulley", [kit.box((0.3, 0.3, 0.12), (0, -0.85, 0.06), kit.frame()),
                                                                 kit.cyl(0.045, 0.03, kit.steel(), axis="X", at=(0, -0.75, 0.12))])},
                          FRONT(1.0, 2.25)),
    # step 3: flyes
    "butterfly-pec-deck": ("Butterfly (Pec Deck)", fly_v("pec"), REP, fly_kit("pec"), FRONT(0.95, 2.3)),
    "chest-fly-machine": ("Chest Fly (Machine)", fly_v("pec"), REP, fly_kit("pec"), FRONT(0.95, 2.3)),
    "seated-chest-flys-cable": ("Seated Chest Flys (Cable)", fly_v("cable"), REP, fly_kit("cable"), FRONT(0.95, 2.5)),
    "chest-fly-band": ("Chest Fly (Band)", fly_v("band", seated=False), REP, fly_kit("band", False), FRONT(1.05, 2.4)),
    "low-cable-fly-crossovers": ("Low Cable Fly Crossovers", fly_v("low", seated=False), REP, fly_kit("low", False), FRONT(1.05, 2.6)),
    "chest-fly-suspension": ("Chest Fly (Suspension)", fly_v("straps", seated=False), REP, fly_kit("straps", False), FRONT(1.0, 2.6, 0.1)),
    "incline-chest-fly-dumbbell": ("Incline Chest Fly (Dumbbell)", lying_fly("incline"), REP, press_kit("incline", "dumbbells"), {"at": (0, 0.2, 0.75), "from": Vector((0, -1, 0.38)), "height": 2.35}),
    "decline-chest-fly-dumbbell": ("Decline Chest Fly (Dumbbell)", lying_fly("decline"), REP, press_kit("decline", "dumbbells"), {"at": (0, 0.3, 0.75), "from": Vector((0, -1, 0.38)), "height": 2.0}),
    # step 3: crunches
    "crunch-weighted": ("Crunch (Weighted)", crunch_v(weighted=True), REP, lambda: {"Plate": kit.plate(0.32)}, SIDE(0.4, 1.9, 0.0)),
    "decline-crunch": ("Decline Crunch", crunch_v(decline=True), REP, lambda: {"Bench": kit.decline_bench(PRESS_BENCH["decline"][1], rad(15))},
                       SIDE(0.7, 2.1, 0.05)),
    "decline-crunch-weighted": ("Decline Crunch (Weighted)", crunch_v(weighted=True, decline=True), REP,
                                lambda: {"Bench": kit.decline_bench(PRESS_BENCH["decline"][1], rad(15)), "Plate": kit.plate(0.32)}, SIDE(0.7, 2.1, 0.05)),
    "toe-touch": ("Toe Touch", crunch_v(toe_touch=True), REP, None, SIDE(0.6, 2.1, 0.0)),
    # step 3: seated presses
    "chest-press-band": ("Chest Press (Band)", seated_press_v("band"), REP, None, SIDE(1.15, 2.4, 0.2)),
    "iso-lateral-chest-press-machine": ("Iso-Lateral Chest Press (Machine)", seated_press_v("iso"), REP, seated_press_kit(), SIDE(1.0, 2.3, 0.0)),
    "incline-chest-press-machine": ("Incline Chest Press (Machine)", seated_press_v("iso", incline=25), REP, seated_press_kit(), SIDE(1.0, 2.3, 0.0)),
    # step 3: raises on bars and lying, thrusters, leg presses, reverse flyes
    "knee-raise-parallel-bars": ("Knee Raise Parallel Bars", bars_raise(), REP, dip_kit(), SIDE(1.25, 2.5, 0.0)),
    "leg-raise-parallel-bars": ("Leg Raise Parallel Bars", bars_raise(True), SLOW, dip_kit(), SIDE(1.25, 2.5, -0.1)),
    "lying-knee-raise": ("Lying Knee Raise", lying_raise(), REP, None, SIDE(0.4, 1.9, 0.05)),
    "lying-leg-raise": ("Lying Leg Raise", lying_raise(True), SLOW, None, SIDE(0.5, 2.1, 0.0)),
    "thruster-kettlebell": ("Thruster (Kettlebell)", kb_thruster, (0, 4.2, 0, 0, 0),
                            lambda: {"Kettlebell.L": kit.kettlebell("Kettlebell.L"), "Kettlebell.R": kit.kettlebell("Kettlebell.R")}, SIDE(1.12, 2.5)),
    "landmine-squat-and-press": ("Landmine Squat and Press", landmine_thruster, (0, 4.2, 0, 0, 0),
                                 lambda: {"Landmine": kit.landmine_bar(length=landmine_thruster_reach() + 0.06, plate_d=0.36),
                                          "Pivot": kit.landmine_base(tuple(LANDMINE_THRUSTER_PIVOT))}, SIDE(1.0, 2.7, -0.65)),
    "leg-press-horizontal-machine": ("Leg Press Horizontal (Machine)", horizontal_leg_press, SLOW, horizontal_leg_press_kit, SIDE(0.8, 2.3, -0.35)),
    "single-leg-press-machine": ("Single Leg Press (Machine)", single_leg_press, SLOW, leg_press_kit, SIDE(0.85, 2.1, -0.3)),
    "rear-delt-reverse-fly-cable": ("Rear Delt Reverse Fly (Cable)", reverse_fly_v("cable"), REP, reverse_fly_kit("cable"), FRONT(1.05, 2.5)),
    "rear-delt-reverse-fly-machine": ("Rear Delt Reverse Fly (Machine)", reverse_fly_v("machine"), REP, reverse_fly_kit("machine"), FRONT(0.95, 2.4)),
    # step 3: single variations
    "dragonfly": ("Dragonfly", dragon_flag, SLOW, lambda: {"Bench": kit.bench(y0=-0.2, length=1.55)}, SIDE(1.0, 2.55, 0.4)),
    "jackknife-sit-up": ("Jackknife Sit Up", v_up, REP, None, SIDE(0.55, 2.65, 0.22)),
    "plate-squeeze-svend-press": ("Plate Squeeze (Svend Press)", plate_press, REP, lambda: {"Plate": kit.plate(0.32)}, SIDE(1.0, 2.2)),
    "seated-triceps-press": ("Seated Triceps Press", dip_machine, REP, dip_machine_kit, SIDE(1.0, 2.2, 0.15)),
    "rear-kick-machine": ("Rear Kick (Machine)", glute_kickback_machine, REP, kickback_machine_kit, SIDE(1.0, 2.3, 0.0)),
    "assisted-pistol-squats": ("Assisted Pistol Squats", tweak(pistol_squat, _assist_straps), SLOW, None, SIDE(0.95, 2.6, -0.4)),
    "back-extension-weighted-hyperextension": ("Back Extension (Weighted Hyperextension)", tweak(back_extension, _weighted_chest), SLOW,
                                               lambda: {**hyper_kit(), "Plate": kit.plate(0.32)}, SIDE(0.95, 2.4, 0.0)),
    "sit-up-weighted": ("Sit Up (Weighted)", tweak(sit_up, _weighted_chest), SLOW, lambda: {"Plate": kit.plate(0.32)}, SIDE(0.55, 2.0, 0.0)),
    "side-bend": ("Side Bend", tweak(side_bend, _bodyweight_side_bend), REP, None, FRONT(1.0, 2.25)),
    "step-up": ("Step Up", tweak(step_up, _step_up_bodyweight), SLOW, lambda: {"Box": kit.step_box(BOX_H, (0, -0.36, 0))}, SIDE(1.2, 2.75, -0.15)),
    "single-leg-extensions": ("Single Leg Extensions", tweak(leg_extension, _one_leg_extension), REP, leg_extension_kit, SIDE(0.8, 2.1, -0.15)),
    "single-leg-romanian-deadlift-barbell": ("Single Leg Romanian Deadlift (Barbell)", tweak(single_leg_rdl, _sl_rdl_barbell), SLOW, BARBELL(0.40),
                                             SIDE(0.85, 2.3)),
    "triceps-kickback-cable": ("Triceps Kickback (Cable)", tweak(triceps_kickback, _cable_kickback), REP, towers(CABLE_KICK, handles=(("d", "Handle.L"),)),
                               SIDE(0.85, 2.1, -0.2)),
    "hip-abduction-cable": ("Hip Abduction (Cable)", tweak(lateral_leg_raise, _abduction_cable), REP, towers(ABD_CABLE), FRONT(0.95, 2.35)),
    "glute-ham-raise": ("Glute Ham Raise", lifted(nordic_curl, 0.55), SLOW, ghr_kit, SIDE(1.05, 2.3, -0.05)),
    "rope-straight-arm-pulldown": ("Rope Straight Arm Pulldown", rope_straight_arm, REP, towers(STRAIGHT_ARM), SIDE(1.1, 2.4, -0.4)),
    "chest-supported-reverse-fly-dumbbell": ("Chest Supported Reverse Fly (Dumbbell)", chest_supported_reverse_fly, REP, chest_supported_kit("dumbbells"),
                                             FRONT(0.85, 2.2, 0.2)),
    "crunch-machine": ("Crunch (Machine)", machine_crunch, REP,
                       lambda: {"Machine": kit.machine("Machine", kit.seat_parts(0.05, 0.47) + [kit.box((0.08, 0.08, 1.6), (sgn * 0.20, 0.30, 0.8), kit.frame())
                                                                                              for sgn in (-1, 1)])}, SIDE(0.95, 2.2, 0.05)),
    "low-row-suspension": ("Low Row (Suspension)", suspension_row, REP, None, SIDE(1.0, 2.9, 0.2)),
    "standing-cable-glute-kickbacks": ("Standing Cable Glute Kickbacks", cable_donkey_kick, REP, towers(CABLE_DONKEY), SIDE(1.0, 2.3, -0.25)),
    "calf-extension-machine": ("Calf Extension (Machine)", calf_extension, (0.4, 0.8, 0.45, 1.0, 0.35), horizontal_leg_press_kit, SIDE(0.8, 2.3, -0.35)),
    "hack-squat-machine": ("Hack Squat (Machine)", hack_squat_machine, SLOW, hack_kit, SIDE(0.95, 2.4, -0.15)),
    # Bryan's answers (Dec 24)
    "hack-squat": ("Hack Squat", squat_v(load_behind, lean=22, drop=0.56, back=0.08, width=0.17, toe_out=10, knees_out=0.3), SLOW, BARBELL(0.45),
                   SIDE(0.9)),
    "squat-machine": ("Squat (Machine)", squat_v(lean=30, drop=0.58, back=0.0, forward=0.14, smith=True), SLOW,
                      lambda: {"Barbell": kit.barbell(), "Smith": kit.smith(0.023)}, SIDE(1.05, 2.5)),
    "pendulum-squat-machine": ("Pendulum Squat (Machine)", pendulum_squat, SLOW, pendulum_kit, SIDE(1.05, 2.6, -0.35)),
    "decline-bench-press-machine": ("Decline Bench Press (Machine)", decline_machine_press(), (0.45, 1.35, 0.25, 1.05, 0.35), decline_machine_kit,
                                    SIDE(0.62, 2.1, 0.15)),
    "walking-lunge": ("Walking Lunge", walking_lunge(load_hips), (0, 5.2, 0, 0, 0), None, SIDE(0.9, 2.5, 0.25)),
    "walking-lunge-dumbbell": ("Walking Lunge (Dumbbell)", walking_lunge(load_dumbbells_hang), (0, 5.2, 0, 0, 0), DUMBBELLS, SIDE(0.9, 2.5, 0.25)),
    "walking-lunge-sandbag": ("Walking Lunge (Sandbag)", walking_lunge(load_sandbag), (0, 5.2, 0, 0, 0), lambda: {"Sandbag": kit.sandbag()}, SIDE(0.9, 2.5, 0.25)),
}
