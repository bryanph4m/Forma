import { expect, test } from "vitest";
import { assess, type Rule } from "./breakdown";

const rules: Rule[] = [
  { metric: "depth", max: 0 }, // absolute limit
  { metric: "lean", min: 20, max: 40, drift: 8 }, // mannequin 30 ± 10, +8 drift
  { metric: "lockout", min: 165, drift: -10 },
];
const rep = (depth: number | null, lean: number, lockout: number, confidence = 0.95) => ({
  confidence,
  values: { depth, lean, lockout },
});

test("all clean reps pass and there is no breakdown", () => {
  const r = assess([rep(-5, 25, 178), rep(-4, 28, 177)], rules);
  expect(r.reps.map((x) => x.status)).toEqual(["pass", "pass"]);
  expect(r.breakdownRep).toBeNull();
});

test("first rep over a limit is the breakdown rep", () => {
  const r = assess([rep(-5, 25, 178), rep(-3, 26, 178), rep(2, 27, 178), rep(4, 27, 178)], rules);
  expect(r.breakdownRep).toBe(2);
  expect(r.reps[2].findings[0]).toMatchObject({ metric: "depth", reason: "limit", bound: 0, value: 2 });
});

test("drift vs rep 1 fails even inside the absolute limit", () => {
  const r = assess([rep(-5, 22, 178), rep(-5, 31, 178)], rules); // +9° lean, limit 40 not crossed
  expect(r.reps[1].findings[0]).toMatchObject({ metric: "lean", reason: "drift", bound: 30, baselineRep: 0 });
});

test("negative drift means a drop: soft lockout", () => {
  const r = assess([rep(-5, 25, 180), rep(-5, 25, 175), rep(-5, 25, 169)], rules);
  expect(r.reps.map((x) => x.status)).toEqual(["pass", "pass", "fail"]);
});

test("low confidence is can't assess, never pass, and never the breakdown", () => {
  const r = assess([rep(-5, 25, 178), rep(9, 60, 100, 0.79), rep(1, 25, 178)], rules);
  expect(r.reps[1].status).toBe("cant_assess");
  expect(r.breakdownRep).toBe(2);
});

test("an unmeasured metric makes a rep can't assess unless something else failed", () => {
  expect(assess([rep(null, 25, 178)], rules).reps[0].status).toBe("cant_assess");
  expect(assess([rep(null, 60, 178)], rules).reps[0].status).toBe("fail");
});

test("baseline skips a rep 1 that can't be assessed", () => {
  const r = assess([rep(-5, 10, 178, 0.5), rep(-5, 22, 178), rep(-5, 31, 178)], rules);
  expect(r.reps[2].findings[0]).toMatchObject({ reason: "drift", baselineRep: 1 });
});

test("experimental metrics are ignored unless included", () => {
  const exp: Rule[] = [{ metric: "heel", max: 0.05, experimental: true }];
  const reps = [{ confidence: 0.9, values: { heel: 0.2 } }];
  expect(assess(reps, exp).reps[0].status).toBe("pass");
  expect(assess(reps, exp, { includeExperimental: true }).reps[0].status).toBe("fail");
});
