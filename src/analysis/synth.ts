// Test helper: builds a PoseRun from joint positions given in Track space
// (frame heights, y up, facing right), the inverse of buildTrack.
import type { PoseRun } from "../pose";
import { INDEX, JOINTS, type Joint, type Pt, type Side } from "./track";

export const STAND: Record<Joint, Pt> = {
  toe: { x: 0.62, y: 0.05 },
  heel: { x: 0.5, y: 0.05 },
  ankle: { x: 0.52, y: 0.08 },
  knee: { x: 0.55, y: 0.3 },
  hip: { x: 0.5, y: 0.52 },
  elbow: { x: 0.55, y: 0.67 },
  shoulder: { x: 0.52, y: 0.82 },
  wrist: { x: 0.6, y: 0.55 },
};

export function synthRun(
  n: number,
  pose: (i: number) => Partial<Record<Joint, Pt>>,
  o: { fps?: number; width?: number; height?: number; side?: Side; facingLeft?: boolean; vis?: (i: number, j: Joint) => number; otherSideVis?: number } = {},
): PoseRun {
  const { fps = 15, width = 1920, height = 1080, side = "left" } = o; // landscape: the figure fits inside the frame
  const aspect = width / height;
  const other: Side = side === "left" ? "right" : "left";
  const frames = Array.from({ length: n }, (_, i) => {
    const f = new Array(33 * 4).fill(0);
    const p = { ...STAND, ...pose(i) };
    // Untracked landmarks (face, hands) sit at the head, unseen.
    for (let k = 0; k < 33; k++) {
      f[k * 4] = (o.facingLeft ? aspect - p.shoulder.x : p.shoulder.x) / aspect;
      f[k * 4 + 1] = 1 - (p.shoulder.y + 0.1);
    }
    for (const j of JOINTS) {
      const x = (o.facingLeft ? aspect - p[j].x : p[j].x) / aspect;
      for (const [s, v] of [[side, o.vis?.(i, j) ?? 0.95], [other, o.otherSideVis ?? 0.3]] as const) {
        const k = INDEX[s][j] * 4;
        f[k] = x;
        f[k + 1] = 1 - p[j].y;
        f[k + 3] = v;
      }
    }
    return f;
  });
  return { clip: "synthetic", fps, width, height, model: "lite", delegate: "CPU", ms: 0, frames };
}

/** Hip height for a squat-like motion: standing, then `reps` dips of `depth` lasting `repS` each. */
export const dips = (fps: number, reps: number, repS: number, depth: number, leadS = 1) => (i: number) => {
  const t = i / fps - leadS;
  if (t < 0 || t > reps * repS) return 0;
  return depth * (1 - Math.cos((2 * Math.PI * t) / repS)) / 2;
};
