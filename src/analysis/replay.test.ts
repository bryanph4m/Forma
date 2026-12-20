import { expect, test } from "vitest";
import { ghostFrame, landmarksAt } from "./replay";

const frame = (x: number, vis = 1) => Array.from({ length: 33 }, () => [x, 0.5, 0, vis]).flat();

test("landmarks interpolate between the 15 fps samples", () => {
  const frames = [frame(0.2), frame(0.4, 0.6)];
  expect(landmarksAt(frames, 0)![0].x).toBeCloseTo(0.2);
  expect(landmarksAt(frames, 0.5)![0].x).toBeCloseTo(0.3);
  expect(landmarksAt(frames, 0.5)![0].visibility).toBe(0.6); // the weaker of the two
  expect(landmarksAt([null, frame(0.4)], 0.7)![0].x).toBeCloseTo(0.4); // nearest sample across a gap
  expect(landmarksAt([frame(0.2), null], 2)).toBeNull();
});

test("the ghost lines rep 1's bottom up with the selected rep's bottom", () => {
  const rep1 = { start: 10, turn: 20, end: 30, concentricS: 0 };
  const rep3 = { start: 50, turn: 70, end: 80, concentricS: 0 }; // slower descent
  expect(ghostFrame(50, rep3, rep1)).toBe(10);
  expect(ghostFrame(60, rep3, rep1)).toBe(15);
  expect(ghostFrame(70, rep3, rep1)).toBe(20);
  expect(ghostFrame(75, rep3, rep1)).toBe(25);
  expect(ghostFrame(90, rep3, rep1)).toBe(30); // clamped after the rep
});
