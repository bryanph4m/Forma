import { expect, test } from "vitest";
import { cameraCheck } from "./camera";
import { cameraSetup } from "./profile";
import { SQUAT } from "./profiles";
import { STAND, synthRun } from "./synth";
import type { Joint, Pt } from "./track";

const stand = (o: Parameters<typeof synthRun>[2] = {}, pose: (i: number) => Partial<Record<Joint, Pt>> = () => ({})) =>
  synthRun(30, pose, o);
const codes = (r: ReturnType<typeof cameraCheck>) => r.problems.map((p) => p.code);

test("a clean side view passes", () => {
  expect(cameraCheck(stand(), cameraSetup(SQUAT))).toEqual({ ok: true, problems: [] });
});

test("no person", () => {
  const run = { ...stand(), frames: Array(30).fill(null) };
  expect(codes(cameraCheck(run))).toEqual(["no_person"]);
});

test("feet cut off: squat needs heel and toe in the frame", () => {
  // Like IMG_8490: heel and toe just below the bottom edge, ankle still in.
  const low = Object.fromEntries(Object.entries(STAND).map(([j, p]) => [j, { x: p.x, y: p.y - 0.07 }]));
  const cut = stand({}, () => low);
  expect(cameraCheck(cut).ok).toBe(true); // plan's default: ankles and wrists only
  const r = cameraCheck(cut, cameraSetup(SQUAT));
  expect(codes(r)).toEqual(["not_visible"]);
  expect(r.problems[0].message).toMatch(/feet/);
});

test("hands hidden", () => {
  const r = cameraCheck(stand({ vis: (_, j) => (j === "wrist" ? 0.3 : 0.95) }));
  expect(codes(r)).toEqual(["not_visible"]);
  expect(r.problems[0].message).toMatch(/wrists/);
});

test("lifter too small in the frame", () => {
  const tiny = Object.fromEntries(Object.entries(STAND).map(([j, p]) => [j, { x: 0.5 + (p.x - 0.5) * 0.3, y: 0.3 + p.y * 0.3 }]));
  expect(codes(cameraCheck(stand({}, () => tiny)))).toEqual(["too_small"]);
});

test("front view: shoulders wide apart", () => {
  const run = stand();
  for (const f of run.frames) {
    f![12 * 4] += 0.15 / (run.width / run.height); // right shoulder 0.15 frame heights from the left one, torso ~0.3
  }
  expect(codes(cameraCheck(run))).toEqual(["not_side"]);
});

test("someone else in the frame", () => {
  expect(codes(cameraCheck({ ...stand(), people: 2 }))).toEqual(["several_people"]);
});
