import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { PoseRun } from "../pose";
import { assess } from "./breakdown";
import { classify, patternById, PATTERNS } from "./patterns";
import { profileMetrics, profileReps, rulesOf } from "./profile";
import { buildTrack } from "./track";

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
    ["Lateral Raise (Dumbbell)", "lateralRaise"], ["Single Arm Lateral Raise (Cable)", null], ["Front Raise (Dumbbell)", "frontRaise"],
    ["Lat Pulldown (Cable)", "pulldown"], ["Straight Arm Lat Pulldown (Cable)", "straightArmPulldown"], ["Pull Up", "pullUp"],
    ["Negative Pull Up", null], ["Seated Cable Row - V Grip (Cable)", "rowSeated"], ["Bent Over Row (Barbell)", "rowBent"],
    ["Upright Row (Barbell)", null], ["Chest Supported Incline Row (Dumbbell)", null], ["Bench Press (Dumbbell)", "horizontalPress"],
    ["Incline Bench Press (Barbell)", "horizontalPress"], ["Chest Press (Machine)", "pressSeated"], ["Push Up", "pushUp"],
    ["Shoulder Press (Dumbbell)", "verticalPress"], ["Standing Military Press (Barbell)", "verticalPress"], ["Triceps Pushdown", "tricepsPushdown"],
    ["Skullcrusher (Barbell)", "tricepsOverhead"], ["Triceps Dip", "dip"], ["Hip Thrust (Barbell)", "hipThrust"],
    ["Romanian Deadlift (Barbell)", "hingeTop"], ["Deadlift (Trap bar)", "hingeFloor"], ["Goblet Squat", "squat"],
    ["Front Squat", "squat"], ["Bulgarian Split Squat (Dumbbell)", "lunge"], ["Hanging Leg Raise", "legRaise"],
    ["Hanging Knee Raise", "kneeRaise"], ["Leg Extension (Machine)", "legExtension"], ["Plank", null], ["Running", null],
    ["Jump Squat", null], ["Face Pull", null],
  ];
  for (const [title, want] of cases) expect(classify(title), title).toBe(want);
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
