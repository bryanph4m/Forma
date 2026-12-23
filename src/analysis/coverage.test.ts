import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { stateOfTitle } from "./state";

// Every one of Hevy's 451 built-in exercises shows one clear state (Phase 3's finish line).
const { titles } = JSON.parse(readFileSync("fixtures/hevy-exercises.json", "utf8")) as { titles: string[] };

test("every Hevy exercise has a state, and every can't-check one says why", () => {
  expect(titles).toHaveLength(451);
  const count: Record<string, number> = {};
  for (const t of titles) {
    const s = stateOfTitle(t);
    count[s.kind] = (count[s.kind] ?? 0) + 1;
    if (s.kind === "cant") expect(s.reason, t).toMatch(/\w/);
  }
  console.log("coverage", JSON.stringify(count));
  expect(count.beta + count.cant + count.record).toBe(451);
});
