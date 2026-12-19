import { describe, expect, test } from "vitest";
import { angleAt, elevation, lean } from "./geometry";
import { STAND, synthRun } from "./synth";
import { buildTrack, fillGaps, seenShare, smooth, DEFAULT_SMOOTHING } from "./track";

const still = (o: Parameters<typeof synthRun>[2] = {}) => buildTrack(synthRun(30, () => ({}), o));

describe("buildTrack", () => {
  test("picks the side with higher visibility", () => {
    expect(still({ side: "left" }).side).toBe("left");
    expect(still({ side: "right" }).side).toBe("right");
  });

  test("works in frame heights with y up, fixing aspect ratio", () => {
    const t = still({ width: 1080, height: 1920 });
    expect(t.pts.hip[10]!.x).toBeCloseTo(STAND.hip.x);
    expect(t.pts.shoulder[10]!.y).toBeCloseTo(STAND.shoulder.y);
    expect(t.lengths.shin).toBeCloseTo(Math.hypot(0.03, 0.22));
  });

  test("mirrors a lifter facing left so they face right", () => {
    const t = still({ facingLeft: true });
    expect(t.mirrored).toBe(true);
    expect(t.pts.toe[5]!.x).toBeGreaterThan(t.pts.heel[5]!.x);
    expect(t.pts.knee[5]!.x).toBeCloseTo(STAND.knee.x);
    expect(still().mirrored).toBe(false);
  });

  test("treats points outside the image as unseen, however visible MediaPipe says they are", () => {
    // portrait 9:16 is 0.5625 frame heights wide; the synthetic toe sits at x 0.62
    const t = still({ width: 1080, height: 1920 });
    expect(t.seen.toe.some(Boolean)).toBe(false);
    expect(t.pts.toe.every((p) => p === null)).toBe(true);
    expect(t.seen.heel.every(Boolean)).toBe(true);
  });

  test("drops low-visibility points, fills gaps of 3 frames, keeps longer gaps", () => {
    const vis = (i: number) => ((i >= 5 && i <= 7) || (i >= 15 && i <= 18) ? 0.3 : 0.95);
    const t = still({ vis });
    expect(t.seen.hip[6]).toBe(false);
    expect(t.pts.hip[6]).not.toBeNull(); // 3-frame gap filled
    expect(t.pts.hip[16]).toBeNull(); // 4-frame gap kept
    expect(seenShare(t, ["hip", "knee"], 0, 9)).toBeCloseTo(0.7);
  });
});

test("fillGaps interpolates linearly", () => {
  const filled = fillGaps([{ x: 0, y: 0 }, null, { x: 2, y: 4 }]);
  expect(filled[1]).toEqual({ x: 1, y: 2 });
});

test("smoothing damps jitter but keeps a rep's depth", () => {
  const fps = 15;
  const jitter = Array.from({ length: 60 }, (_, i) => ({ x: 0, y: 0.5 + (i % 2 ? 0.01 : -0.01) }));
  const s = smooth(jitter, fps, DEFAULT_SMOOTHING).slice(20).map((p) => p!.y);
  expect(Math.max(...s) - Math.min(...s)).toBeLessThan(0.01);

  // 2 s rep, 0.2 deep: the smoothed bottom should keep at least 90% of the depth
  const rep = Array.from({ length: 60 }, (_, i) => ({ x: 0, y: 0.5 - 0.1 * (1 - Math.cos((2 * Math.PI * i) / 30)) }));
  const ys = smooth(rep, fps, DEFAULT_SMOOTHING).map((p) => p!.y);
  expect(0.5 - Math.min(...ys)).toBeGreaterThan(0.18);
  // and doesn't lag: the smoothed bottom lands on the true bottom (frames 15 and 45)
  expect(ys.indexOf(Math.min(...ys.slice(0, 30)))).toBe(15);
});

test("geometry", () => {
  const o = { x: 0, y: 0 };
  expect(angleAt({ x: 1, y: 0 }, o, { x: 0, y: 1 })).toBeCloseTo(90);
  expect(angleAt({ x: -1, y: 0 }, o, { x: 1, y: 0 })).toBeCloseTo(180);
  expect(elevation({ x: 0, y: 0 }, { x: -1, y: 1 })).toBeCloseTo(45); // hip above knee, either side
  expect(elevation({ x: 0, y: 0 }, { x: 1, y: -0.1 })).toBeLessThan(0); // below parallel
  expect(lean(o, { x: 1, y: 1 })).toBeCloseTo(45); // leaning forward
  expect(lean(o, { x: -1, y: 1 })).toBeCloseTo(-45);
});
