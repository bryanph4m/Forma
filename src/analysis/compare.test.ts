import { expect, test } from "vitest";
import { coverage, landmarkDiff } from "./compare";

const frame = (x: number, y: number, vis = 1) => Array.from({ length: 33 }, () => [x, y, 0, vis]).flat();

test("landmarkDiff measures in frame heights, fixing aspect ratio", () => {
  // 0.01 of width on a 640x360 frame = 0.01 * 640/360 of height
  const r = landmarkDiff([frame(0.5, 0.5)], [frame(0.51, 0.5)], 640, 360)!;
  expect(r.mean).toBeCloseTo(0.01 * (640 / 360));
  expect(r.points).toBe(33);
});

test("landmarkDiff skips missing frames and low-visibility points", () => {
  expect(landmarkDiff([null, frame(0, 0, 0.2)], [frame(0, 0), frame(1, 1)], 1, 1)).toBeNull();
});

test("coverage counts detections and the longest gap", () => {
  expect(coverage([[1], null, null, [1], null])).toEqual({ detected: 0.4, longestGap: 2 });
});
