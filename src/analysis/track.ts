import type { PoseRun } from "../pose";

// Pipeline steps 2, 4 and 5: pick a side, mirror so the lifter faces right, clean,
// smooth, and express everything in frame heights. Lift-agnostic.

export const JOINTS = ["shoulder", "elbow", "wrist", "hip", "knee", "ankle", "heel", "toe"] as const;
export type Joint = (typeof JOINTS)[number];
export type Side = "left" | "right";
export type Pt = { x: number; y: number };

// MediaPipe Pose landmark indices.
export const INDEX: Record<Side, Record<Joint, number>> = {
  left: { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31 },
  right: { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32 },
};
const NOSE = 0;
const EAR: Record<Side, number> = { left: 7, right: 8 };

export const VIS_MIN = 0.5;
export const MAX_GAP = 3;

/**
 * One Euro filter settings (positions in frame heights). Tuned Dec 18 on the first squat
 * clip: beta 10 leaves squat bottoms within 0.1° of the raw landmarks and cuts
 * frame-to-frame jitter by a third. Beta 0.5 read bottoms 5° shallow. Retune on more clips.
 */
export type Smoothing = { minCutoff: number; beta: number; dCutoff: number };
export const DEFAULT_SMOOTHING: Smoothing = { minCutoff: 1, beta: 10, dCutoff: 1 };

export type View = "side" | "front";
export type SideSeries = { pts: Record<Joint, (Pt | null)[]>; seen: Record<Joint, boolean[]> };

export type Track = {
  fps: number;
  view: View;
  /** The better-tracked side. In side view, pts and seen are this side. */
  side: Side;
  /** True when the clip had the lifter facing left and x was flipped. */
  mirrored: boolean;
  /** Frame width ÷ height: x runs 0..aspect. toVideo() undoes the mirroring and scaling. */
  aspect: number;
  /** Per joint, per frame: frame heights, y up, lifter facing +x. null = not usable. */
  pts: Record<Joint, (Pt | null)[]>;
  /** Raw visibility passed before gap filling. Rep confidence is built from this. */
  seen: Record<Joint, boolean[]>;
  /** Both sides (the person's own left and right), for front view and generic analysis. */
  sides: Record<Side, SideSeries>;
  /** Medians over the clip, in frame heights. NaN when never seen. */
  lengths: { shin: number; upperArm: number; torso: number };
};

type RunLike = Pick<PoseRun, "fps" | "width" | "height" | "frames">;

/** Landmark i of a raw frame lies inside the image (normalized coords in [0, 1]). */
export const inFrame = (f: number[], i: number) =>
  f[i * 4] >= 0 && f[i * 4] <= 1 && f[i * 4 + 1] >= 0 && f[i * 4 + 1] <= 1;

export const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function buildTrack(run: RunLike, smoothing = DEFAULT_SMOOTHING, view: View = "side"): Track {
  const aspect = run.width / run.height;
  const raw = (f: number[] | null, i: number) =>
    f && { x: f[i * 4] * aspect, y: 1 - f[i * 4 + 1], v: f[i * 4 + 3], inFrame: inFrame(f, i) };
  // A point outside the image is MediaPipe's guess, not an observation (feet cut off reported at visibility 0.8).
  const usable = (p: ReturnType<typeof raw>) => !!p && p.v >= VIS_MIN && p.inFrame;

  // Step 2a: the side with higher average visibility (missing frames count as 0).
  const meanVis = (side: Side) =>
    run.frames.reduce((s, f) => s + JOINTS.reduce((t, j) => t + (raw(f, INDEX[side][j])?.v ?? 0), 0), 0);
  const side: Side = meanVis("left") >= meanVis("right") ? "left" : "right";
  const idx = INDEX[side];

  // Step 2b: facing direction from toe vs heel, falling back to nose vs ear.
  const facing = (a: number, b: number) =>
    median(
      run.frames.flatMap((f) => {
        const p = raw(f, a), q = raw(f, b);
        return usable(p) && usable(q) ? [p!.x - q!.x] : [];
      }),
    );
  let dir = facing(idx.toe, idx.heel);
  if (Number.isNaN(dir)) dir = facing(NOSE, EAR[side]);
  // ponytail: with neither feet nor face visible we assume facing right; the camera check rejects those clips anyway.
  // Front view faces the camera: no mirroring.
  const mirrored = view === "side" && dir < 0;

  const series = (s: Side): SideSeries => {
    const pts = {} as SideSeries["pts"];
    const seen = {} as SideSeries["seen"];
    for (const j of JOINTS) {
      const raws = run.frames.map((f) => {
        const p = raw(f, INDEX[s][j]);
        return usable(p) ? { x: mirrored ? aspect - p!.x : p!.x, y: p!.y } : null;
      });
      seen[j] = raws.map((p) => p !== null);
      pts[j] = smooth(fillGaps(raws), run.fps, smoothing);
    }
    return { pts, seen };
  };
  const sides = { left: series("left"), right: series("right") };
  const { pts } = sides[side];

  const lengthOf = (a: Joint, b: Joint) =>
    median(pts[a].flatMap((p, i) => (p && pts[b][i] ? [Math.hypot(p.x - pts[b][i]!.x, p.y - pts[b][i]!.y)] : [])));

  return {
    fps: run.fps,
    view,
    side,
    mirrored,
    aspect,
    pts,
    seen: sides[side].seen,
    sides,
    lengths: { shin: lengthOf("knee", "ankle"), upperArm: lengthOf("shoulder", "elbow"), torso: lengthOf("shoulder", "hip") },
  };
}

/** A Track point back in the video's normalized image coordinates (0..1, y down), for drawing over the video. */
export const toVideo = (t: Pick<Track, "mirrored" | "aspect">, p: Pt): Pt => ({ x: (t.mirrored ? t.aspect - p.x : p.x) / t.aspect, y: 1 - p.y });

/** Linear fill of interior gaps of MAX_GAP frames or fewer. */
export function fillGaps(series: (Pt | null)[]): (Pt | null)[] {
  const out = [...series];
  let last = -1;
  for (let i = 0; i < out.length; i++) {
    if (!out[i]) continue;
    const gap = i - last - 1;
    if (last >= 0 && gap > 0 && gap <= MAX_GAP) {
      const a = out[last]!, b = out[i]!;
      for (let k = 1; k <= gap; k++) {
        const t = k / (gap + 1);
        out[last + k] = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
    }
    last = i;
  }
  return out;
}

/**
 * One Euro filter run forward and backward, averaged. Clips are processed after
 * recording, so the two passes cancel each other's lag and turning points stay on
 * the right frame.
 */
export function smooth(series: (Pt | null)[], fps: number, s: Smoothing): (Pt | null)[] {
  const fwd = oneEuro(series, fps, s);
  const bwd = oneEuro([...series].reverse(), fps, s).reverse();
  return fwd.map((p, i) => p && { x: (p.x + bwd[i]!.x) / 2, y: (p.y + bwd[i]!.y) / 2 });
}

/** One Euro filter on x and y, restarting after every gap. */
function oneEuro(series: (Pt | null)[], fps: number, s: Smoothing): (Pt | null)[] {
  const alpha = (cutoff: number) => 1 / (1 + fps / (2 * Math.PI * cutoff));
  const out: (Pt | null)[] = [];
  let prev: { x: number; y: number; dx: number; dy: number } | null = null;
  for (const p of series) {
    if (!p) {
      prev = null;
      out.push(null);
      continue;
    }
    if (!prev) prev = { x: p.x, y: p.y, dx: 0, dy: 0 };
    else {
      const ad = alpha(s.dCutoff);
      const dx: number = prev.dx + ad * ((p.x - prev.x) * fps - prev.dx);
      const dy: number = prev.dy + ad * ((p.y - prev.y) * fps - prev.dy);
      prev = {
        x: prev.x + alpha(s.minCutoff + s.beta * Math.abs(dx)) * (p.x - prev.x),
        y: prev.y + alpha(s.minCutoff + s.beta * Math.abs(dy)) * (p.y - prev.y),
        dx,
        dy,
      };
    }
    out.push({ x: prev.x, y: prev.y });
  }
  return out;
}

/** Pipeline step 7: share of frames in [from, to] where every needed joint passed visibility. */
export function seenShare(track: Track, joints: readonly Joint[], from: number, to: number) {
  let ok = 0;
  for (let i = from; i <= to; i++) if (joints.every((j) => track.seen[j][i])) ok++;
  return to >= from ? ok / (to - from + 1) : 0;
}
