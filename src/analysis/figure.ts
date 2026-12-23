// Test helper: stick figures from segment angles, for the synthetic pattern tests. Track space: frame heights,
// y up, the lifter facing +x. Limb angles are degrees from straight down, positive toward the way the
// lifter faces (side view) or away from the body's midline (front view). The torso is degrees from straight up.
import type { PoseRun } from "../pose";
import { synthRun } from "./synth";
import { INDEX, JOINTS, type Joint, type Pt } from "./track";

export const LEN = { torso: 0.3, thigh: 0.22, shin: 0.22, upperArm: 0.15, forearm: 0.14 };
const rad = (d: number) => (d * Math.PI) / 180;
const down = (a: number, l: number): Pt => ({ x: l * Math.sin(rad(a)), y: -l * Math.cos(rad(a)) });
const up = (a: number, l: number): Pt => ({ x: l * Math.sin(rad(a)), y: l * Math.cos(rad(a)) });
export const add = (p: Pt, q: Pt): Pt => ({ x: p.x + q.x, y: p.y + q.y });

export type Side = {
  hip: Pt; torso: number; thigh: number; shin: number; upperArm: number; forearm: number;
  /** Plantarflexion in degrees: 0 = foot square to the shin. */
  plantar?: number;
  /** Override where a joint ends up (e.g. hands fixed on a bar). */
  at?: Partial<Record<Joint, Pt>>;
};

/** A side-view figure. The foot points forward, square to the shin, turned by `plantar`. */
export function side(o: Side): Record<Joint, Pt> {
  const shoulder = add(o.hip, up(o.torso, LEN.torso));
  const knee = add(o.hip, down(o.thigh, LEN.thigh));
  const ankle = add(knee, down(o.shin, LEN.shin));
  const elbow = add(shoulder, down(o.upperArm, LEN.upperArm));
  const wrist = add(elbow, down(o.forearm, LEN.forearm));
  const foot = down(o.shin + 90 - (o.plantar ?? 0), 1); // the shin direction turned 90° toward the front
  const shinDir = down(o.shin, 1);
  const toe = { x: ankle.x + 0.11 * foot.x + 0.02 * shinDir.x, y: ankle.y + 0.11 * foot.y + 0.02 * shinDir.y };
  const heel = { x: ankle.x - 0.03 * foot.x + 0.03 * shinDir.x, y: ankle.y - 0.03 * foot.y + 0.03 * shinDir.y };
  return { shoulder, elbow, wrist, hip: o.hip, knee, ankle, heel, toe, ...o.at };
}

/** Elbow (or knee) for a two-link limb from a to c, bending to `bend` (+1 or -1) side. */
export function ik(a: Pt, c: Pt, l1: number, l2: number, bend: 1 | -1): Pt {
  const dx = c.x - a.x, dy = c.y - a.y, d = Math.min(Math.hypot(dx, dy), l1 + l2 - 1e-6);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const ux = dx / d, uy = dy / d;
  return { x: a.x + along * ux - bend * h * uy, y: a.y + along * uy + bend * h * ux };
}

export type Limb = { upper: number; lower: number };
export type Front = { hip: Pt; tilt?: number; arms: Limb | Record<"L" | "R", Limb>; legs?: Limb | Record<"L" | "R", Limb>; knees?: number };

/** A front-view figure, facing the camera: the person's left is +x. tilt leans the torso sideways (+ toward their left). */
export function front(o: Front): Record<"L" | "R", Record<Joint, Pt>> {
  const tilt = o.tilt ?? 0;
  const shoulderMid = add(o.hip, up(tilt, LEN.torso));
  const out = {} as Record<"L" | "R", Record<Joint, Pt>>;
  for (const [s, dir] of [["L", 1], ["R", -1]] as const) {
    const arm = "L" in o.arms ? o.arms[s] : o.arms, leg = o.legs ? ("L" in o.legs ? o.legs[s] : o.legs) : { upper: 4, lower: 2 };
    const across = { x: Math.cos(rad(tilt)), y: -Math.sin(rad(tilt)) };
    const shoulder = { x: shoulderMid.x + dir * 0.1 * across.x, y: shoulderMid.y + dir * 0.1 * across.y };
    const hip = { x: o.hip.x + dir * 0.07, y: o.hip.y };
    const mirror = (p: Pt): Pt => ({ x: dir * p.x, y: p.y });
    const elbow = add(shoulder, mirror(down(arm.upper, LEN.upperArm)));
    const wrist = add(elbow, mirror(down(arm.lower, LEN.forearm)));
    const knee = add(hip, mirror(down(leg.upper, o.knees ?? LEN.thigh)));
    const ankle = add(knee, mirror(down(leg.lower, LEN.shin)));
    out[s] = { shoulder, elbow, wrist, hip, knee, ankle, heel: add(ankle, { x: 0, y: -0.03 }), toe: add(ankle, { x: dir * 0.02, y: -0.04 }) };
  }
  return out;
}

export const FPS = 15, REP_S = 2, REPS = 5;
export const FRAMES = Math.round((REPS * REP_S + 2) * FPS);
/** Rep phase for frame i: s 0 at rest, 1 at the far end of the rep; u the time through the rep (0..1); on = from rep 3 (where faults start). */
export function phase(i: number) {
  const t = i / FPS - 1, rep = Math.floor(t / REP_S), inSet = t >= 0 && rep < REPS, u = inSet ? (t - rep * REP_S) / REP_S : 0;
  return { s: inSet ? (1 - Math.cos(2 * Math.PI * u)) / 2 : 0, u, on: inSet && rep >= 2 };
}
export const mix = (a: number, b: number, s: number) => a + (b - a) * s;

/** A side-view clip of 5 reps, the fault (if any) from rep 3. */
export const sideClip = (pose: (s: number, fault: boolean, u: number) => Record<Joint, Pt>, fault: boolean): PoseRun =>
  synthRun(FRAMES, (i) => { const { s, u, on } = phase(i); return pose(s, fault && on, u); }, { fps: FPS });

/** A side-view clip where the two sides differ: near faces the camera (the person's left), far is behind it. */
export function sidesClip(pose: (s: number, fault: boolean) => { near: Record<Joint, Pt>; far: Record<Joint, Pt> }, fault: boolean, farVis = 0.85): PoseRun {
  const aspect = 1920 / 1080;
  const frames = Array.from({ length: FRAMES }, (_, i) => {
    const { s, on } = phase(i), p = pose(s, fault && on);
    const f = new Array(33 * 4).fill(0);
    for (let k = 0; k < 33; k++) { f[k * 4] = p.near.shoulder.x / aspect; f[k * 4 + 1] = 1 - (p.near.shoulder.y + 0.1); }
    for (const [side, pts, vis] of [["left", p.near, 0.95], ["right", p.far, farVis]] as const)
      for (const j of JOINTS) {
        const k = INDEX[side][j] * 4;
        f[k] = pts[j].x / aspect; f[k + 1] = 1 - pts[j].y; f[k + 3] = vis;
      }
    return f;
  });
  return { clip: "synthetic-sides", fps: FPS, width: 1920, height: 1080, model: "lite", delegate: "CPU", ms: 0, frames };
}

/** A front-view clip, built joint by joint for both sides. */
export function frontClip(pose: (s: number, fault: boolean) => Record<"L" | "R", Record<Joint, Pt>>, fault: boolean): PoseRun {
  const aspect = 1920 / 1080;
  const frames = Array.from({ length: FRAMES }, (_, i) => {
    const { s, on } = phase(i), p = pose(s, fault && on);
    const f = new Array(33 * 4).fill(0);
    for (let k = 0; k < 33; k++) { f[k * 4] = p.L.shoulder.x / aspect; f[k * 4 + 1] = 1 - (p.L.shoulder.y + 0.1); }
    for (const side of ["L", "R"] as const)
      for (const j of JOINTS) {
        const k = INDEX[side === "L" ? "left" : "right"][j] * 4;
        f[k] = p[side][j].x / aspect; f[k + 1] = 1 - p[side][j].y; f[k + 3] = 0.95;
      }
    return f;
  });
  return { clip: "synthetic-front", fps: FPS, width: 1920, height: 1080, model: "lite", delegate: "CPU", ms: 0, frames };
}
