import { expect, test } from "vitest";
import { CUES, faultText, formatMetric, METRICS } from "./cues";
import { SQUAT_RULES } from "./metrics/squat";

test("every squat rule has a label, a cue, an accessory and a filming tip", () => {
  for (const r of SQUAT_RULES) {
    expect(METRICS[r.metric]).toBeDefined();
    const c = CUES.squat[r.metric];
    expect(c.cue && c.accessory && c.filming && c.fault).toBeTruthy();
  }
});

test("cues never talk about injury", () => {
  const text = JSON.stringify(CUES).toLowerCase();
  for (const word of ["injur", "risk", "danger", "safe", "pain"]) expect(text).not.toContain(word);
});

test("fault wording", () => {
  const f = { metric: "torsoLean", value: 58, reason: "limit" as const, bound: 55, baseline: 40, baselineRep: 0 };
  expect(faultText("squat", f)).toBe("More forward lean than Hevy's demo");
  expect(faultText("squat", { ...f, metric: "hipsLead", reason: "drift", value: 1.4, bound: 1.1 })).toBe("Hips rose before the chest (changed vs rep 1)");
  expect(formatMetric("depth", 8.97)).toBe("+9.0°");
  expect(formatMetric("barOverMidfoot", 0.2)).toBe("0.20 shins");
});
