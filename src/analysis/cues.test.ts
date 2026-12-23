import { expect, test } from "vitest";
import { faultText, formatMetric } from "./cues";
import { PROFILES } from "./profiles";

test("every expert metric has a label, a unit, a cue, an accessory and a filming tip", () => {
  for (const p of Object.values(PROFILES))
    for (const m of p.metrics) {
      expect(m.label && m.unit).toBeTruthy();
      expect(m.cue?.cue && m.cue.accessory && m.cue.filming && m.cue.fault).toBeTruthy();
    }
});

test("cues never talk about injury", () => {
  const text = JSON.stringify(PROFILES).toLowerCase();
  for (const word of ["injur", "risk", "danger", "safe", "pain"]) expect(text).not.toContain(word);
});

test("fault wording", () => {
  const f = { metric: "torsoLean", value: 58, reason: "limit" as const, bound: 55, baseline: 40, baselineRep: 0 };
  expect(faultText(PROFILES.squat, f)).toBe("More forward lean than Hevy's demo");
  // A drift finding is inside the limit: it says what changed, not the limit's fault.
  expect(faultText(PROFILES.squat, { ...f, metric: "hipsLead", reason: "drift", value: 1.4, bound: 1.1 })).toBe("your hips rise ahead of your chest more than on rep 1");
  expect(formatMetric(PROFILES.squat, "depth", 8.97)).toBe("+9.0°");
  expect(formatMetric(PROFILES.squat, "barOverMidfoot", 0.2)).toBe("0.20 shins");
  expect(formatMetric(PROFILES.deadlift, "lockoutHip", 168.4)).toBe("168.4°"); // a joint angle has no sign
});
