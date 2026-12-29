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
// exercise. Three loops at the app's 15 fps make a set of three reps (or one unbroken hold): all found, the camera
// setup accepted, every rule passed.

const DIR = "guides/landmarks";
const guides = readdirSync(DIR).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(`${DIR}/${f}`, "utf8")) as PoseRun & { title: string });

// Loops that start at the far end of the rep (the sled down). A set starts with the legs straight, so these are read
// from half a loop in; a loop has no start of its own.
const STARTS_AT_TURN = new Set(["leg-press-machine", "single-leg-press-machine"]);

// Loops that hold more than one rep.
const REPS_PER_LOOP: Record<string, number> = { "walking-lunge": 2, "walking-lunge-dumbbell": 2, "walking-lunge-sandbag": 2 };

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
      const from = STARTS_AT_TURN.has(g.clip) ? Math.round(g.frames.length / 2 / step) * step : 0;
      const loop = [...g.frames.slice(from), ...g.frames.slice(0, from)];
      const frames = [...loop, ...loop, ...loop].filter((_, i) => i % step === 0);
      const a = analyze({ ...g, fps: g.fps / step, frames }, { profile, reference: null });
      expect(a.camera.problems).toEqual([]);
      // a hold is one long "rep": three loops are one unbroken hold; a walking lunge's loop is two strides (left, right)
      const want = profile!.hold ? 1 : 3 * (REPS_PER_LOOP[g.clip] ?? 1);
      expect(a.reps).toHaveLength(want);
      const failed = a.stored.flatMap((r, i) => r.findings.map((f) => `rep ${i + 1}: ${f.metric} ${f.value.toFixed(2)} (${f.reason} ${f.bound.toFixed(2)})`));
      expect(failed).toEqual([]);
      expect(a.stored.map((r) => r.status)).toEqual(Array(want).fill("pass"));
    });
  }
});
