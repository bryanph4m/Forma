import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIFT_TITLES, LIFTS } from "../../convex/shared";
import { guideSlug } from "../guides";
import type { PoseRun } from "../pose";
import { analyze } from "./analyze";
import { patternFor } from "./patterns";
import { PROFILES } from "./profiles";

// Every guide video's mannequin must do the exercise the way Forma judges it: its joints, projected through the render
// camera (guides/blender/guides.py writes guides/landmarks/<slug>.json), run through Forma's own analysis for that
// exercise. Three loops at the app's 15 fps make a set of three reps: all three found, the camera setup accepted,
// every rule passed.

const DIR = "guides/landmarks";
const guides = readdirSync(DIR).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(`${DIR}/${f}`, "utf8")) as PoseRun & { title: string });

const judgeFor = (title: string) => {
  const lift = LIFTS.find((l) => LIFT_TITLES[l] === title);
  return lift ? PROFILES[lift] : patternFor(title);
};

describe("guide mannequins pass Forma's own rules", () => {
  it("has guides to check", () => expect(guides.length).toBeGreaterThan(0));

  for (const g of guides) {
    it(`${g.title} (${g.clip})`, () => {
      // The video is shown for exactly this Hevy title, and it exists.
      expect(g.clip).toBe(guideSlug(g.title));
      expect(existsSync(`public/guides/${g.clip}.webp`) && existsSync(`public/guides/${g.clip}.jpg`)).toBe(true);
      const profile = judgeFor(g.title);
      expect(profile, "Forma judges this exercise with rules").toBeTruthy();
      const step = Math.round(g.fps / 15);
      const frames = [...g.frames, ...g.frames, ...g.frames].filter((_, i) => i % step === 0);
      const a = analyze({ ...g, fps: g.fps / step, frames }, { profile, reference: null });
      expect(a.camera.problems).toEqual([]);
      expect(a.reps).toHaveLength(3);
      const failed = a.stored.flatMap((r, i) => r.findings.map((f) => `rep ${i + 1}: ${f.metric} ${f.value.toFixed(2)} (${f.reason} ${f.bound.toFixed(2)})`));
      expect(failed).toEqual([]);
      expect(a.stored.map((r) => r.status)).toEqual(["pass", "pass", "pass"]);
    });
  }
});
