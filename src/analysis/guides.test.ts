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

// Guides that show correct form but that Forma's current rules can't read, with why. Each stays a failing test (it.fails),
// so fixing the rule shows up here. These are findings about the patterns, not about the guides.
const KNOWN: Record<string, string> = {
  "scapular-pull-ups": "with straight arms the shoulder joints barely move (about 2 cm), below the rise the pattern needs and below what its rep detection can see",
  "leg-press-machine": "on a 45° sled the knee's height peaks halfway through the press, so a knee-height signal counts each rep twice",
  "single-leg-press-machine": "the same 45° sled as the leg press: the knee's height peaks halfway through the press, so reps are miscounted",
  "bicep-curl-suspension": "the upper arms point up at the anchor, so the wrist is highest halfway through the curl (forearm vertical) and the wrist-height signal counts each rep twice",
};

// Loops that hold more than one rep.
const REPS_PER_LOOP: Record<string, number> = { "walking-lunge": 2, "walking-lunge-dumbbell": 2, "walking-lunge-sandbag": 2 };

const judgeFor = (title: string) => {
  const lift = LIFTS.find((l) => LIFT_TITLES[l] === title);
  return lift ? PROFILES[lift] : patternFor(title);
};

describe("guide mannequins pass Forma's own rules", () => {
  it("has guides to check", () => expect(guides.length).toBeGreaterThan(0));

  for (const g of guides) {
    (KNOWN[g.clip] ? it.fails : it)(`${g.title} (${g.clip})${KNOWN[g.clip] ? ` — known: ${KNOWN[g.clip]}` : ""}`, () => {
      // The video is shown for exactly this Hevy title, and it exists.
      expect(g.clip).toBe(guideSlug(g.title));
      expect(existsSync(`public/guides/${g.clip}.webp`) && existsSync(`public/guides/${g.clip}.jpg`)).toBe(true);
      const profile = judgeFor(g.title);
      expect(profile, "Forma judges this exercise with rules").toBeTruthy();
      const step = Math.round(g.fps / 15);
      const frames = [...g.frames, ...g.frames, ...g.frames].filter((_, i) => i % step === 0);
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
