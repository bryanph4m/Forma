import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { PoseRun } from "../pose";
import { assess } from "./breakdown";
import { cantCheck, classify, patternById, PATTERNS } from "./patterns";
import { profileMetrics, profileReps, rulesOf } from "./profile";
import { synthRun } from "./synth";
import { buildTrack, INDEX, JOINTS, type Joint, type Pt } from "./track";

test("every pattern is complete: unique ids, cues, filming tips, needed points", () => {
  expect(new Set(PATTERNS.map((p) => p.id)).size).toBe(PATTERNS.length);
  for (const p of PATTERNS) {
    expect(p.needs.length, p.id).toBeGreaterThan(0);
    expect(p.signal.adaptive, p.id).toBe(true);
    for (const m of p.metrics) expect(m.cue?.fault && m.cue.cue && m.cue.filming, `${p.id}.${m.id}`).toBeTruthy();
  }
});

test("Hevy titles map to the right pattern, and cardio, holds and unknowns to none", () => {
  const cases: [string, string | null][] = [
    ["Bicep Curl (Dumbbell)", "curl"], ["Hammer Curl (Dumbbell)", "curl"], ["Preacher Curl (Barbell)", "curlSupported"],
    ["Wrist Curl (Barbell)", null], ["Seated Leg Curl (Machine)", "legCurlSeated"], ["Lying Leg Curl (Machine)", "legCurlLying"],
    ["Lateral Raise (Dumbbell)", "lateralRaise"], ["Single Arm Lateral Raise (Cable)", "singleArmLateralRaise"], ["Front Raise (Dumbbell)", "frontRaise"],
    ["Lat Pulldown (Cable)", "pulldown"], ["Straight Arm Lat Pulldown (Cable)", "straightArmPulldown"], ["Pull Up", "pullUp"],
    ["Negative Pull Up", "negativePullUp"], ["Seated Cable Row - V Grip (Cable)", "rowSeated"], ["Bent Over Row (Barbell)", "rowBent"],
    ["Upright Row (Barbell)", "uprightRow"], ["Chest Supported Incline Row (Dumbbell)", "rowBent"], ["Bench Press (Dumbbell)", "horizontalPress"],
    ["Incline Bench Press (Barbell)", "horizontalPress"], ["Chest Press (Machine)", "pressSeated"], ["Push Up", "pushUp"],
    ["Shoulder Press (Dumbbell)", "verticalPress"], ["Standing Military Press (Barbell)", "verticalPress"], ["Triceps Pushdown", "tricepsPushdown"],
    ["Skullcrusher (Barbell)", "tricepsOverhead"], ["Triceps Dip", "dip"], ["Hip Thrust (Barbell)", "hipThrust"],
    ["Romanian Deadlift (Barbell)", "hingeTop"], ["Deadlift (Trap bar)", "hingeFloor"], ["Goblet Squat", "squat"],
    ["Front Squat", "squat"], ["Bulgarian Split Squat (Dumbbell)", "lunge"], ["Hanging Leg Raise", "legRaise"],
    ["Hanging Knee Raise", "kneeRaise"], ["Leg Extension (Machine)", "legExtension"], ["Plank", "plank"], ["Running", null],
    ["Jump Squat", null], ["Face Pull", "facePull"],
    ["Standing Calf Raise (Barbell)", "calfRaise"], ["Seated Calf Raise", "calfRaiseSeated"], ["Single Leg Standing Calf Raise", "calfRaiseSingle"],
    ["Calf Press (Machine)", "calfPress"], ["Shrug (Dumbbell)", "shrug"], ["Jump Shrug", null],
    ["Chest Fly (Dumbbell)", "flyLying"], ["Incline Chest Fly (Dumbbell)", "flyLying"], ["Butterfly (Pec Deck)", "flyStanding"],
    ["Cable Fly Crossovers", "flyStanding"], ["Seated Chest Flys (Cable)", "flyStanding"], ["Single Arm Cable Crossover", "singleArmCrossover"],
    ["Rear Delt Reverse Fly (Machine)", "reverseFly"], ["Rear Delt Reverse Fly (Dumbbell)", "reverseFlyBent"], ["Chest Supported Reverse Fly (Dumbbell)", "reverseFlyBent"],
    ["Dragonfly", "dragonFlag"],
  ];
  for (const [title, want] of cases) expect(classify(title), title).toBe(want);
});

test("Dec 22 fixes: titles that were judged by the wrong rules", () => {
  const cases: [string, string | null][] = [
    ["Pike Pushup", "pikePushUp"], ["One Arm Push Up", null], ["Inverted Row", "invertedRow"], ["Low Row (Suspension)", "invertedRow"], ["Seated Dip Machine", "dipMachine"],
    ["Upright Row (Cable)", "uprightRow"], ["Drag Curl", "dragCurl"], ["Overhead Curl (Cable)", "overheadCurl"], ["21s Bicep Curl", null], ["Deadlift High Pull", null],
    ["Lying Neck Curls", null], ["Lying Neck Curls (Weighted)", null], ["Lateral Leg Raises", "hipAbductionStanding"], ["Lateral Lunge", null], ["Lateral Squat", null],
    ["Cross Body Hammer Curl", null], ["Pinwheel Curl (Dumbbell)", null], ["Single Leg Extensions", "legExtension"], ["Standing Leg Curls", "legCurlStanding"],
    ["Single Leg Glute Bridge", "hipThrustSingle"], ["Single Leg Hip Thrust", "hipThrustSingle"], ["Single Leg Hip Thrust (Dumbbell)", "hipThrustSingle"],
    ["Single Leg Romanian Deadlift (Barbell)", "hingeTopSingle"], ["Single Leg Romanian Deadlift (Dumbbell)", "hingeTopSingle"],
    ["Bent Over Row (Smith Machine)", "rowBent"], ["Chest Press (Band)", "pressSeated"],
    // Look-alikes that must keep their pattern
    ["Bicep Curl (Suspension)", "curlSuspension"], ["Chest Fly (Suspension)", "flyStanding"], ["Seated Row (Machine)", "rowSeated"], ["Chest Dip", "dip"],
    ["Hanging Leg Raise", "legRaise"], ["Lunge (Dumbbell)", "lunge"], ["Seated Leg Curl (Machine)", "legCurlSeated"], ["Hip Thrust (Barbell)", "hipThrust"],
    ["Romanian Deadlift (Barbell)", "hingeTop"], ["Kettlebell Swing", "hingeTop"], ["Deadlift (Barbell)", "hingeFloor"], ["Hammer Curl (Dumbbell)", "curl"],
    ["Single Arm Curl (Cable)", "curl"], ["Chest Press (Machine)", "pressSeated"], ["Clap Push Ups", "pushUp"], ["Hanging Knee Raise", "kneeRaise"],
  ];
  for (const [title, want] of cases) expect(classify(title), title).toBe(want);
});

test("group A: Hevy titles an existing pattern fits", () => {
  const cases: [string, string][] = [
    ["Band Pullaparts", "reverseFly"], ["Dumbbell Squeeze Press", "horizontalPress"], ["Hex Press (Dumbbell)", "horizontalPress"],
    ["JM Press (Barbell)", "tricepsOverhead"], ["Vertical Traction (Machine)", "pulldown"],
    ["Walking Lunge", "lunge"], ["Walking Lunge (Dumbbell)", "lunge"], ["Walking Lunge (Sandbag)", "lunge"],
    ["Chest Supported Incline Row (Dumbbell)", "rowBent"], ["Chest Supported T Bar Row", "rowBent"],
  ];
  for (const [title, want] of cases) expect(classify(title), title).toBe(want);
  // Look-alikes that must not match: a walk is cardio, a chest-supported fly is bent-over, a plate squeeze isn't a bench press
  expect(cantCheck("Walking")).toMatch(/Cardio/);
  expect(classify("Chest Supported Reverse Fly (Dumbbell)")).toBe("reverseFlyBent"); // filmed from the front, not as a machine fly
  expect(classify("Plate Squeeze (Svend Press)")).toBe("frontPress"); // its own pattern, not the bench press
});

test("group E: every can't-check title has its reason, and no pattern", () => {
  const cases: [string, RegExp][] = [
    ["Running", /Cardio/], ["Farmers Walk", /carry/], ["Stretching", /Stretches/], ["Box Jump", /Jumps/], ["Power Clean", /Olympic/],
    ["Jump Shrug", /Olympic/], ["Russian Twist (Weighted)", /twisting/], ["Kettlebell Halo", /Circling/], ["Flutter Kicks", /alternating/],
    ["Seated Wrist Curl (Barbell)", /hand/], ["21s Bicep Curl", /Partial/], ["Deadlift High Pull", /Olympic/],
  ];
  for (const [title, why] of cases) {
    expect(cantCheck(title), title).toMatch(why);
    expect(classify(title), title).toBeNull();
  }
  for (const title of ["Walking Lunge", "Squat (Barbell)", "Bicep Curl (Dumbbell)", "Shrug (Barbell)", "Toe Touch"]) expect(cantCheck(title), title).toBeNull();
});

test("real clip: the squat pattern finds IMG_8490's 5 reps and flags only depth (they stopped above parallel)", () => {
  const run: PoseRun = JSON.parse(readFileSync("fixtures/squat/IMG_8490.lite.CPU.15fps.json", "utf8"));
  const p = patternById("squat")!;
  const t = buildTrack(run, undefined, p.view);
  const reps = profileReps(t, p);
  expect(reps).toHaveLength(5);
  const result = assess(profileMetrics(t, reps, p), rulesOf(p));
  for (const r of result.reps) {
    expect(r.status).toBe("fail");
    expect(r.findings.map((f) => f.metric)).toEqual(["depth"]);
  }
});

const FPS = 15, REP_S = 2, REPS = 5;
/** s: 0 at rest, 1 at the far end of the rep; on = the fault from rep 3. */
function phases(i: number) {
  const t = i / FPS - 1, rep = Math.floor(t / REP_S), inSet = t >= 0 && rep < REPS;
  return { s: inSet ? (1 - Math.cos((2 * Math.PI * (t - rep * REP_S)) / REP_S)) / 2 : 0, on: inSet && rep >= 2 };
}
const N = Math.round((REPS * REP_S + 2) * FPS);
function judge(id: string, run: PoseRun) {
  const p = patternById(id)!;
  const t = buildTrack(run, undefined, p.view);
  const reps = profileReps(t, p);
  return { reps, result: assess(profileMetrics(t, reps, p), rulesOf(p)) };
}

test("calf raise: full rises pass; half rises from rep 3 break down at rep 3", () => {
  const calf = (fault: boolean) => synthRun(N, (i) => {
    const { s, on } = phases(i);
    // Half rises (50%); a rep under 40% of the fullest rep isn't counted as a rep at all (adaptive threshold).
    const rise = (fault && on ? 0.03 : 0.06) * s; // shin is about 0.22 frame heights
    const up = (p: Pt) => ({ x: p.x, y: p.y + rise });
    return { heel: { x: 0.5, y: 0.05 + rise }, toe: { x: 0.62, y: 0.05 }, ankle: up({ x: 0.52, y: 0.08 }), knee: up({ x: 0.55, y: 0.3 }), hip: up({ x: 0.5, y: 0.52 }), shoulder: up({ x: 0.52, y: 0.82 }) } as Partial<Record<Joint, Pt>>;
  }, { fps: FPS });
  const clean = judge("calfRaise", calf(false));
  expect(clean.reps).toHaveLength(REPS);
  expect(clean.result.breakdownRep).toBeNull();
  const half = judge("calfRaise", calf(true));
  expect(half.result.breakdownRep).toBe(2);
  expect(half.result.reps[2].findings.map((f) => f.metric)).toContain("height");
});

/** A front-view run built joint by joint: both arms mirror each other around the body's centre. */
function frontRun(pose: (i: number) => Record<"L" | "R", Partial<Record<Joint, Pt>>>): PoseRun {
  const frames = Array.from({ length: N }, (_, i) => {
    const f = new Array(33 * 4).fill(0), p = pose(i);
    for (let k = 0; k < 33; k++) { f[k * 4] = 0.5; f[k * 4 + 1] = 0.3; }
    for (const side of ["L", "R"] as const)
      for (const j of JOINTS) {
        const q = p[side][j];
        if (!q) continue;
        const k = INDEX[side === "L" ? "left" : "right"][j] * 4;
        f[k] = q.x / (1920 / 1080); f[k + 1] = 1 - q.y; f[k + 3] = 0.95;
      }
    return f;
  });
  return { clip: "synthetic-front", fps: FPS, width: 1920, height: 1080, model: "lite", delegate: "CPU", ms: 0, frames };
}
const fly = (fault: boolean) => frontRun((i) => {
  const { s, on } = phases(i);
  const reach = (fault && on ? 0.25 : 0.42) * s; // how far each wrist travels out from over the shoulder
  const side = (dir: 1 | -1): Partial<Record<Joint, Pt>> => ({
    shoulder: { x: 0.9 + dir * 0.1, y: 0.7 }, hip: { x: 0.9 + dir * 0.08, y: 0.4 }, knee: { x: 0.9 + dir * 0.08, y: 0.22 }, ankle: { x: 0.9 + dir * 0.08, y: 0.05 },
    elbow: { x: 0.9 + dir * (0.12 + reach * 0.6), y: 0.82 - 0.06 * s }, wrist: { x: 0.9 + dir * (0.08 + reach), y: 0.92 - 0.1 * s },
  });
  return { L: side(1), R: side(-1) };
});

test("dumbbell fly (front view): full opening passes; short opening from rep 3 breaks down at rep 3", () => {
  const clean = judge("flyLying", fly(false));
  expect(clean.reps).toHaveLength(REPS);
  expect(clean.result.breakdownRep).toBeNull();
  const short = judge("flyLying", fly(true));
  expect(short.result.breakdownRep).toBe(2);
  expect(short.result.reps[2].findings.map((f) => f.metric)).toContain("open");
});
