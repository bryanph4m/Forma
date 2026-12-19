import { expect, test } from "vitest";
import { e1rmAt, epley, formatWeight } from "./shared";

test("Epley", () => {
  expect(epley(100, 5)).toBeCloseTo(116.67, 2);
});

test("e1RM uses the best work set in the 12 weeks up to the set, nothing later or older", () => {
  const h = (start: string, weightKg: number, reps: number, setType = "normal") => ({ start, setType, weightKg, reps });
  const history = [
    h("2026-12-01T10:00:00Z", 100, 5), // 116.7
    h("2026-12-10T10:00:00Z", 110, 3), // 121.0
    h("2026-12-10T10:05:00Z", 140, 1, "warmup"), // ignored: warm-up
    h("2026-12-20T10:00:00Z", 150, 3), // after the set: ignored
    h("2026-08-01T10:00:00Z", 160, 3), // older than 12 weeks: ignored
  ];
  expect(e1rmAt(history, "2026-12-15T10:00:00Z")).toBeCloseTo(121, 1);
  expect(e1rmAt(history, "2026-01-01T00:00:00Z")).toBeNull();
});

test("weights convert only for display, to 1 decimal", () => {
  expect(formatWeight(100, "kg")).toBe("100 kg");
  expect(formatWeight(100, "lb")).toBe("220.5 lb");
});
