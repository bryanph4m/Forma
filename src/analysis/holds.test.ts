import { expect, test } from "vitest";
import { analyze } from "./analyze";
import { add, FPS, front, LEN, side } from "./figure";
import { classify, patternById } from "./patterns";
import { summarize } from "./summary";
import { synthRun } from "./synth";
import { INDEX, JOINTS, type Joint, type Pt } from "./track";
import type { PoseRun } from "../pose";

// Group D (Dec 22): timed holds. 1 s getting into position, about 10 s held; the fault breaks the shape 6 s in.

type Pose = Record<Joint, Pt>;
const N = 12 * FPS, IN = 1, BREAK = 6;
const joints = (o: Omit<Pose, "heel" | "toe">): Pose => ({ ...o, heel: add(o.ankle, { x: -0.03, y: -0.02 }), toe: add(o.ankle, { x: 0.09, y: -0.03 }) });
const rad = (d: number) => (d * Math.PI) / 180;
/** A body from the shoulder toward the feet at angle a (degrees: 0 points -x, + rotates the feet up); dHip bends it at the hips, feet fixed. */
function line(shoulder: Pt, a: number, dHip = 0): Pose {
  const d = { x: -Math.cos(rad(a)), y: Math.sin(rad(a)) };
  const ankle = add(shoulder, { x: d.x * (LEN.torso + 0.44), y: d.y * (LEN.torso + 0.44) });
  const hip = add(shoulder, { x: d.x * LEN.torso, y: d.y * LEN.torso + dHip });
  return joints({ shoulder, hip, knee: { x: (hip.x + ankle.x) / 2, y: (hip.y + ankle.y) / 2 }, ankle, elbow: add(shoulder, { x: 0.02, y: -0.14 }), wrist: add(shoulder, { x: 0.12, y: -0.15 }) });
}
const STANDING = side({ hip: { x: 0.5, y: 0.52 }, torso: 0, thigh: 0, shin: 0, upperArm: 5, forearm: 5 });
const clip = (pose: (held: boolean, broken: boolean) => Pose, fault: boolean): PoseRun =>
  synthRun(N, (i) => { const t = i / FPS; return t < IN ? STANDING : pose(true, fault && t >= BREAK); }, { fps: FPS });

function frontHold(pose: (broken: boolean) => Record<"L" | "R", Pose>, fault: boolean): PoseRun {
  const aspect = 1920 / 1080;
  return { clip: "front", fps: FPS, width: 1920, height: 1080, model: "lite", delegate: "CPU", ms: 0, frames: Array.from({ length: N }, (_, i) => {
    const t = i / FPS, p = t < IN ? front({ hip: { x: 0.9, y: 0.45 }, arms: { upper: 5, lower: 5 } }) : pose(fault && t >= BREAK);
    const f = new Array(33 * 4).fill(0);
    for (let k = 0; k < 33; k++) { f[k * 4] = p.L.shoulder.x / aspect; f[k * 4 + 1] = 1 - (p.L.shoulder.y + 0.1); }
    for (const s of ["L", "R"] as const) for (const j of JOINTS) { const k = INDEX[s === "L" ? "left" : "right"][j] * 4; f[k] = p[s][j].x / aspect; f[k + 1] = 1 - p[s][j].y; f[k + 3] = 0.95; }
    return f;
  }) };
}

type Case = { id: string; titles: string[]; metric: string; run: (fault: boolean) => PoseRun };
const CASES: Case[] = [
  { id: "plank", titles: ["Plank"], metric: "bodyLine", run: (f) => clip((_, b) => line({ x: 0.85, y: 0.25 }, -12, b ? -0.09 : 0), f) },
  { id: "reversePlank", titles: ["Reverse Plank"], metric: "bodyLine", run: (f) => clip((_, b) => line({ x: 0.85, y: 0.3 }, -20, b ? -0.09 : 0), f) },
  { id: "sidePlank", titles: ["Side Plank"], metric: "bodyLine", run: (f) => frontHold((b) => {
    const body = (dy: number) => line({ x: 1.2, y: 0.42 + dy }, -25, b ? -0.09 : 0);
    return { L: body(0.02), R: body(-0.02) };
  }, f) },
  { id: "wallSit", titles: ["Wall Sit"], metric: "depth", run: (f) => clip((_, b) => side({ hip: { x: 0.5, y: b ? 0.4 : 0.3 }, torso: 0, thigh: b ? 45 : 85, shin: b ? -20 : 0, upperArm: 5, forearm: 5 }), f) },
  { id: "deadHang", titles: ["Dead Hang"], metric: "arms", run: (f) => clip((_, b) => side({ hip: { x: 0.5, y: 0.3 }, torso: 0, thigh: 0, shin: 0, upperArm: 175, forearm: b ? 120 : 175 }), f) },
  { id: "lSit", titles: ["L-Sit Hold"], metric: "legsUp", run: (f) => clip((_, b) => side({ hip: { x: 0.5, y: 0.3 }, torso: 0, thigh: b ? 60 : 90, shin: b ? 60 : 90, upperArm: 0, forearm: 0 }), f) },
  { id: "frontLever", titles: ["Front Lever Hold"], metric: "level", run: (f) => clip((_, b) => {
    const p = line({ x: 0.3, y: 0.75 }, b ? 200 : 180); // body out toward +x, level; feet dropping when broken
    return { ...p, elbow: { x: 0.3, y: 0.85 }, wrist: { x: 0.35, y: 0.93 } };
  }, f) },
  { id: "handstand", titles: ["Handstand Hold"], metric: "vertical", run: (f) => clip((_, b) => line({ x: 0.6, y: 0.25 }, b ? 120 : 92), f) },
  { id: "hollowRock", titles: ["Hollow Rock"], metric: "legsUp", run: (f) => clip((_, b) => {
    const hip = { x: 0.6, y: 0.1 };
    return joints({ hip, shoulder: add(hip, { x: 0.29, y: 0.07 }), elbow: add(hip, { x: 0.43, y: 0.1 }), wrist: add(hip, { x: 0.56, y: 0.13 }), knee: add(hip, { x: -0.22, y: b ? 0 : 0.05 }), ankle: add(hip, { x: -0.43, y: b ? 0.0 : 0.1 }) });
  }, f) },
  { id: "superman", titles: ["Superman"], metric: "chestUp", run: (f) => clip((_, b) => {
    const hip = { x: 0.6, y: 0.08 };
    return joints({ hip, shoulder: add(hip, { x: 0.29, y: b ? 0.0 : 0.07 }), elbow: add(hip, { x: 0.43, y: 0.08 }), wrist: add(hip, { x: 0.56, y: 0.1 }), knee: add(hip, { x: -0.22, y: 0.03 }), ankle: add(hip, { x: -0.43, y: 0.05 }) });
  }, f) },
];

for (const c of CASES)
  test(`${c.id}: a good hold passes; a break 6 s in is caught, with the time held`, () => {
    for (const t of c.titles) expect(classify(t), t).toBe(c.id);
    const judge = { profile: patternById(c.id)!, reference: null };
    const good = analyze(c.run(false), judge);
    expect(good.reps, "the hold is found").toHaveLength(1);
    expect(good.stored[0].findings.map((f) => f.metric).join("+") || good.stored[0].status).toBe("pass");
    expect(good.stored[0].values.held!).toBeGreaterThan(9);
    const bad = analyze(c.run(true), judge);
    expect(bad.stored[0].status).toBe("fail");
    expect(bad.stored[0].findings.map((f) => f.metric)).toContain(c.metric);
    expect(bad.stored[0].values.good!).toBeGreaterThan(4);
    expect(bad.stored[0].values.good!).toBeLessThan(6);
  });

test("hold sentences say how long, and when and how the hold broke", () => {
  const judge = { profile: patternById("plank")!, reference: null };
  const good = analyze(CASES[0].run(false), judge), bad = analyze(CASES[0].run(true), judge);
  expect(summarize(good.stored, judge).headline).toMatch(/^You held a straight plank for 1[01] s\.$/);
  expect(summarize(bad.stored, judge).headline).toMatch(/^You held a straight plank for 5 s\. From 5 s, your hips sag or pike\.$/);
  expect(summarize(bad.stored, judge).fix).toMatch(/straight line/);
  expect(summarize([], judge).headline).toBe("Forma couldn't find a straight plank in this video.");
});

test("a clip with no hold in it finds none", () => {
  const judge = { profile: patternById("plank")!, reference: null };
  expect(analyze(synthRun(N, () => STANDING, { fps: FPS }), judge).reps).toEqual([]);
});
