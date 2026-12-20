import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { PoseRun } from "../pose";
import { assess } from "./breakdown";
import { cameraCheck } from "./camera";
import { elevation } from "./geometry";
import { cameraSetup, profileMetrics, profileReps, rulesOf } from "./profile";
import { PROFILES, SQUAT } from "./profiles";
import type { Lift } from "./segment";
import { buildTrack, INDEX } from "./track";

// Real clips saved from the Pose check screen. Rep counts move to labels.csv once clips are labeled per rep.
const CLIPS: { file: string; lift: Lift; reps: number }[] = [
  { file: "squat/IMG_8490.lite.GPU.15fps.json", lift: "squat", reps: 5 },
  { file: "squat/IMG_8490.lite.CPU.15fps.json", lift: "squat", reps: 5 },
  { file: "squat/IMG_8490.full.CPU.30fps.json", lift: "squat", reps: 5 },
];

const load = (file: string): PoseRun => JSON.parse(readFileSync(`fixtures/${file}`, "utf8"));

for (const clip of CLIPS)
  test(`${clip.file}: ${clip.reps} reps`, () => {
    expect(profileReps(buildTrack(load(clip.file)), PROFILES[clip.lift])).toHaveLength(clip.reps);
  });

test("IMG_8490: above parallel on every rep, but feet cut off so no rep can be assessed", () => {
  // Bryan, Dec 19: these squats stopped above parallel. The toes sit below the frame edge.
  for (const file of ["squat/IMG_8490.lite.CPU.15fps.json", "squat/IMG_8490.lite.GPU.15fps.json"]) {
    const t = buildTrack(load(file));
    const inputs = profileMetrics(t, profileReps(t, SQUAT), SQUAT);
    expect(inputs).toHaveLength(5);
    for (const r of inputs) expect(r.values.depth!).toBeGreaterThan(0);
    expect(assess(inputs, rulesOf(SQUAT)).reps.every((r) => r.status === "cant_assess")).toBe(true);
  }
});

test("IMG_8490 camera check: side view is fine, feet are cut off", () => {
  const r = cameraCheck(load("squat/IMG_8490.lite.CPU.15fps.json"), cameraSetup(SQUAT));
  expect(r.problems.map((p) => p.code)).toEqual(["not_visible"]);
  expect(r.problems[0].message).toMatch(/feet/);
});

test("smoothing keeps squat bottoms within 1° of the raw landmarks", () => {
  const run = load("squat/IMG_8490.lite.GPU.15fps.json");
  const t = buildTrack(run);
  const aspect = run.width / run.height;
  const { hip, knee } = INDEX[t.side];
  const raw = (f: number[], i: number) => ({ x: f[i * 4] * aspect, y: 1 - f[i * 4 + 1] });
  const rawThigh = run.frames.map((f) => elevation(raw(f!, knee), raw(f!, hip)));
  const med3 = (i: number) => [rawThigh[i - 1], rawThigh[i], rawThigh[i + 1]].sort((a, b) => a - b)[1];
  const thigh = (i: number) => elevation(t.pts.knee[i]!, t.pts.hip[i]!);
  const near = (r: number) => [-2, -1, 0, 1, 2].map((d) => r + d);
  for (const r of profileReps(t, SQUAT)) {
    const smoothed = Math.min(...near(r.turn).map(thigh));
    const rawBottom = Math.min(...near(r.turn).map(med3)); // median of 3 so one noisy frame can't set it
    expect(Math.abs(smoothed - rawBottom)).toBeLessThan(1);
  }
});
