import type { RepInput, Rule } from "./breakdown";
import { angleAt, elevation, lean } from "./geometry";
import { segmentReps, MIN_PROMINENCE_SHINS, type Rep } from "./segment";
import type { Joint, Pt, Side, Track, View } from "./track";

// Exercises as data. A profile names the camera view, the rep signal and its metrics,
// each built from a few measures. Adding an exercise is a config, not new code.

/** A body point: a joint on the tracked side (side view), a named side, or a midpoint. */
export type PointRef = Joint | `L.${Joint}` | `R.${Joint}` | "midfoot" | "midHip" | "midShoulder";
export type Scale = "shin" | "upperArm" | "torso";

export type Measure =
  | { kind: "angle"; a: PointRef; b: PointRef; c: PointRef } // interior angle at b, degrees
  | { kind: "elevation"; from: PointRef; to: PointRef } // line above horizontal, degrees
  | { kind: "lean"; from: PointRef; to: PointRef } // line off vertical, degrees, + toward facing
  | { kind: "offsetX"; a: PointRef; b: PointRef; scale: Scale } // (a.x - b.x) ÷ body length
  | { kind: "x"; point: PointRef; scale: Scale } // horizontal position ÷ body length (use with relative)
  | { kind: "y"; point: PointRef; scale: Scale } // height ÷ body length (use with relative)
  | { kind: "spanRatio"; a: [PointRef, PointRef]; b: [PointRef, PointRef] } // |a.x gap| ÷ |b.x gap|, front view
  | { kind: "riseRatio"; lead: PointRef; follow: PointRef; share: number } // lead's rise ÷ follow's, until lead covers `share` of the ascent
  | { kind: "duration" }; // seconds the window lasts (e.g. a slow lowering)

/** ascentPlus: the ascent and up to 0.6 s after the rep ends, for a second phase that finishes after the hips (a thruster's press). */
export type Window = "rep" | "descent" | "ascent" | "ascentPlus" | { untilAbove: [PointRef, PointRef] };

export type Unit = "°" | "×" | "shins" | "upper arms" | "torsos" | "s";
/**
 * accessory is optional: only expert profiles name one (and only they offer a corrective routine).
 * Second-person phrases for the result screen's sentences, no numbers (src/analysis/summary.ts):
 * - you: a rep past the limit ("you stop above parallel"); youHigh/youLow instead when the rule has both a min and a max.
 * - youDrift: a rep inside the limit that changed from the baseline rep. Read with "than on rep N" after it ("you squat less deep").
 */
export type Cue = { fault: string; cue: string; accessory?: string; filming: string; you?: string; youHigh?: string; youLow?: string; youDrift?: string };

export type MetricDef = {
  id: string;
  label: string;
  unit: Unit;
  measure: Measure;
  /** One frame: the rep's start, turning point (bottom of a squat, lockout of a deadlift) or end. */
  at?: "start" | "turn" | "end";
  /** Or a window, reduced to one number. */
  over?: Window;
  reduce?: "max" | "min" | "change" | "range";
  /** Per frame, measure minus its value at the window's start. */
  relative?: boolean;
  /** Per frame, absolute value (distance either way). */
  abs?: boolean;
  rule: Omit<Rule, "metric">;
  cue?: Cue;
  /** Faults that can point either way get a word for each direction. */
  faultHigh?: string;
  faultLow?: string;
};

/** adaptive: a turning point needs 40% of the set's own range (patterns), instead of 0.25 shin lengths. */
export type Signal = {
  point: PointRef;
  axis: "x" | "y";
  startsAt: "top" | "bottom";
  adaptive?: boolean;
  /** Instead of one point: the horizontal gap between two (e.g. the wrists in a fly), whichever side faces the camera. */
  span?: [PointRef, PointRef];
  /**
   * Instead of one point: the angle at the middle joint (hip-knee-ankle, shoulder-elbow-wrist), for moves where no
   * joint's height rises once and falls once per rep. "top" is the limb at its straightest.
   */
  angle?: [PointRef, PointRef, PointRef];
};

export type Profile = {
  id: string;
  /** Hevy exercise template title. */
  hevyTitle: string;
  view: View;
  signal: Signal;
  /** Points every rep needs; rep confidence is the share of frames where all were seen. */
  needs: PointRef[];
  /**
   * One leg or one arm: which side to follow (see chooseSide). Default: the side whose signal moves, if the far
   * side moves more than twice as much. "still": the side whose point moves least (a pistol squat's standing leg).
   */
  pickSide?: { by: PointRef; pick: "still" };
  /** A timed hold instead of reps (see holdReps): what being in position means, and the hold's name for sentences. */
  hold?: Hold;
  metrics: MetricDef[];
  setup: string;
  cantSee: string;
};

const mid = (p: Pt | null, q: Pt | null) => (p && q ? { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } : null);
const sideOf = (ref: string): [Side | null, Joint] =>
  ref.startsWith("L.") ? ["left", ref.slice(2) as Joint] : ref.startsWith("R.") ? ["right", ref.slice(2) as Joint] : [null, ref as Joint];

export function point(t: Track, ref: PointRef, i: number): Pt | null {
  if (ref === "midfoot") return mid(point(t, "heel", i), point(t, "toe", i));
  if (ref === "midHip") return mid(t.sides.left.pts.hip[i], t.sides.right.pts.hip[i]);
  if (ref === "midShoulder") return mid(t.sides.left.pts.shoulder[i], t.sides.right.pts.shoulder[i]);
  const [side, joint] = sideOf(ref);
  return (side ? t.sides[side].pts : t.pts)[joint][i] ?? null;
}

/** The landmarks behind a point, for confidence and for drawing. */
export function jointsOf(t: Track, ref: PointRef): [Side, Joint][] {
  if (ref === "midfoot") return [[t.side, "heel"], [t.side, "toe"]];
  if (ref === "midHip") return [["left", "hip"], ["right", "hip"]];
  if (ref === "midShoulder") return [["left", "shoulder"], ["right", "shoulder"]];
  const [side, joint] = sideOf(ref);
  return [[side ?? t.side, joint]];
}

export function measurePoints(m: Measure): PointRef[] {
  switch (m.kind) {
    case "angle": return [m.a, m.b, m.c];
    case "elevation": case "lean": return [m.from, m.to];
    case "offsetX": return [m.a, m.b];
    case "x": case "y": return [m.point];
    case "spanRatio": return [...m.a, ...m.b];
    case "riseRatio": return [m.lead, m.follow];
    case "duration": return [];
  }
}

export function measureAt(t: Track, m: Measure, i: number): number | null {
  const P = (r: PointRef) => point(t, r, i);
  const len = (s: Scale) => t.lengths[s];
  switch (m.kind) {
    case "angle": { const a = P(m.a), b = P(m.b), c = P(m.c); return a && b && c ? angleAt(a, b, c) : null; }
    case "elevation": { const a = P(m.from), b = P(m.to); return a && b ? elevation(a, b) : null; }
    case "lean": { const a = P(m.from), b = P(m.to); return a && b ? lean(a, b) : null; }
    case "offsetX": { const a = P(m.a), b = P(m.b); return a && b ? (a.x - b.x) / len(m.scale) : null; }
    case "x": { const a = P(m.point); return a ? a.x / len(m.scale) : null; }
    case "y": { const a = P(m.point); return a ? a.y / len(m.scale) : null; }
    case "spanRatio": {
      const [a1, a2, b1, b2] = [...m.a, ...m.b].map(P);
      return a1 && a2 && b1 && b2 && Math.abs(b1.x - b2.x) > 1e-6 ? Math.abs(a1.x - a2.x) / Math.abs(b1.x - b2.x) : null;
    }
    case "riseRatio": case "duration": return null; // whole-rep measures, see evaluate()
  }
}

export function windowFrames(t: Track, r: Rep, w: Window): [number, number] {
  if (w === "rep") return [r.start, r.end];
  if (w === "descent") return [r.start, r.turn];
  if (w === "ascent") return [r.turn, r.end];
  if (w === "ascentPlus") return [r.turn, Math.min(r.end + Math.round(0.6 * t.fps), t.pts.hip.length - 1)];
  const [a, b] = w.untilAbove;
  for (let i = r.start + 1; i <= r.end; i++) {
    const p = point(t, a, i), q = point(t, b, i);
    if (p && q && p.y >= q.y) return [r.start, i];
  }
  return [r.start, r.turn];
}

/** Lead's rise ÷ follow's rise until lead has climbed `share` of its ascent, measured by height so a pause at the bottom doesn't distort it. */
function riseRatio(t: Track, r: Rep, m: Extract<Measure, { kind: "riseRatio" }>): number | null {
  const i = riseFrame(t, r, m);
  if (i === null) return null;
  const lead0 = point(t, m.lead, r.turn)!, follow0 = point(t, m.follow, r.turn), lead = point(t, m.lead, i)!, follow = point(t, m.follow, i);
  if (!follow0 || !follow) return null;
  return (lead.y - lead0.y) / Math.max(follow.y - follow0.y, RISE_FLOOR * t.lengths.shin); // floor keeps a stalled follower finite
}
export const RISE_FLOOR = 0.05;

/** The frame where riseRatio is read: the lead point has climbed `share` of its ascent. */
export function riseFrame(t: Track, r: Rep, m: Extract<Measure, { kind: "riseRatio" }>): number | null {
  const lead0 = point(t, m.lead, r.turn), leadTop = point(t, m.lead, r.end);
  if (!lead0 || !leadTop) return null;
  const target = lead0.y + m.share * (leadTop.y - lead0.y);
  for (let i = r.turn + 1; i <= r.end; i++) {
    const lead = point(t, m.lead, i);
    if (lead && lead.y >= target) return i;
  }
  return null;
}

/** How far outside a rep's edge a start or end reading looks, in seconds. */
export const EDGE_LOOK_S = 0.6;

/**
 * The frame a start or end metric reads. A rep's edges are trimmed to the last 10% of its travel, a little short
 * of full lockout, so these read the best value for the rule in the 0.6 s outside the edge (where you pause at
 * the top or bottom): the most extended for a minimum, the least for a maximum. Did you get there on this rep.
 */
export function atFrame(t: Track, r: Rep, d: MetricDef): number {
  const edge = d.at === "start" ? r.start : d.at === "end" ? r.end : r.turn;
  const sign = d.rule.min !== undefined ? 1 : d.rule.max !== undefined ? -1 : 0;
  if (d.at === "turn" || !sign) return edge;
  const n = Math.round(EDGE_LOOK_S * t.fps);
  const [from, to] = d.at === "start" ? [Math.max(0, r.start - n), r.start] : [r.end, Math.min(t.pts.hip.length - 1, r.end + n)];
  let best = edge, bestV = -Infinity;
  for (let i = from; i <= to; i++) {
    const v = measureAt(t, d.measure, i);
    if (v === null) continue;
    const score = sign * (d.abs ? Math.abs(v) : v);
    if (score > bestV) { bestV = score; best = i; }
  }
  return best;
}

/** One metric on one rep. Null when a needed point is missing. */
export function evaluate(t: Track, r: Rep, d: MetricDef): number | null {
  if (d.measure.kind === "riseRatio") return riseRatio(t, r, d.measure);
  if (d.measure.kind === "duration") { const [from, to] = windowFrames(t, r, d.over ?? "rep"); return (to - from) / t.fps; }
  if (d.at) {
    const v = measureAt(t, d.measure, atFrame(t, r, d));
    return v === null ? null : d.abs ? Math.abs(v) : v;
  }
  const [from, to] = windowFrames(t, r, d.over ?? "rep");
  const base = d.relative ? measureAt(t, d.measure, from) : 0;
  if (base === null) return null;
  const vals: number[] = [];
  for (let i = from; i <= to; i++) {
    const v = measureAt(t, d.measure, i);
    if (v === null) return null; // a gap inside the window: can't measure this rep
    const rel = v - base;
    vals.push(d.abs ? Math.abs(rel) : rel);
  }
  if (!vals.length) return null;
  if (d.reduce === "min") return Math.min(...vals);
  if (d.reduce === "change") return vals[vals.length - 1] - vals[0];
  if (d.reduce === "range") return Math.max(...vals) - Math.min(...vals);
  return Math.max(...vals);
}

/** What the camera check needs: the profile's joints plus the plan's ankles and wrists. */
export function cameraSetup(p: Profile): { view: View; joints: Joint[] } {
  const base = (r: PointRef): Joint[] =>
    r === "midfoot" ? ["heel", "toe"] : r === "midHip" ? ["hip"] : r === "midShoulder" ? ["shoulder"] : [sideOf(r)[1]];
  return { view: p.view, joints: [...new Set<Joint>(["ankle", "wrist", ...p.needs.flatMap(base)])] };
}

export const rulesOf = (p: Profile): Rule[] => p.metrics.map((m) => ({ metric: m.id, ...m.rule }));

/** The profile's rep signal, frame by frame. */
function signalOf(t: Track, s: Signal) {
  return t.pts.hip.map((_, i) => {
    if (s.angle) return measureAt(t, { kind: "angle", a: s.angle[0], b: s.angle[1], c: s.angle[2] }, i);
    if (!s.span) return point(t, s.point, i)?.[s.axis] ?? null;
    const a = point(t, s.span[0], i), b = point(t, s.span[1], i);
    return a && b ? Math.abs(a.x - b.x) : null;
  });
}
const spread = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  return { range: v.length ? v[Math.floor(v.length * 0.95)] - v[Math.floor(v.length * 0.05)] : 0, seen: v.length / Math.max(1, xs.length) };
};

/** A smaller signal than this (in torso lengths) is a still limb's jitter, not reps (adaptive signals only). */
export const MIN_SIGNAL_TORSOS = 0.06;
/** The same floor for an angle signal, in degrees. */
export const MIN_SIGNAL_DEG = 20;

/** In position for a hold: every condition passes. `what` names the hold in sentences ("a straight plank"). */
export type Hold = { what: string; enter: { measure: Measure; min?: number; max?: number }[] };
export const HOLD_MIN_S = 2, HOLD_GAP_S = 0.5, HOLD_BREAK_S = 1;

/**
 * A timed hold as one rep: the longest stretch in position (gaps up to 0.5 s, at least 2 s), its turn the first
 * frame where a rule fails for a full second (broke), otherwise the middle. Its metrics are read at the turn.
 */
export function holdReps(t: Track, p: Profile): Rep[] {
  const pass = (m: { measure: Measure; min?: number; max?: number }, i: number) => {
    const v = measureAt(t, m.measure, i);
    return v !== null && (m.min === undefined || v >= m.min) && (m.max === undefined || v <= m.max);
  };
  const gap = Math.round(HOLD_GAP_S * t.fps);
  let best: [number, number] | null = null, a = -1, last = -Infinity;
  for (let i = 0; i < t.pts.hip.length; i++) {
    if (!p.hold!.enter.every((e) => pass(e, i))) continue;
    if (i - last > gap + 1) a = i;
    last = i;
    if (!best || last - a > best[1] - best[0]) best = [a, last];
  }
  if (!best || (best[1] - best[0]) / t.fps < HOLD_MIN_S) return [];
  const [from, to] = best, need = Math.round(HOLD_BREAK_S * t.fps);
  let broke: number | null = null;
  for (const m of p.metrics) {
    let run = 0;
    for (let i = from; i <= to && (broke === null || i < broke); i++) {
      const v = measureAt(t, m.measure, i);
      run = v !== null && !pass({ measure: m.measure, min: m.rule.min, max: m.rule.max }, i) ? run + 1 : 0;
      if (run >= need) { broke = i - need + 1; break; }
    }
  }
  return [{ start: from, turn: broke ?? Math.round((from + to) / 2), end: to, concentricS: (to - from) / t.fps, broke: broke !== null }];
}

/** Reps from the profile's signal: 0.25 shin lengths of prominence, as in the plan; patterns use 40% of the set's own range. */
export function profileReps(t: Track, p: Profile): Rep[] {
  if (p.hold) return holdReps(t, p);
  const s = p.signal;
  const sig = signalOf(t, s);
  let minProminence = MIN_PROMINENCE_SHINS * t.lengths.shin;
  if (s.adaptive) {
    const { range } = spread(sig);
    minProminence = range >= (s.angle ? MIN_SIGNAL_DEG : MIN_SIGNAL_TORSOS * t.lengths.torso) ? 0.4 * range : Infinity;
  }
  return segmentReps(sig, t.fps, { minProminence, startsAt: s.startsAt });
}

export const withSide = (t: Track, side: Side): Track => ({ ...t, side, pts: t.sides[side].pts, seen: t.sides[side].seen });

/**
 * One arm or one leg: follow the side doing the work. The near (better-seen) side by default; the far side
 * when its signal moves more than twice as much (a one-arm curl filmed from the other side). With pickSide
 * "still", the side whose point moves least (a pistol squat's standing leg). Named sides and midpoints
 * (L.wrist, midHip) need no choice. The far side must be seen in 80% of frames.
 */
export function chooseSide(t: Track, p: Profile): Track {
  const by = p.pickSide?.by ?? (p.signal.span ? p.signal.span[0] : p.signal.point);
  if (/^(L|R)\.|^mid/.test(by)) return t;
  const other: Side = t.side === "left" ? "right" : "left";
  const move = (s: Side) => {
    const u = withSide(t, s);
    if (p.pickSide) {
      const x = spread(u.pts.hip.map((_, i) => point(u, by, i)?.x ?? null)), y = spread(u.pts.hip.map((_, i) => point(u, by, i)?.y ?? null));
      return { range: Math.max(x.range, y.range), seen: Math.min(x.seen, y.seen) };
    }
    return spread(signalOf(u, p.signal));
  };
  const here = move(t.side), there = move(other);
  if (there.seen < 0.8) return t;
  const switchTo = p.pickSide ? there.range < 0.5 * here.range : there.range > 2 * here.range;
  return switchTo ? withSide(t, other) : t;
}

export function profileMetrics(t: Track, reps: Rep[], p: Profile): RepInput[] {
  const needs = p.needs.flatMap((ref) => jointsOf(t, ref));
  return reps.map((r) => {
    let ok = 0;
    for (let i = r.start; i <= r.end; i++) if (needs.every(([s, j]) => t.sides[s].seen[j][i])) ok++;
    const held: Record<string, number> = p.hold ? { held: (r.end - r.start) / t.fps, good: ((r.broke ? r.turn : r.end) - r.start) / t.fps } : {};
    return {
      confidence: r.end >= r.start ? ok / (r.end - r.start + 1) : 0,
      values: { ...Object.fromEntries(p.metrics.map((m) => [m.id, evaluate(t, r, m)])), ...held },
    };
  });
}
