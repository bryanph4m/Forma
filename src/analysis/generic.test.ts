import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { PoseRun } from "../pose";
import { analyzeGeneric, buildReference, deviationText, detectSignal, genericReps, phaseWords, type Reference } from "./generic";
import { synthRun } from "./synth";
import { buildTrack, type Joint, type Pt } from "./track";

const FPS = 15, REP_S = 2.4, LEAD_S = 1;

/** A side-view squat-like set with an optional fault from rep 3: stopping high or elbows bending. */
function squatSet(reps: number, fault: "shallow" | "elbows" | "noLockout" | null = null) {
  return synthRun(Math.round((LEAD_S + reps * REP_S + 1) * FPS), (i) => {
    const t = i / FPS - LEAD_S, rep = Math.floor(t / REP_S), phase = (t - rep * REP_S) / REP_S;
    const inSet = t >= 0 && rep < reps, on = inSet && rep >= 2;
    const full = inSet ? (1 - Math.cos(2 * Math.PI * phase)) / 2 : 0;
    const d = on && fault === "noLockout" ? 0.35 + 0.65 * full : full; // never stands fully up between reps
    const depth = on && fault === "shallow" ? 0.16 : 0.27;
    const hip = { x: 0.5 - 0.12 * d, y: 0.52 - depth * d };
    const lean = (45 * d * Math.PI) / 180;
    const shoulder = { x: hip.x + 0.3 * Math.sin(lean), y: hip.y + 0.3 * Math.cos(lean) };
    const bend = on && fault === "elbows" ? 0.08 * d : 0;
    const p: Partial<Record<Joint, Pt>> = {
      knee: { x: 0.55 + 0.08 * d, y: 0.3 - 0.02 * d },
      hip,
      shoulder,
      elbow: { x: shoulder.x - 0.05, y: shoulder.y - 0.1 },
      wrist: { x: shoulder.x - 0.04 + bend, y: shoulder.y + 0.01 - bend },
    };
    return p;
  }, { fps: FPS });
}

const reference = (): Reference => {
  const r = buildReference(buildTrack(squatSet(3)));
  if ("error" in r) throw new Error(r.error);
  return r;
};

test("finds the rep signal on its own, and where reps start", () => {
  const s = detectSignal(buildTrack(squatSet(3)))!;
  expect(s.axis).toBe("y");
  expect(s.startsAt).toBe("top");
  expect(genericReps(buildTrack(squatSet(5)), s)).toHaveLength(5);
});

test("a clean set matches its reference", () => {
  const { reps, result } = analyzeGeneric(buildTrack(squatSet(5)), reference());
  expect(reps).toHaveLength(5);
  expect(result.breakdownRep).toBeNull();
  expect(result.reps.every((r) => r.status === "pass")).toBe(true);
});

test("stopping high from rep 3 breaks down at rep 3, on a knee or hip angle near the bottom", () => {
  const ref = reference();
  const { inputs, result } = analyzeGeneric(buildTrack(squatSet(5, "shallow")), ref);
  expect(result.breakdownRep).toBe(2);
  const f = result.reps[2].findings.find((x) => x.metric === "dev:knee" || x.metric === "dev:hip")!;
  expect(f).toBeDefined();
  const id = f.metric.slice(4);
  const text = deviationText(ref, id, f.value, inputs[2].values[`at:${id}`]!);
  expect(text).toMatch(/straighter than your reference, at the bottom/);
});

test("elbows bending from rep 3 is caught as an elbow deviation", () => {
  const { result } = analyzeGeneric(buildTrack(squatSet(5, "elbows")), reference());
  expect(result.breakdownRep).toBe(2);
  expect(result.reps[2].findings.map((f) => f.metric)).toContain("dev:elbow");
});

test("a reference needs repeated reps", () => {
  const still = buildReference(buildTrack(synthRun(45, () => ({}))));
  expect("error" in still && still.error).toMatch(/couldn't find repeated reps/);
});

test("phase words follow where the rep starts", () => {
  expect(phaseWords(0.25, "top")).toBe("on the way down");
  expect(phaseWords(0.5, "bottom")).toBe("at the top");
  expect(phaseWords(0.75, "bottom")).toBe("on the way down");
});

test("real clip: IMG_8490 as its own reference finds the same 5 reps and judges them all alike", () => {
  const run: PoseRun = JSON.parse(readFileSync("fixtures/squat/IMG_8490.lite.CPU.15fps.json", "utf8"));
  const t = buildTrack(run);
  const ref = buildReference(t);
  if ("error" in ref) throw new Error(ref.error);
  expect(ref.reps).toBe(5);
  const { result } = analyzeGeneric(t, ref);
  expect(result.reps.filter((r) => r.status === "fail")).toHaveLength(0);
});

test("timing slack doesn't hide a missing lockout", () => {
  const { result } = analyzeGeneric(buildTrack(squatSet(5, "noLockout")), reference());
  expect(result.breakdownRep).not.toBeNull();
  expect(result.breakdownRep!).toBeLessThanOrEqual(2);
  expect(result.reps[3].status).toBe("fail");
});
