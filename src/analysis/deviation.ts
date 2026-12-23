import type { Judge } from "./analyze";
import type { Finding } from "./breakdown";
import { metricDef } from "./cues";
import { angleSet, SAMPLES } from "./generic";
import { jointsOf, measureAt, measurePoints, point, riseFrame, windowFrames, type MetricDef, type PointRef } from "./profile";
import type { Rep } from "./segment";
import { toVideo, type Pt, type Track } from "./track";

// How a fault deviates, drawn on the lifter's own frame: their segment in red, the same segment where it
// needed to be in green (the limit, or the baseline rep's value for a change), and a wedge or arrow between.
// Built once from the Measure kinds, not per exercise. Geometry is worked out in Track space (lifter facing
// right, y up, aspect-corrected) and converted back to video coordinates, so left-facing clips draw the right way.

type Line = [Pt, Pt];

export type Drawing = {
  /** Sample index (frame / fps = time in the video). */
  frame: number;
  /** "rotate": a segment turned about a joint. "shift": a point moved across or up. "rise": which point moved first. */
  kind: "rotate" | "shift" | "rise";
  /** The lifter's segment or marks (red). For "rise", the two movements, drawn as arrows. */
  you: Line[];
  /** Where it needed to be (green, dashed). */
  target: Line[];
  /** Light arrows from the lifter's position to the target. */
  arrows: Line[];
  /** For "rotate": the joint and the two ends, for a wedge. */
  wedge?: [Pt, Pt, Pt];
  youAt: Pt;
  targetAt: Pt;
  /** "Target" for a limit; "Rep 1" (or the baseline rep) for a change from it. */
  targetLabel: string;
};

type Def = { measure: MetricDef["measure"] | { kind: "angle" | "lean"; pts: PointRef[] }; def?: MetricDef; devId?: string };

/** The metric behind a finding: a rule metric, or a reference angle (joint angle or tilt). */
function defOf(judge: Judge, f: Finding): Def | null {
  if (f.metric.startsWith("dev:")) {
    const id = f.metric.slice(4), ref = judge.reference;
    const a = ref && angleSet(ref.view).find((x) => x.id === id);
    if (!a) return null;
    return { measure: { kind: a.kind === "joint" ? "angle" : "lean", pts: a.pts }, devId: id };
  }
  const def = metricDef(judge.profile, f.metric);
  return def ? { measure: def.measure, def } : null;
}

const pointsOf = (d: Def): PointRef[] => ("pts" in d.measure ? d.measure.pts : measurePoints(d.measure));

/** Rep position (0..1, the turn at 0.5) of a frame, and back: how the reference timeline maps onto a rep. */
const repPosition = (r: Rep, i: number) =>
  i <= r.turn ? (0.5 * (i - r.start)) / Math.max(1, r.turn - r.start) : 0.5 + (0.5 * (i - r.turn)) / Math.max(1, r.end - r.turn);
const repFrame = (r: Rep, u: number) =>
  Math.round(u <= 0.5 ? r.start + (r.turn - r.start) * (u / 0.5) : r.turn + (r.end - r.turn) * ((u - 0.5) / 0.5));

/**
 * The frame a fault is drawn on, from how its metric is read: the rep's start, turn or end; for a window,
 * the frame where the value peaked; for riseRatio, where it's read; for a reference angle, the stored position.
 */
export function faultFrame(t: Track, r: Rep, judge: Judge, f: Finding, values: Record<string, number | null>): number | null {
  const d = defOf(judge, f);
  if (!d) return null;
  if (d.devId) return repFrame(r, values[`at:${d.devId}`] ?? 0.5);
  const def = d.def!, m = def.measure;
  if (m.kind === "riseRatio") return riseFrame(t, r, m) ?? r.turn;
  if (def.at) return def.at === "start" ? r.start : def.at === "turn" ? r.turn : r.end;
  const [from, to] = windowFrames(t, r, def.over ?? "rep");
  if (def.reduce === "change") return to;
  const base = def.relative ? measureAt(t, m, from) ?? 0 : 0;
  let best: number | null = null, bestScore = -Infinity;
  const v0 = measureAt(t, m, from);
  for (let i = from; i <= to; i++) {
    const v = measureAt(t, m, i);
    if (v === null) continue;
    const c = def.abs ? Math.abs(v - base) : v - base;
    // range: the extreme furthest from where the window started (where the body moved to).
    const score = def.reduce === "min" ? -c : def.reduce === "range" ? Math.abs(v - (v0 ?? v)) : c;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}

/** The nearest frame in the rep where every point the drawing needs was really seen (not filled in). */
function seenFrame(t: Track, r: Rep, frame: number, refs: PointRef[]): number | null {
  const joints = refs.flatMap((p) => jointsOf(t, p));
  const ok = (i: number) => joints.every(([s, j]) => t.sides[s].seen[j][i]);
  for (let d = 0; frame - d >= r.start || frame + d <= r.end; d++)
    for (const i of [frame - d, frame + d]) if (i >= r.start && i <= r.end && ok(i)) return i;
  return null;
}

/** What the measure needed to read on frame i, in the measure's own units (degrees, body lengths, ratio). */
function targetValue(t: Track, r: Rep, d: Def, f: Finding, i: number, judge: Judge): number | null {
  if (d.devId) {
    const mean = judge.reference!.angles.find((a) => a.id === d.devId)?.mean ?? [];
    const k = Math.round(repPosition(r, i) * (SAMPLES - 1));
    for (let off = 0; off < SAMPLES; off++) for (const j of [k - off, k + off]) if (mean[j] != null) return mean[j]!;
    return null;
  }
  const goal = f.reason === "drift" ? f.baseline : f.bound;
  const def = d.def!, m = def.measure;
  if (m.kind === "riseRatio") return goal; // a whole-rep ratio: deviation() places the follower from it
  const now = measureAt(t, m, i);
  if (goal === null || now === null) return null;
  if (def.at) return def.abs ? Math.sign(now || 1) * goal : goal;
  const [from, to] = windowFrames(t, r, def.over ?? "rep");
  const start = measureAt(t, m, from);
  if (start === null) return null;
  if (def.reduce === "change") return start + goal;
  if (def.reduce === "range") {
    const vs: number[] = [];
    for (let k = from; k <= to; k++) { const v = measureAt(t, m, k); if (v !== null) vs.push(v); }
    const lo = Math.min(...vs), hi = Math.max(...vs);
    return Math.abs(now - lo) < Math.abs(now - hi) ? hi - goal : lo + goal; // the other extreme, moved by the allowed range
  }
  const base = def.relative ? start : 0;
  return base + (def.abs ? Math.sign(now - base || 1) : 1) * goal;
}

const rad = (d: number) => (d * Math.PI) / 180;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const sub = (a: Pt, b: Pt) => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v: Pt) => Math.hypot(v.x, v.y);
const along = (o: Pt, angle: number, l: number) => ({ x: o.x + l * Math.cos(angle), y: o.y + l * Math.sin(angle) });

/** For a joint angle: which of the two segments swings more over the rep (the thigh in a squat, the forearm in a curl). */
function movingEnd(t: Track, r: Rep, a: PointRef, b: PointRef, c: PointRef): [moving: PointRef, fixed: PointRef] {
  const spread = (end: PointRef) => {
    let a0: number | null = null, lo = 0, hi = 0;
    for (let i = r.start; i <= r.end; i++) {
      const p = point(t, b, i), q = point(t, end, i);
      if (!p || !q) continue;
      const ang = Math.atan2(q.y - p.y, q.x - p.x);
      a0 ??= ang;
      const d = wrap(ang - a0);
      lo = Math.min(lo, d); hi = Math.max(hi, d);
    }
    return hi - lo;
  };
  return spread(c) >= spread(a) ? [c, a] : [a, c];
}

/** The deviation for one finding on one rep, in video coordinates. null when the joints aren't seen anywhere in the rep. */
export function deviation(t: Track, r: Rep, judge: Judge, f: Finding, values: Record<string, number | null>, at?: number): Drawing | null {
  const d = defOf(judge, f);
  const want = at ?? faultFrame(t, r, judge, f, values);
  if (!d || want === null) return null;
  const i = seenFrame(t, r, want, pointsOf(d));
  if (i === null) return null; // never guess a position
  const T = targetValue(t, r, d, f, i, judge);
  if (T === null || !Number.isFinite(T)) return null;
  const P = (ref: PointRef) => point(t, ref, i);
  const V = (p: Pt) => toVideo(t, p);
  const targetLabel = f.reason === "drift" ? `Rep ${(f.baselineRep ?? 0) + 1}` : "Target";
  const m = d.measure;
  const shin = t.lengths.shin || 0.2;

  const rotate = (pivot: Pt, end: Pt, to: Pt): Drawing => ({
    frame: i, kind: "rotate", you: [[V(pivot), V(end)]], target: [[V(pivot), V(to)]], arrows: [],
    wedge: [V(pivot), V(end), V(to)], youAt: V(end), targetAt: V(to), targetLabel,
  });

  if (m.kind === "angle") {
    const [a, b, c] = "pts" in m ? m.pts : [m.a, m.b, m.c];
    const [mov, fix] = movingEnd(t, r, a, b, c);
    const pivot = P(b), end = P(mov), other = P(fix);
    if (!pivot || !end || !other) return null;
    const fv = sub(other, pivot), mv = sub(end, pivot);
    if (!len(fv) || !len(mv)) return null;
    const signed = wrap(Math.atan2(mv.y, mv.x) - Math.atan2(fv.y, fv.x)); // moving segment's side of the fixed one
    return rotate(pivot, end, along(pivot, Math.atan2(fv.y, fv.x) + (signed >= 0 ? 1 : -1) * rad(T), len(mv)));
  }
  if (m.kind === "elevation" || m.kind === "lean") {
    const [fromRef, toRef] = "pts" in m ? m.pts : [m.from, m.to];
    const from = P(fromRef), to = P(toRef);
    if (!from || !to) return null;
    const l = len(sub(to, from));
    const target = m.kind === "elevation"
      ? { x: from.x + (Math.sign(to.x - from.x) || 1) * l * Math.cos(rad(T)), y: from.y + l * Math.sin(rad(T)) }
      : { x: from.x + l * Math.sin(rad(T)), y: from.y + l * Math.cos(rad(T)) };
    return rotate(from, to, target);
  }
  const shift = (you: Line[], target: Line[], arrows: Line[], youAt: Pt, targetAt: Pt): Drawing =>
    ({ frame: i, kind: "shift", you: you.map(([p, q]) => [V(p), V(q)]), target: target.map(([p, q]) => [V(p), V(q)]), arrows: arrows.map(([p, q]) => [V(p), V(q)]), youAt: V(youAt), targetAt: V(targetAt), targetLabel });
  const h = shin * 0.6; // half-length of a mark
  const vMark = (x: number, y: number): Line => [{ x, y: y - h }, { x, y: y + h }];
  const hMark = (x: number, y: number): Line => [{ x: x - h, y }, { x: x + h, y }];

  if (m.kind === "offsetX" || m.kind === "x") {
    const a = P(m.kind === "x" ? m.point : m.a), b = m.kind === "offsetX" ? P(m.b) : { x: 0, y: 0 };
    if (!a || !b) return null;
    const tx = b.x + T * t.lengths[m.scale];
    return shift([vMark(a.x, a.y)], [vMark(tx, a.y)], [[a, { x: tx, y: a.y }]], { x: a.x, y: a.y + h }, { x: tx, y: a.y + h });
  }
  if (m.kind === "y") {
    const a = P(m.point);
    if (!a) return null;
    const ty = T * t.lengths[m.scale];
    return shift([hMark(a.x, a.y)], [hMark(a.x, ty)], [[a, { x: a.x, y: ty }]], { x: a.x + h, y: a.y }, { x: a.x + h, y: ty });
  }
  if (m.kind === "spanRatio") {
    const [a1, a2, b1, b2] = [...m.a, ...m.b].map(P);
    if (!a1 || !a2 || !b1 || !b2) return null;
    const gap = T * Math.abs(b1.x - b2.x), mid = (a1.x + a2.x) / 2, s = Math.sign(a1.x - a2.x) || 1;
    const t1 = { x: mid + (s * gap) / 2, y: a1.y }, t2 = { x: mid - (s * gap) / 2, y: a2.y };
    return shift([vMark(a1.x, a1.y), vMark(a2.x, a2.y)], [vMark(t1.x, t1.y), vMark(t2.x, t2.y)], [[a1, t1], [a2, t2]], { x: a1.x, y: a1.y + h }, { x: t1.x, y: t1.y + h });
  }
  if (m.kind === "riseRatio") {
    // Arrows on both points from the bottom: the lead rose this much, the follower should have risen lead ÷ T.
    const lead0 = point(t, m.lead, r.turn), follow0 = point(t, m.follow, r.turn), lead = P(m.lead), follow = P(m.follow);
    if (!lead0 || !follow0 || !lead || !follow || !(T > 0)) return null;
    const goal = { x: follow.x, y: follow0.y + (lead.y - lead0.y) / T };
    return {
      frame: i, kind: "rise", targetLabel,
      you: [[V(lead0), V(lead)], [V(follow0), V(follow)]],
      target: [[V({ x: follow.x - h, y: goal.y }), V({ x: follow.x + h, y: goal.y })]],
      arrows: [[V(follow), V(goal)]],
      youAt: V(follow), targetAt: V({ x: follow.x + h, y: goal.y }),
    };
  }
  return null;
}
