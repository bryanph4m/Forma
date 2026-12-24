import { expect, test } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";

// Each guide video, as the app would see a user's clip: MediaPipe on the rendered frames (the same runPose as Check form),
// then Forma's analysis for that exercise on three loops. src/analysis/guides.test.ts checks the mannequin's own joints
// (ground truth) and must always pass; this shows what MediaPipe makes of the same movement.

// Known gaps between the mannequin's true joints and what MediaPipe reads (Dec 23). They're measurement limits that real
// side-view clips share, not form faults, so these runs are expected to fail until the rules or the camera advice change.
const KNOWN: Record<string, string> = {
  "squat-barbell": "the near plate hides the near hand (camera check: wrists not visible), and MediaPipe reads depth about 15° shallower than the true thigh angle",
  "bench-press-barbell": "the near plate hides the wrists at lockout, so MediaPipe's guess reads lockout 164° and bar path 0.32 (true: 178°, 0.01)",
};

// About 20 s of MediaPipe per guide: by default the three pilot guides; GUIDES_MEDIAPIPE=all checks every one.
const PILOT = ["squat-barbell", "bench-press-barbell", "bicep-curl-dumbbell"];
const guides = readdirSync("guides/landmarks").filter((f) => f.endsWith(".json"))
  .map((f) => ({ slug: f.slice(0, -5), title: (JSON.parse(readFileSync(`guides/landmarks/${f}`, "utf8")) as { title: string }).title }))
  .filter((g) => process.env.GUIDES_MEDIAPIPE === "all" || PILOT.includes(g.slug));

for (const { slug, title } of guides) {
  test(`${title}: MediaPipe tracks the mannequin and Forma passes it`, async ({ page, browserName }) => {
    test.skip(browserName === "webkit", "Playwright's WebKit on Windows decodes no video.");
    test.fail(!!KNOWN[slug], KNOWN[slug]);
    await page.goto("/?mock#/lab");
    const result = await page.evaluate(async ({ slug, title }) => {
      const { runPose } = await import("/src/pose.ts");
      const { analyze } = await import("/src/analysis/analyze.ts");
      const { PROFILES } = await import("/src/analysis/profiles.ts");
      const { patternFor } = await import("/src/analysis/patterns.ts");
      const video = document.createElement("video");
      video.src = `/guides/video/${slug}.mp4`; // served from the project folder by the dev server
      document.body.append(video);
      const run = await runPose(video, { clip: slug, model: "lite", delegate: "CPU", fps: 15 }, () => {});
      const lift = ({ "Squat (Barbell)": "squat", "Bench Press (Barbell)": "bench", "Deadlift (Barbell)": "deadlift" } as Record<string, keyof typeof PROFILES>)[title];
      const profile = lift ? PROFILES[lift] : patternFor(title);
      const a = analyze({ ...run, frames: [...run.frames, ...run.frames, ...run.frames] }, { profile, reference: null });
      return {
        seen: run.frames.filter(Boolean).length / run.frames.length, camera: a.camera.problems.map((p) => p.message), reps: a.reps.length,
        reps3: a.stored.map((r) => ({ status: r.status, findings: r.findings.map((f) => f.metric), values: r.values })),
      };
    }, { slug, title });
    console.log(slug, JSON.stringify(result));
    expect(result.reps).toBe(3); // reps are found either way
    expect(result.seen).toBeGreaterThan(0.95);
    expect(result.camera).toEqual([]);
    expect(result.reps3.map((r) => r.status)).toEqual(["pass", "pass", "pass"]);
  });
}
