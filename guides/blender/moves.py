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


def hang_grip(half=0.38, under=False):
    """Hands on the pull-up bar: overhand (palms forward) or, `under`, palms toward the face."""
    palm = BACK if under else FWD
    return {s: (Vector((sgn * half, 0, BAR_Z)), Z, palm) for s, sgn in SIDES}


def hang(poser, sh_y, sh_drop, lean=0.0, half=0.38, under=False, shrug=0.0, legs=None, flex=0.0):
    """Hanging from the bar: shoulders `sh_drop` m below the wrists at y = sh_y, torso leaned `lean` degrees."""
    grips = hang_grip(half, under)
    wrists = {s: wrist_for(g, f, pm) for s, (g, f, pm) in grips.items()}
    R = rotx(lean).to_matrix()
    target = Vector((poser.head0["upperarm_l"].x, sh_y, wrists["l"].z - sh_drop)) - shrug_offset(poser, "l", shrug, R)
    T = torso_to(poser, "upperarm_l", target, rotx(lean))
    if legs is None:
        legs = {s: hanging_foot(T @ poser.head0[f"thigh_{s}"] + Vector((0, -0.08, -1)).normalized() * 0.884, 0.45) for s, sgn in SIDES}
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


def dip_hands():
    return {s: (Vector((sgn * 0.27, 0.0, DIP_Z + 0.02)), FWD, DOWN) for s, sgn in SIDES}


def on_dip_bars(poser, drop, lean, legs_fn):
    grips = dip_hands()
    wrists = {s: wrist_for(*grips[s]) for s, sgn in SIDES}
    sh = Vector((poser.head0["upperarm_l"].x, wrists["l"].y + 0.02, wrists["l"].z + drop))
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
    return on_dip_bars(poser, lerp(top, -0.02, e), lerp(12, 26, e), legs)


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
}
