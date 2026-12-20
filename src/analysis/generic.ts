import { assess, MIN_CONFIDENCE, type RepInput, type Rule } from "./breakdown";
import { angleAt, lean } from "./geometry";
import { jointsOf, point, type PointRef } from "./profile";
import { segmentReps, type Rep } from "./segment";
import { median, type Joint, type Track, type View } from "./track";

// Generic mode: any exercise, judged against a reference clip of good form the user recorded.
// Reps are found automatically; each rep's standard joint angles are placed on a 0–100% rep
// timeline and compared with the reference's average curve.

export const SAMPLES = 41; // 0..20 descent, 20 the turn, 20..40 ascent
export const MIN_TOLERANCE = 12; // degrees
export const SPREAD_FACTOR = 3; // tolerance = max(MIN_TOLERANCE, SPREAD_FACTOR × the reference's rep-to-rep SD)
const PROMINENCE_SHARE = 0.4; // a turning point needs 40% of the reference's range of motion
export const TIME_SLACK = 2; // samples (±5% of a rep) of timing difference forgiven when comparing

type AngleDef = { id: string; label: string; kind: "joint" | "tilt"; pts: PointRef[] };

const JOINT_ANGLES: [string, Joint, Joint, Joint][] = [
  ["knee", "hip", "knee", "ankle"],
  ["hip", "shoulder", "hip", "knee"],
  ["elbow", "shoulder", "elbow", "wrist"],
  ["shoulder", "elbow", "shoulder", "hip"],
];

/** The angle set: one side in side view, both in front view, plus torso (and shin) tilt. */
export function angleSet(view: View): AngleDef[] {
  const sides: [string, string][] = view === "front" ? [["L.", "left "], ["R.", "right "]] : [["", ""]];
  const joints = sides.flatMap(([pre, word]) =>
    JOINT_ANGLES.map(([id, a, b, c]): AngleDef => ({
      id: pre + id, label: word + id, kind: "joint", pts: [pre + a, pre + b, pre + c] as PointRef[],
    })),
  );
  const tilts: AngleDef[] = view === "front"
    ? [{ id: "torso", label: "torso tilt", kind: "tilt", pts: ["midHip", "midShoulder"] }]
    : [
        { id: "torso", label: "torso lean", kind: "tilt", pts: ["hip", "shoulder"] },
        { id: "shin", label: "shin angle", kind: "tilt", pts: ["ankle", "knee"] },
      ];
  return [...joints, ...tilts];
}

function angleAtFrame(t: Track, a: AngleDef, i: number): number | null {
  const p = a.pts.map((r) => point(t, r, i));
  if (p.some((x) => !x)) return null;
  return a.kind === "joint" ? angleAt(p[0]!, p[1]!, p[2]!) : lean(p[0]!, p[1]!);
}

// ---------- Rep detection ----------

export type GenericSignal = { point: PointRef; axis: "x" | "y"; startsAt: "top" | "bottom"; prominenceTorsos: number };

const CANDIDATES: Joint[] = ["wrist", "elbow", "shoulder", "hip", "knee", "ankle"];

const signalOf = (t: Track, ref: PointRef, axis: "x" | "y") => t.pts.hip.map((_, i) => point(t, ref, i)?.[axis] ?? null);

/** Picks the motion that repeats with the largest range. Run once on the reference clip. */
export function detectSignal(t: Track): GenericSignal | null {
  const refs: PointRef[] = t.view === "front" ? CANDIDATES.flatMap((j) => [`L.${j}`, `R.${j}`] as PointRef[]) : CANDIDATES;
  let best: { s: GenericSignal; range: number } | null = null;
  for (const ref of refs)
    for (const axis of ["y", "x"] as const) {
      const sig = signalOf(t, ref, axis);
      const vals = sig.filter((v): v is number => v !== null).sort((a, b) => a - b);
      if (vals.length < sig.length * 0.8) continue;
      const range = vals[Math.floor(vals.length * 0.95)] - vals[Math.floor(vals.length * 0.05)];
      // Resting position: where the first half second sits within the range.
      const rest = median(sig.slice(0, Math.max(3, Math.round(t.fps / 2))).filter((v): v is number => v !== null));
      const startsAt = rest - vals[0] > vals[vals.length - 1] - rest ? "top" : "bottom";
      const reps = segmentReps(sig, t.fps, { minProminence: PROMINENCE_SHARE * range, startsAt });
      if (reps.length < 2) continue;
      if (!best || range > best.range)
        best = { s: { point: ref, axis, startsAt, prominenceTorsos: (PROMINENCE_SHARE * range) / t.lengths.torso }, range };
    }
  return best?.s ?? null;
}

/** prominenceTorsos 0 = adaptive: 40% of this set's own range of motion (used by authored patterns). */
export function genericReps(t: Track, s: GenericSignal): Rep[] {
  const sig = signalOf(t, s.point, s.axis);
  let minProminence = s.prominenceTorsos * t.lengths.torso;
  if (!(s.prominenceTorsos > 0)) {
    const vals = sig.filter((v): v is number => v !== null).sort((a, b) => a - b);
    minProminence = vals.length ? PROMINENCE_SHARE * (vals[Math.floor(vals.length * 0.95)] - vals[Math.floor(vals.length * 0.05)]) : Infinity;
  }
  return segmentReps(sig, t.fps, { minProminence, startsAt: s.startsAt });
}

// ---------- Curves on a common rep timeline ----------

/** One angle over one rep, resampled: descent onto samples 0..20, ascent onto 20..40. */
export function repCurve(t: Track, a: AngleDef, r: Rep): (number | null)[] {
  const half = (SAMPLES - 1) / 2;
  return Array.from({ length: SAMPLES }, (_, k) => {
    const [from, to, u] = k <= half ? [r.start, r.turn, k / half] : [r.turn, r.end, (k - half) / half];
    const f = from + (to - from) * u, i = Math.floor(f), w = f - i;
    const v0 = angleAtFrame(t, a, i), v1 = w > 0 ? angleAtFrame(t, a, Math.min(i + 1, to)) : v0;
    return v0 === null || v1 === null ? null : v0 + (v1 - v0) * w;
  });
}

// ---------- Reference ----------

export type Reference = {
  view: View;
  signal: GenericSignal;
  reps: number;
  /** Per angle: average curve, and the tolerance in degrees. Angles the reference couldn't track are left out. */
  angles: { id: string; label: string; kind: "joint" | "tilt"; mean: (number | null)[]; tolerance: number }[];
};

export function buildReference(t: Track): Reference | { error: string } {
  const signal = detectSignal(t);
  if (!signal) return { error: "Forma couldn't find repeated reps in the reference clip. Film at least 2 full reps." };
  const reps = genericReps(t, signal);
  if (reps.length < 2) return { error: "The reference clip needs at least 2 full reps." };
  const angles = angleSet(t.view).flatMap((a) => {
    const curves = reps.map((r) => repCurve(t, a, r));
    const mean: (number | null)[] = [], sds: number[] = [];
    for (let k = 0; k < SAMPLES; k++) {
      const vs = curves.map((c) => c[k]).filter((v): v is number => v !== null);
      if (vs.length < Math.ceil(reps.length / 2)) { mean.push(null); continue; }
      const m = vs.reduce((s, v) => s + v, 0) / vs.length;
      mean.push(m);
      sds.push(Math.sqrt(vs.reduce((s, v) => s + (v - m) ** 2, 0) / vs.length));
    }
    if (mean.filter((v) => v !== null).length < SAMPLES * 0.8) return []; // not tracked well enough to judge
    return [{ id: a.id, label: a.label, kind: a.kind, mean, tolerance: Math.max(MIN_TOLERANCE, SPREAD_FACTOR * median(sds)) }];
  });
  return { view: t.view, signal, reps: reps.length, angles };
}

// ---------- Comparing a set ----------

/** Rules: each angle may stray ± its tolerance from the reference. No drift: the reference is the ideal. */
export const genericRules = (ref: Reference): Rule[] =>
  ref.angles.map((a) => ({ metric: `dev:${a.id}`, min: -a.tolerance, max: a.tolerance }));

/** Per rep: the signed worst deviation of each angle (degrees) and where in the rep it happened (0..1). */
export function genericMetrics(t: Track, reps: Rep[], ref: Reference): RepInput[] {
  const defs = new Map(angleSet(ref.view).map((a) => [a.id, a]));
  const needs = [...new Set(ref.angles.flatMap((a) => defs.get(a.id)!.pts))].flatMap((p) => jointsOf(t, p));
  return reps.map((r) => {
    const values: Record<string, number | null> = {};
    for (const a of ref.angles) {
      const curve = repCurve(t, defs.get(a.id)!, r);
      let worst: number | null = null, at = 0;
      curve.forEach((v, k) => {
        if (v === null) return;
        // Timing tolerance: the nearest reference value within ±TIME_SLACK samples, so small
        // rhythm differences (a quick final lockout) don't read as form changes. Shape still does.
        let d: number | null = null;
        for (let j = Math.max(0, k - TIME_SLACK); j <= Math.min(SAMPLES - 1, k + TIME_SLACK); j++) {
          const m = a.mean[j];
          if (m !== null && (d === null || Math.abs(v - m) < Math.abs(d))) d = v - m;
        }
        if (d !== null && (worst === null || Math.abs(d) > Math.abs(worst))) { worst = d; at = k; }
      });
      values[`dev:${a.id}`] = worst;
      values[`at:${a.id}`] = worst === null ? null : at / (SAMPLES - 1);
    }
    let ok = 0;
    for (let i = r.start; i <= r.end; i++) if (needs.every(([s, j]) => t.sides[s].seen[j][i])) ok++;
    return { confidence: r.end >= r.start ? ok / (r.end - r.start + 1) : 0, values };
  });
}

export function analyzeGeneric(t: Track, ref: Reference) {
  const reps = genericReps(t, ref.signal);
  const inputs = genericMetrics(t, reps, ref);
  return { reps, inputs, result: assess(inputs, genericRules(ref)) };
}

// ---------- Words ----------

/** "on the way down", "at the bottom", ... for a 0..1 position in the rep. */
export function phaseWords(at: number, startsAt: "top" | "bottom") {
  const [first, turn, second] = startsAt === "top" ? ["on the way down", "at the bottom", "on the way up"] : ["on the way up", "at the top", "on the way down"];
  return at < 0.08 ? "at the start" : at < 0.42 ? first : at <= 0.58 ? turn : at <= 0.92 ? second : "at the end";
}

/** "left elbow 18° more bent than your reference, on the way up" */
export function deviationText(ref: Reference, id: string, deg: number, at: number) {
  const a = ref.angles.find((x) => x.id === id);
  if (!a) return id;
  const n = Math.round(Math.abs(deg));
  const when = phaseWords(at, ref.signal.startsAt);
  if (a.kind === "joint") return `${a.label} ${n}° ${deg < 0 ? "more bent" : "straighter"} than your reference, ${when}`;
  if (id === "shin") return `shins ${n}° further ${deg > 0 ? "forward" : "back"} than your reference, ${when}`;
  if (ref.view === "front") return `torso tilted ${n}° further to one side than your reference, ${when}`;
  return `torso ${n}° ${deg > 0 ? "more forward" : "more upright"} than your reference, ${when}`;
}

export { MIN_CONFIDENCE };
