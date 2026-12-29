import { expect, test } from "vitest";
import { assess } from "./breakdown";
import { profileMetrics, profileReps, rulesOf } from "./profile";
import { SQUAT } from "./profiles";
import { synthRun } from "./synth";
import { buildTrack, type Joint, type Pt } from "./track";

const FPS = 15, REP_S = 2.4, LEAD_S = 1, REPS = 5;
type Fault = { fromRep: number; shallow?: boolean; barForward?: boolean; hipsFirst?: boolean };

/** A side-view squat in Track space. d: 0 standing → 1 bottom. Faults switch on from a given rep (0-based). */
function squat(fault?: Fault) {
  const n = Math.round((LEAD_S + REPS * REP_S + 1) * FPS);
  return buildTrack(
    synthRun(n, (i) => {
      const t = i / FPS - LEAD_S;
      const rep = Math.floor(t / REP_S), phase = (t - rep * REP_S) / REP_S;
      const inSet = t >= 0 && rep < REPS;
      const d = inSet ? (1 - Math.cos(2 * Math.PI * phase)) / 2 : 0;
      const on = (f?: boolean) => !!f && inSet && rep >= fault!.fromRep;
      const ascending = phase > 0.5;

      const knee = { x: 0.55 + 0.08 * d, y: 0.3 - 0.02 * d };
      const hip = { x: 0.5 - 0.12 * d, y: 0.52 - (on(fault?.shallow) ? 0.18 : 0.27) * d }; // bottom 0.25 vs 0.34
      const extra = on(fault?.hipsFirst) && ascending ? 35 * Math.sin(Math.PI * (1 - d)) : 0;
      const lean = ((45 * d + extra) * Math.PI) / 180;
      const shoulder = { x: hip.x + 0.3 * Math.sin(lean), y: hip.y + 0.3 * Math.cos(lean) };
      const wrist = { x: shoulder.x - 0.04 + (on(fault?.barForward) ? 0.06 * d : 0), y: shoulder.y + 0.01 };
      const p: Partial<Record<Joint, Pt>> = { knee, hip, shoulder, wrist, elbow: { x: shoulder.x - 0.05, y: shoulder.y - 0.1 } };
      return p;
    }, { fps: FPS }),
  );
}

const run = (fault?: Fault) => {
  const t = squat(fault);
  const reps = profileReps(t, SQUAT);
  const inputs = profileMetrics(t, reps, SQUAT);
  return { reps, inputs, result: assess(inputs, rulesOf(SQUAT)) };
};

test("clean deep squats pass every metric", () => {
  const { reps, inputs, result } = run();
  expect(reps).toHaveLength(REPS);
  for (const r of inputs) {
    expect(r.confidence).toBe(1);
    expect(r.values.depth!).toBeLessThan(0);
    expect(Math.abs(r.values.torsoLean! - 45)).toBeLessThan(1); // 15 fps samples land beside the exact bottom
    expect(r.values.hipsLead!).toBeLessThan(1.3);
    expect(r.values.barOverMidfoot!).toBeLessThan(0.15);
  }
  expect(result.reps.every((r) => r.status === "pass")).toBe(true);
  expect(result.breakdownRep).toBeNull();
});

test("stopping high from rep 3 is measured but not judged while depth is paused", () => {
  const { inputs, result } = run({ fromRep: 2, shallow: true });
  expect(inputs[1].values.depth!).toBeLessThan(0);
  expect(inputs[2].values.depth!).toBeGreaterThan(0);
  expect(result.breakdownRep).toBeNull();
  // The rule itself still works, for when real clips bring it back.
  const judged = assess(inputs, rulesOf(SQUAT), { includeExperimental: true });
  expect(judged.breakdownRep).toBe(2);
  expect(judged.reps[2].findings.map((f) => f.metric)).toContain("depth");
});

test("hips rising first from rep 3 breaks down at rep 3", () => {
  const { inputs, result } = run({ fromRep: 2, hipsFirst: true });
  expect(inputs[2].values.hipsLead!).toBeGreaterThan(1.3);
  expect(result.breakdownRep).toBe(2);
  expect(result.reps[2].findings.map((f) => f.metric)).toContain("hipsLead");
});

test("bar drifting forward from rep 3 breaks down at rep 3", () => {
  const { result } = run({ fromRep: 2, barForward: true });
  expect(result.breakdownRep).toBe(2);
  expect(result.reps[2].findings.map((f) => f.metric)).toContain("barOverMidfoot");
});
