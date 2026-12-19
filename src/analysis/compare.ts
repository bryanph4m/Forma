// Landmark agreement between two runs of the same clip (GPU vs CPU delegate).
// Target from the plan: under 1% of frame height, otherwise force CPU.

type Frames = (number[] | null)[];

/** Distances as a share of frame height, over landmarks both runs see with visibility >= 0.5. */
export function landmarkDiff(a: Frames, b: Frames, width: number, height: number) {
  const aspect = width / height;
  const d: number[] = [];
  for (let f = 0; f < Math.min(a.length, b.length); f++) {
    const fa = a[f], fb = b[f];
    if (!fa || !fb) continue;
    for (let i = 0; i < fa.length; i += 4) {
      if (fa[i + 3] < 0.5 || fb[i + 3] < 0.5) continue;
      d.push(Math.hypot((fa[i] - fb[i]) * aspect, fa[i + 1] - fb[i + 1]));
    }
  }
  if (!d.length) return null;
  d.sort((x, y) => x - y);
  return {
    points: d.length,
    mean: d.reduce((s, x) => s + x, 0) / d.length,
    p95: d[Math.floor(d.length * 0.95)],
    max: d[d.length - 1],
  };
}

/** Share of frames with a pose, and the longest run of frames without one. */
export function coverage(frames: Frames) {
  let found = 0, gap = 0, longestGap = 0;
  for (const f of frames) {
    if (f) { found++; gap = 0; } else longestGap = Math.max(longestGap, ++gap);
  }
  return { detected: frames.length ? found / frames.length : 0, longestGap };
}
