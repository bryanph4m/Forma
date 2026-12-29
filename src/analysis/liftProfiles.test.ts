import { expect, test } from "vitest";
import { assess } from "./breakdown";
import { cameraCheck } from "./camera";
import { cameraSetup, point, profileMetrics, profileReps, rulesOf, type Profile } from "./profile";
import { BENCH, DEADLIFT, SQUAT } from "./profiles";
import { STAND, synthRun } from "./synth";
import { buildTrack, type Joint, type Pt } from "./track";

const FPS = 15, REP_S = 2.4, LEAD_S = 1, REPS = 5;
const lerp = (a: Pt, b: Pt, s: number) => ({ x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s });

/** s: 0 at rest, 1 at the far end of the rep; fault true from rep 3 on. */
function set(pose: (s: number, fault: boolean, ascending: boolean) => Partial<Record<Joint, Pt>>, faultFrom = 99) {
  return synthRun(Math.round((LEAD_S + REPS * REP_S + 1) * FPS), (i) => {
    const t = i / FPS - LEAD_S, rep = Math.floor(t / REP_S), phase = (t - rep * REP_S) / REP_S;
    const inSet = t >= 0 && rep < REPS;
    const s = inSet ? (1 - Math.cos(2 * Math.PI * phase)) / 2 : 0;
    return pose(s, inSet && rep >= faultFrom, phase > 0.5);
  }, { fps: FPS });
}

function run(p: Profile, synth: ReturnType<typeof set>) {
  const t = buildTrack(synth, undefined, p.view);
  const reps = profileReps(t, p);
  const inputs = profileMetrics(t, reps, p);
  return { reps, inputs, result: assess(inputs, rulesOf(p)) };
}

// ---------- Bench: lying with the feet to the right; s = 1 is the bar on the chest ----------

const BENCH_FIXED = { hip: { x: 0.8, y: 0.4 }, knee: { x: 1.0, y: 0.3 }, ankle: { x: 1.05, y: 0.1 }, heel: { x: 1.0, y: 0.08 }, toe: { x: 1.12, y: 0.08 } };
const bench = (fault: "soft" | "hips" | null = null, faultFrom = 2) =>
  set((s, on, up) => {
    const top = { elbow: { x: 0.5, y: 0.52 }, wrist: { x: 0.5, y: 0.64 } };
    const soft = on && fault === "soft" ? { elbow: { x: 0.45, y: 0.52 }, wrist: { x: 0.5, y: 0.6 } } : top; // bent at the top
    const bottom = { elbow: { x: 0.42, y: 0.4 }, wrist: { x: 0.53, y: 0.44 } };
    const hipRise = on && fault === "hips" && up ? 0.03 * (1 - s) : 0;
    return {
      ...BENCH_FIXED,
      hip: { x: 0.8, y: 0.4 + hipRise },
      shoulder: { x: 0.5, y: 0.4 },
      elbow: lerp(soft.elbow, bottom.elbow, s),
      wrist: lerp(soft.wrist, bottom.wrist, s),
    };
  }, faultFrom);

test("bench: a clean set passes every metric", () => {
  const { reps, result } = run(BENCH, bench());
  expect(reps).toHaveLength(REPS);
  expect(result.reps.map((r) => r.status)).toEqual(Array(REPS).fill("pass"));
});

test("bench: soft lockout from rep 3 breaks down at rep 3", () => {
  const { result } = run(BENCH, bench("soft"));
  expect(result.breakdownRep).toBe(2);
  expect(result.reps[2].findings.map((f) => f.metric)).toContain("lockout");
});

test("bench: a soft lockout on every rep isn't flagged while the fixed limit is paused", () => {
  const { inputs, result } = run(BENCH, bench("soft", 0));
  expect(inputs[1].values.lockout!).toBeLessThan(165);
  expect(result.breakdownRep).toBeNull();
});

test("bench: hips off the bench from rep 3 breaks down at rep 3", () => {
  const { result } = run(BENCH, bench("hips"));
  expect(result.breakdownRep).toBe(2);
  expect(result.reps[2].findings.map((f) => f.metric)).toContain("hipsOffBench");
});

// ---------- Deadlift: rests on the floor; s = 1 is lockout ----------

const DL_TOP = { hip: { x: 0.5, y: 0.52 }, shoulder: { x: 0.5, y: 0.82 }, knee: { x: 0.52, y: 0.3 }, wrist: { x: 0.52, y: 0.5 }, elbow: { x: 0.51, y: 0.66 } };
const DL_BOTTOM = { hip: { x: 0.4, y: 0.34 }, shoulder: { x: 0.62, y: 0.56 }, knee: { x: 0.6, y: 0.26 }, wrist: { x: 0.6, y: 0.2 }, elbow: { x: 0.6, y: 0.38 } };
const deadlift = (fault: "soft" | "hips" | null = null) =>
  set((rest, on) => {
    const s = rest; // 0 = on the floor, 1 = locked out
    const top = on && fault === "soft" ? { ...DL_TOP, shoulder: { x: 0.58, y: 0.8 } } : DL_TOP; // shoulders forward at the top
    const p = Object.fromEntries((Object.keys(DL_TOP) as (keyof typeof DL_TOP)[]).map((j) => [j, lerp(DL_BOTTOM[j], top[j], s)]));
    if (on && fault === "hips") {
      // Hips rise fast off the floor while the shoulders stay low: the torso tips over.
      p.hip = { x: lerp(DL_BOTTOM.hip, top.hip, s).x, y: lerp(DL_BOTTOM.hip, top.hip, Math.min(1, 3 * s)).y };
      p.shoulder = { x: lerp(DL_BOTTOM.shoulder, top.shoulder, s).x, y: lerp(DL_BOTTOM.shoulder, top.shoulder, Math.max(0, (s - 0.3) / 0.7)).y };
    }
    return { ...p, ankle: STAND.ankle, heel: STAND.heel, toe: STAND.toe };
  }, 2);

test("deadlift: a clean set passes every metric", () => {
  const { reps, result, inputs } = run(DEADLIFT, deadlift());
  expect(reps).toHaveLength(REPS);
  expect(result.reps.map((r) => r.status), JSON.stringify(inputs[0].values)).toEqual(Array(REPS).fill("pass"));
});

test("deadlift: soft lockout from rep 3 breaks down at rep 3", () => {
  const { result } = run(DEADLIFT, deadlift("soft"));
  expect(result.breakdownRep).toBe(2);
  expect(result.reps[2].findings.map((f) => f.metric)).toContain("lockoutHip");
});

test("deadlift: hips shooting up from rep 3 breaks down at rep 3", () => {
  const { result } = run(DEADLIFT, deadlift("hips"));
  expect(result.breakdownRep).toBe(2);
  expect(result.reps[2].findings.map((f) => f.metric)).toContain("hipsShootUp");
});

// ---------- Front view ----------

test("front view: no mirroring, both sides tracked, midpoints resolve", () => {
  const t = buildTrack(synthRun(30, () => ({}), { facingLeft: true, otherSideVis: 0.9 }), undefined, "front");
  expect(t.mirrored).toBe(false);
  expect(t.sides.left.pts.hip[5]).not.toBeNull();
  expect(t.sides.right.pts.hip[5]).not.toBeNull();
  expect(point(t, "midHip", 5)).not.toBeNull();
});

test("front view camera check rejects a side-on clip, side view accepts it", () => {
  const side = synthRun(30, () => ({}), { otherSideVis: 0.9 });
  expect(cameraCheck(side, { view: "front", joints: ["ankle", "wrist"] }).problems.map((p) => p.code)).toContain("not_front");
  expect(cameraCheck(side, cameraSetup(SQUAT)).ok).toBe(true);
});

