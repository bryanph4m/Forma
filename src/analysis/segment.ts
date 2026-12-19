import type { Track } from "./track";

// Pipeline step 6: rep segmentation on a 1-D height signal.

import type { Lift } from "../../convex/shared";
export type { Lift };
export type Rep = {
  start: number; // frame index
  turn: number; // bottom for squat/bench, lockout for deadlift
  end: number;
  concentricS: number; // fatigue signal only, never a form fault
};

export const MIN_PROMINENCE_SHINS = 0.25;
export const MIN_REP_S = 0.6;
/** A rep starts when it has moved this share of its swing, and ends when it is back within it. */
export const EDGE_SHARE = 0.1;

/**
 * Turning points need a swing of at least minProminence from the previous one
 * (zigzag), so small wobbles never count. A rep is top→bottom→top, or
 * bottom→top→bottom for lifts that start from the floor. Rep edges are trimmed
 * to where the motion leaves and reaches the top, so standing around before or
 * after the set doesn't count as part of a rep.
 */
export function segmentReps(
  signal: readonly (number | null)[],
  fps: number,
  opts: { minProminence: number; startsAt: "top" | "bottom"; minRepS?: number },
): Rep[] {
  const fromTop = opts.startsAt === "top";
  // Flip floor-start lifts so every rep is top → bottom → top here.
  const u = fromTop ? signal : signal.map((v) => (v == null ? null : -v));
  const p = opts.minProminence;

  const turns: { i: number; top: boolean }[] = [];
  let hi = -1, lo = -1;
  let dir: -1 | 0 | 1 = 0; // 1 = rising (looking for a top), -1 = falling
  for (let i = 0; i < u.length; i++) {
    const v = u[i];
    if (v == null) continue;
    if (hi < 0) { hi = lo = i; continue; }
    if (dir !== -1 && v > u[hi]!) hi = i;
    if (dir !== 1 && v < u[lo]!) lo = i;
    if (dir !== -1 && u[hi]! - v >= p) { turns.push({ i: hi, top: true }); dir = -1; lo = i; }
    else if (dir !== 1 && v - u[lo]! >= p) { turns.push({ i: lo, top: false }); dir = 1; hi = i; }
  }
  if (dir === 1) turns.push({ i: hi, top: true });

  const minFrames = (opts.minRepS ?? MIN_REP_S) * fps;
  const reps: Rep[] = [];
  for (let k = 0; k + 2 < turns.length; k++) {
    if (!turns[k].top) continue;
    const [a, turn, b] = [turns[k].i, turns[k + 1].i, turns[k + 2].i];
    const bottom = u[turn]!;
    // Last frame near the starting top before the descent, first frame near the ending top after it.
    let start = a, end = b;
    for (let i = a; i <= turn; i++) if (u[i] != null && u[i]! >= u[a]! - EDGE_SHARE * (u[a]! - bottom)) start = i;
    for (let i = b; i >= turn; i--) if (u[i] != null && u[i]! >= u[b]! - EDGE_SHARE * (u[b]! - bottom)) end = i;
    if (end - start < minFrames) continue;
    reps.push({ start, turn, end, concentricS: (fromTop ? end - turn : turn - start) / fps });
  }
  return reps;
}

/** Hip height for squat and deadlift, wrist height for bench; threshold 0.25 shin lengths. */
export function countReps(track: Track, lift: Lift) {
  const joint = lift === "bench" ? "wrist" : "hip";
  return segmentReps(track.pts[joint].map((p) => p?.y ?? null), track.fps, {
    minProminence: MIN_PROMINENCE_SHINS * track.lengths.shin,
    startsAt: lift === "deadlift" ? "bottom" : "top",
  });
}
