import { expect, test } from "vitest";
import { profileReps } from "./profile";
import { SQUAT } from "./profiles";
import { segmentReps } from "./segment";
import { dips, STAND, synthRun } from "./synth";
import { buildTrack } from "./track";

const squat = (reps: number, repS: number, depth: number, fps = 15, noise = 0) => {
  const dip = dips(fps, reps, repS, depth);
  const n = Math.round((reps * repS + 2) * fps);
  return buildTrack(
    synthRun(n, (i) => ({ hip: { x: STAND.hip.x, y: STAND.hip.y - dip(i) + (i % 2 ? noise : -noise) } }), { fps }),
  );
};

test("counts 5 squat reps with timing", () => {
  const reps = profileReps(squat(5, 2, 0.2), SQUAT);
  expect(reps).toHaveLength(5);
  for (const r of reps) {
    expect(r.start).toBeLessThan(r.turn);
    expect(r.turn).toBeLessThan(r.end);
    expect(r.concentricS).toBeCloseTo(1, 0);
  }
});

test("works at 10 and 30 fps", () => {
  expect(profileReps(squat(5, 2, 0.2, 10), SQUAT)).toHaveLength(5);
  expect(profileReps(squat(5, 2, 0.2, 30), SQUAT)).toHaveLength(5);
});

test("ignores wobble below 0.25 shin lengths, even with jitter", () => {
  // shin ≈ 0.222 → threshold ≈ 0.055
  expect(profileReps(squat(5, 2, 0.04), SQUAT)).toHaveLength(0);
  expect(profileReps(squat(5, 2, 0.2, 15, 0.01), SQUAT)).toHaveLength(5);
});

test("drops reps shorter than 0.6 s", () => {
  const sig = Array.from({ length: 60 }, (_, i) => Math.cos((2 * Math.PI * i) / 6)); // 0.4 s cycles at 15 fps
  expect(segmentReps(sig, 15, { minProminence: 0.5, startsAt: "top" })).toHaveLength(0);
  expect(segmentReps(sig, 15, { minProminence: 0.5, startsAt: "top", minRepS: 0.3 }).length).toBeGreaterThan(5);
});

test("deadlift reps run bottom → lockout → bottom", () => {
  // approach standing, set up low, then 3 pulls from the floor, finish on the floor
  const fps = 15;
  const sig = [
    ...Array(15).fill(1), // walking in
    ...Array(15).fill(0.6), // set up
    ...[0, 1, 2].flatMap(() => [...Array(15).fill(1), ...Array(15).fill(0.6)]),
  ];
  const reps = segmentReps(sig, fps, { minProminence: 0.1, startsAt: "bottom" });
  expect(reps).toHaveLength(3);
  expect(sig[reps[0].turn]).toBe(1);
  expect(sig[reps[0].start]).toBe(0.6);
});

test("skips missing frames instead of breaking reps", () => {
  const sig = Array.from({ length: 91 }, (_, i) => (i % 10 === 3 ? null : Math.cos((2 * Math.PI * i) / 30)));
  expect(segmentReps(sig, 15, { minProminence: 0.5, startsAt: "top" })).toHaveLength(3);
});

test("standing before and after the set isn't part of a rep", () => {
  const fps = 15;
  const sig = [...Array(60).fill(1), ...Array.from({ length: 30 }, (_, i) => Math.cos((2 * Math.PI * i) / 30)), ...Array(60).fill(1)];
  const [rep] = segmentReps(sig, fps, { minProminence: 0.5, startsAt: "top" });
  expect(rep.start).toBeGreaterThanOrEqual(59);
  expect(rep.end).toBeLessThanOrEqual(90);
  expect(rep.end - rep.start).toBeLessThan(32);
});
