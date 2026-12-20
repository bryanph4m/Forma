import type { Rep } from "./segment";

export type Landmark = { x: number; y: number; visibility: number };

/** Landmarks at a fractional sample index, interpolated between the two nearest samples (normalized image coords). */
export function landmarksAt(frames: readonly (number[] | null)[], f: number): Landmark[] | null {
  const i = Math.floor(f), a = f - i;
  const p = frames[i], q = frames[i + 1];
  if (!p) return a > 0.5 && q ? unpack(q) : null;
  if (!q || a === 0) return unpack(p);
  return Array.from({ length: p.length / 4 }, (_, k) => ({
    x: p[k * 4] + (q[k * 4] - p[k * 4]) * a,
    y: p[k * 4 + 1] + (q[k * 4 + 1] - p[k * 4 + 1]) * a,
    visibility: Math.min(p[k * 4 + 3], q[k * 4 + 3]),
  }));
}

const unpack = (p: number[]) =>
  Array.from({ length: p.length / 4 }, (_, k) => ({ x: p[k * 4], y: p[k * 4 + 1], visibility: p[k * 4 + 3] }));

/**
 * Time-matches rep 1 to the selected rep for the ghost skeleton: the descent maps onto rep 1's
 * descent and the ascent onto its ascent, so both bottoms line up. Frame indices in, frame index out.
 */
export function ghostFrame(f: number, rep: Rep, rep1: Rep) {
  const map = (x: number, a0: number, a1: number, b0: number, b1: number) =>
    b0 + ((Math.min(Math.max(x, a0), a1) - a0) / Math.max(1, a1 - a0)) * (b1 - b0);
  return f <= rep.turn ? map(f, rep.start, rep.turn, rep1.start, rep1.turn) : map(f, rep.turn, rep.end, rep1.turn, rep1.end);
}
