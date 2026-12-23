import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { checkDraft, draftSchema, type Draft } from "../../convex/aiRules";
import type { PoseRun } from "../pose";
import { assess } from "./breakdown";
import { fromDraft } from "./patterns";
import { profileMetrics, profileReps, rulesOf } from "./profile";
import { buildTrack } from "./track";

const m = (o: Partial<Draft["metrics"][number]>): Draft["metrics"][number] => ({
  id: "depth", label: "Knee angle at the bottom", measure: "angle", points: ["hip", "knee", "ankle"], scale: null,
  read: "turn", min: null, max: 100, drift: 15, fault: "Didn't squat deep", you: "you don't squat deep", youDrift: "you stay higher at the bottom", cue: "Sit lower.", filming: "Film side-on.", ...o,
});
const squat: Draft = {
  supported: true, reason: "", name: "squat", view: "side",
  signal: { point: "hip", axis: "y", startsAt: "top", span: null },
  metrics: [m({}), m({ id: "torso", label: "Torso lean", measure: "lean", points: ["hip", "shoulder"], max: 55, drift: 10 })],
};

test("a drafted squat runs on the real clip: 5 reps, knee angle read at each bottom", () => {
  expect(draftSchema.parse(squat)).toEqual(squat);
  expect(checkDraft(squat)).toEqual([]);
  const p = fromDraft(squat);
  const run: PoseRun = JSON.parse(readFileSync("fixtures/squat/IMG_8490.lite.CPU.15fps.json", "utf8"));
  const t = buildTrack(run, undefined, p.view);
  const reps = profileReps(t, p);
  expect(reps).toHaveLength(5);
  const inputs = profileMetrics(t, reps, p);
  for (const r of inputs) expect(r.values.depth).toBeGreaterThan(40), expect(r.values.depth).toBeLessThan(70); // ~53° measured on this clip (Dec 20)
  expect(assess(inputs, rulesOf(p)).reps).toHaveLength(5);
});

test("drafts the engine can't run are rejected", () => {
  const bad = (d: Partial<Draft>) => checkDraft({ ...squat, ...d });
  expect(bad({ view: "front" })).not.toEqual([]); // side-only points on a front view
  expect(bad({ metrics: [] })).not.toEqual([]);
  expect(bad({ metrics: [m({ points: ["hip", "knee"] })] })).not.toEqual([]);
  expect(bad({ metrics: [m({ max: 400 })] })).not.toEqual([]);
  expect(bad({ metrics: [m({}), m({})] })).not.toEqual([]); // duplicate id
  expect(bad({ metrics: [m({ measure: "rise", points: ["heel"], read: "turn", scale: "shin" })] })).not.toEqual([]);
  expect(bad({ metrics: [m({ measure: "rise", points: ["heel"], read: "repMax", scale: "shin", max: null, min: 0.1, drift: -0.05 })] })).toEqual([]);
});
