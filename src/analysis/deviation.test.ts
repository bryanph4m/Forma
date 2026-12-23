import { expect, test } from "vitest";
import type { Finding } from "./breakdown";
import { deviation, faultFrame, type Drawing } from "./deviation";
import { buildReference, SAMPLES } from "./generic";
import { angleAt, elevation, lean } from "./geometry";
import { point, type MetricDef, type Profile } from "./profile";
import type { Rep } from "./segment";
import { synthRun } from "./synth";
import { buildTrack, INDEX, JOINTS, type Joint, type Pt, type Track } from "./track";

// One squat-like rep, 31 frames: the hips sink and move back, the torso leans, the wrist drifts forward, the heel lifts.
const N = 31, REP: Rep = { start: 0, turn: 15, end: 30, concentricS: 1 };
const s = (i: number) => (1 - Math.cos((2 * Math.PI * i) / (N - 1))) / 2;
function squatRun(facingLeft = false, vis?: (i: number, j: Joint) => number) {
  return synthRun(N, (i) => {
    const hip = { x: 0.5 - 0.1 * s(i), y: 0.52 - 0.2 * s(i) };
    const lean = (35 * s(i) * Math.PI) / 180;
    const shoulder = { x: hip.x + 0.3 * Math.sin(lean), y: hip.y + 0.3 * Math.cos(lean) };
    return { hip, shoulder, elbow: { x: shoulder.x + 0.03, y: shoulder.y - 0.12 }, wrist: { x: 0.56 + 0.06 * s(i), y: shoulder.y - 0.05 }, heel: { x: 0.5, y: 0.05 + 0.02 * s(i) } };
  }, { fps: 15, facingLeft, vis });
}

const profileWith = (m: Omit<MetricDef, "label" | "unit"> & Partial<MetricDef>, view: Profile["view"] = "side"): Profile => ({
  id: "test", hevyTitle: "", view, signal: { point: "hip", axis: "y", startsAt: "top" }, needs: [], setup: "", cantSee: "",
  metrics: [{ label: "test", unit: "°", ...m }],
});
const lim = (metric: string, bound: number, value = 0): Finding => ({ metric, value, reason: "limit", bound, baseline: null, baselineRep: null });

/** Back from video coordinates to Track space, to check the geometry there. */
const toTrack = (t: Track, p: Pt): Pt => ({ x: (t.mirrored ? 1 - p.x : p.x) * t.aspect, y: 1 - p.y });

/** Draw on a right-facing and a left-facing copy of the same lifter: the left one must be the mirror image. */
function both(metric: Omit<MetricDef, "label" | "unit">, f: Finding) {
  const judge = { profile: profileWith(metric), reference: null };
  const [right, left] = [false, true].map((facingLeft) => {
    const t = buildTrack(squatRun(facingLeft));
    return { t, d: deviation(t, REP, judge, f, {})! };
  });
  expect(right.t.mirrored).toBe(false);
  expect(left.t.mirrored).toBe(true);
  expect(left.d.frame).toBe(right.d.frame);
  const flat = (d: Drawing) => [...d.you, ...d.target, ...d.arrows].flat();
  flat(left.d).forEach((p, k) => {
    expect(p.x).toBeCloseTo(1 - flat(right.d)[k].x, 6);
    expect(p.y).toBeCloseTo(flat(right.d)[k].y, 6);
  });
  return right;
}

test("angle: the segment that moves (the thigh) turns about the joint to the limit", () => {
  const KNEE = { kind: "angle" as const, a: "hip" as const, b: "knee" as const, c: "ankle" as const };
  const { t, d } = both({ id: "k", measure: KNEE, at: "turn", rule: { min: 150 } }, lim("k", 150));
  expect(d.kind).toBe("rotate");
  expect(d.frame).toBe(REP.turn);
  const [pivot, end] = d.you[0].map((p) => toTrack(t, p)), to = toTrack(t, d.target[0][1]);
  expect(end.x).toBeCloseTo(point(t, "hip", d.frame)!.x, 6); // the thigh, not the shin
  expect(angleAt(to, pivot, point(t, "ankle", d.frame)!)).toBeCloseTo(150, 4);
  expect(Math.hypot(to.x - pivot.x, to.y - pivot.y)).toBeCloseTo(Math.hypot(end.x - pivot.x, end.y - pivot.y), 6);
  expect(d.targetLabel).toBe("Target");
});

test("elevation and lean: the segment turns about its from point", () => {
  const thigh = both({ id: "e", measure: { kind: "elevation", from: "knee", to: "hip" }, at: "turn", rule: { max: 0 } }, lim("e", 0));
  const [k, hip] = [thigh.d.target[0][0], thigh.d.target[0][1]].map((p) => toTrack(thigh.t, p));
  expect(elevation(k, hip)).toBeCloseTo(0, 4);
  expect(k.x).toBeCloseTo(point(thigh.t, "knee", REP.turn)!.x, 6);

  const torso = both({ id: "l", measure: { kind: "lean", from: "hip", to: "shoulder" }, at: "turn", rule: { max: 20 } }, lim("l", 20));
  const [h, sh] = [torso.d.target[0][0], torso.d.target[0][1]].map((p) => toTrack(torso.t, p));
  expect(lean(h, sh)).toBeCloseTo(20, 4);
});

test("offsetX: a vertical target line where the limit is, at the frame the value peaked", () => {
  const m = { id: "o", measure: { kind: "offsetX" as const, a: "wrist" as const, b: "midfoot" as const, scale: "shin" as const }, over: "rep" as const, reduce: "max" as const, rule: { max: 0.15 } };
  const { t, d } = both(m, lim("o", 0.15));
  expect(d.frame).toBe(REP.turn); // the wrist is furthest forward at the bottom
  const tx = toTrack(t, d.target[0][0]).x;
  expect(tx).toBeCloseTo(point(t, "midfoot", d.frame)!.x + 0.15 * t.lengths.shin, 6);
  expect(toTrack(t, d.target[0][0]).x).toBeCloseTo(toTrack(t, d.target[0][1]).x, 6); // vertical
  expect(toTrack(t, d.arrows[0][1]).x).toBeCloseTo(tx, 6);
});

test("x (relative): the target line is the allowed distance from where the point started", () => {
  const m = { id: "x", measure: { kind: "x" as const, point: "wrist" as const, scale: "shin" as const }, over: "rep" as const, relative: true, abs: true, reduce: "max" as const, rule: { max: 0.1 } };
  const { t, d } = both(m, lim("x", 0.1));
  expect(toTrack(t, d.target[0][0]).x).toBeCloseTo(point(t, "wrist", REP.start)!.x + 0.1 * t.lengths.shin, 6);
});

test("y (relative): a horizontal target line, a vertical arrow", () => {
  const m = { id: "y", measure: { kind: "y" as const, point: "heel" as const, scale: "shin" as const }, over: "rep" as const, relative: true, reduce: "max" as const, rule: { max: 0.02 } };
  const { t, d } = both(m, lim("y", 0.02));
  const ty = point(t, "heel", REP.start)!.y + 0.02 * t.lengths.shin;
  expect(toTrack(t, d.target[0][0]).y).toBeCloseTo(ty, 6);
  expect(toTrack(t, d.target[0][1]).y).toBeCloseTo(ty, 6);
  expect(toTrack(t, d.arrows[0][0]).x).toBeCloseTo(toTrack(t, d.arrows[0][1]).x, 6);
});

test("range: drawn where the body moved to, the target the allowed range from the other end", () => {
  const m = { id: "r", measure: { kind: "lean" as const, from: "hip" as const, to: "shoulder" as const }, over: "rep" as const, reduce: "range" as const, rule: { max: 15 } };
  const { t, d } = both(m, lim("r", 15));
  expect(d.frame).toBe(REP.turn); // most lean, furthest from the upright start
  const [h, sh] = d.target[0].map((p) => toTrack(t, p));
  expect(lean(h, sh)).toBeCloseTo(lean(point(t, "hip", 0)!, point(t, "shoulder", 0)!) + 15, 1);
});

test("riseRatio: arrows on both points, the follower's target from the limit", () => {
  const m = { id: "rr", measure: { kind: "riseRatio" as const, lead: "hip" as const, follow: "shoulder" as const, share: 0.3 }, rule: { max: 1.3 } };
  const { t, d } = both(m, lim("rr", 1.3));
  expect(d.kind).toBe("rise");
  expect(d.you).toHaveLength(2);
  const lead0 = point(t, "hip", REP.turn)!, lead = point(t, "hip", d.frame)!, follow0 = point(t, "shoulder", REP.turn)!;
  expect(lead.y - lead0.y).toBeGreaterThanOrEqual(0.3 * (point(t, "hip", REP.end)!.y - lead0.y) - 1e-9); // read where the hip has covered 30%
  expect(toTrack(t, d.target[0][0]).y).toBeCloseTo(follow0.y + (lead.y - lead0.y) / 1.3, 6);
});

test("a change from the baseline rep targets that rep's value and is labelled with it", () => {
  const judge = { profile: profileWith({ id: "e", measure: { kind: "elevation", from: "knee", to: "hip" }, at: "turn", rule: { drift: 8 } }), reference: null };
  const t = buildTrack(squatRun());
  const d = deviation(t, REP, judge, { metric: "e", value: 4, reason: "drift", bound: 3, baseline: -5, baselineRep: 0 }, {})!;
  expect(d.targetLabel).toBe("Rep 1");
  expect(elevation(...(d.target[0].map((p) => toTrack(t, p)) as [Pt, Pt]))).toBeCloseTo(-5, 4);
});

test("spanRatio (front view): two target marks where the hands should be", () => {
  const front = { ...squatRun(), frames: squatRun().frames.map((f, i) => {
    const g = [...f!];
    const set = (side: "left" | "right", j: Joint, x: number, y: number) => { const k = INDEX[side][j] * 4; g[k] = x / (16 / 9); g[k + 1] = 1 - y; g[k + 3] = 0.95; };
    for (const [side, dir] of [["left", 1], ["right", -1]] as const) {
      for (const j of JOINTS) set(side, j, 0.9 + dir * 0.08, 0.5);
      set(side, "shoulder", 0.9 + dir * 0.1, 0.7);
      set(side, "wrist", 0.9 + dir * (0.1 + 0.3 * s(i)), 0.8);
    }
    return g;
  }) };
  const m = { id: "sp", measure: { kind: "spanRatio" as const, a: ["L.wrist", "R.wrist"] as ["L.wrist", "R.wrist"], b: ["L.shoulder", "R.shoulder"] as ["L.shoulder", "R.shoulder"] }, at: "turn" as const, rule: { min: 4 } };
  const t = buildTrack(front, undefined, "front");
  const d = deviation(t, REP, { profile: profileWith(m, "front"), reference: null }, lim("sp", 4), {})!;
  const [t1, t2] = d.target.map(([p]) => toTrack(t, p));
  const shoulders = Math.abs(point(t, "L.shoulder", REP.turn)!.x - point(t, "R.shoulder", REP.turn)!.x);
  expect(Math.abs(t1.x - t2.x)).toBeCloseTo(4 * shoulders, 6);
  expect((t1.x + t2.x) / 2).toBeCloseTo((point(t, "L.wrist", REP.turn)!.x + point(t, "R.wrist", REP.turn)!.x) / 2, 6);
  expect(d.arrows).toHaveLength(2);
});

test("reference angles: turned to the reference's mean at the stored point in the rep", () => {
  const t = buildTrack(squatRun());
  const ref = buildReference(buildTrack(synthRun(80, (i) => ({ hip: { x: 0.5, y: 0.52 - 0.2 * (1 - Math.cos((2 * Math.PI * Math.max(0, i - 10)) / 30)) / 2 } }))));
  if ("error" in ref) throw new Error(ref.error);
  const knee = ref.angles.find((a) => a.id === "knee")!;
  const judge = { profile: null, reference: ref };
  const f: Finding = { metric: "dev:knee", value: -30, reason: "limit", bound: -12, baseline: null, baselineRep: null };
  expect(faultFrame(t, REP, judge, f, { "at:knee": 0.5 })).toBe(REP.turn);
  expect(faultFrame(t, REP, judge, f, { "at:knee": 0.25 })).toBe(8); // halfway down
  const d = deviation(t, REP, judge, f, { "at:knee": 0.5 })!;
  const [pivot, to] = [d.target[0][0], d.target[0][1]].map((p) => toTrack(t, p));
  expect(angleAt(to, pivot, point(t, "ankle", d.frame)!)).toBeCloseTo(knee.mean[(SAMPLES - 1) / 2]!, 4);
});

test("frames: start, turn, end, and the peak of a window", () => {
  const t = buildTrack(squatRun());
  const at = (m: Omit<MetricDef, "label" | "unit">) => faultFrame(t, REP, { profile: profileWith(m), reference: null }, lim(m.id, 0), {});
  const LEAN = { kind: "lean" as const, from: "hip" as const, to: "shoulder" as const };
  expect(at({ id: "a", measure: LEAN, at: "start", rule: {} })).toBe(REP.start);
  expect(at({ id: "a", measure: LEAN, at: "end", rule: {} })).toBe(REP.end);
  expect(at({ id: "a", measure: LEAN, over: "rep", reduce: "max", rule: {} })).toBe(REP.turn);
  expect([REP.start, REP.end]).toContain(at({ id: "a", measure: LEAN, over: "rep", reduce: "min", rule: {} }));
  expect(at({ id: "a", measure: LEAN, over: "descent", reduce: "change", rule: {} })).toBe(REP.turn);
});

test("a joint hidden on the fault frame: the nearest frame where it's seen; hidden all rep: no drawing", () => {
  const m = { id: "e", measure: { kind: "elevation" as const, from: "knee" as const, to: "hip" as const }, at: "turn" as const, rule: { max: 0 } };
  const judge = { profile: profileWith(m), reference: null };
  const hidden = (frames: number[]) => buildTrack(squatRun(false, (i, j) => (j === "hip" && frames.includes(i) ? 0.1 : 0.95)));
  expect(deviation(hidden([15]), REP, judge, lim("e", 0), {})!.frame).toBe(14);
  expect(deviation(hidden([13, 14, 15, 16]), REP, judge, lim("e", 0), {})!.frame).toBe(17); // 2 frames away beats 12, 3 away
  expect(deviation(hidden(Array.from({ length: N }, (_, i) => i)), REP, judge, lim("e", 0), {})).toBeNull();
});

test("real clip: IMG_8490's depth is drawn on every rep's bottom, the target thigh level with the knee", async () => {
  const { readFileSync } = await import("node:fs");
  const { analyze } = await import("./analyze");
  const { patternById } = await import("./patterns");
  const run = JSON.parse(readFileSync("fixtures/squat/IMG_8490.lite.CPU.15fps.json", "utf8"));
  const judge = { profile: patternById("squat")!, reference: null };
  const a = analyze(run, judge);
  a.stored.forEach((r, k) => {
    const d = deviation(a.track, a.reps[k], judge, r.findings[0], r.values)!;
    expect(d.frame).toBe(a.reps[k].turn);
    const [knee, hip] = d.target[0].map((p) => toTrack(a.track, p));
    expect(elevation(knee, hip)).toBeCloseTo(5, 4); // the pattern's limit
    // This lifter faces right (not mirrored; left-facing is covered above): the drawn thigh sits on the video's own knee and hip landmarks.
    expect(a.track.mirrored).toBe(false);
    const raw = run.frames[d.frame], side = a.track.side, idx = INDEX[side];
    expect(d.you[0][0].x).toBeCloseTo(raw[idx.knee * 4], 1);
    expect(d.you[0][1].x).toBeCloseTo(raw[idx.hip * 4], 1);
  });
});
