import type { PoseRun } from "../pose";
import { INDEX, inFrame, median, type Joint, type Side } from "./track";

// Pipeline step 1: check the camera setup on the first 2 s and say how to fix it.

export const CHECK_S = 2;
export const CHECK_VIS = 0.6;
export const MIN_SIZE = 0.4; // lifter's longest side, in frame heights
export const MAX_SHOULDER_RATIO = 0.35; // shoulder width ÷ shoulder-to-hip length; above this it's not a side view
const PASS_SHARE = 0.8; // a joint must pass in this share of the checked frames

export type CameraProblem = {
  code: "no_person" | "several_people" | "not_visible" | "too_small" | "not_side";
  message: string;
};

const FEET: readonly Joint[] = ["ankle", "heel", "toe"];

/** Longest side of the pose's outline (landmarks inside the image), in frame heights. */
export function poseSize(xy: { x: number; y: number }[], aspect: number) {
  const pts = xy.filter((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
  if (!pts.length) return 0;
  const xs = pts.map((p) => p.x * aspect), ys = pts.map((p) => p.y);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

export function cameraCheck(
  run: Pick<PoseRun, "fps" | "width" | "height" | "frames" | "people">,
  needed: readonly Joint[] = ["ankle", "wrist"],
): { ok: boolean; problems: CameraProblem[] } {
  const aspect = run.width / run.height;
  const window = run.frames.slice(0, Math.max(1, Math.ceil(CHECK_S * run.fps)));
  const found = window.filter((f): f is number[] => !!f);
  const problems: CameraProblem[] = [];

  if (found.length < window.length / 2)
    return {
      ok: false,
      problems: [{ code: "no_person", message: "We couldn't find you in the first 2 seconds. Start recording with your whole body in the frame." }],
    };

  if ((run.people ?? 1) > 1)
    problems.push({ code: "several_people", message: "Someone else is in the frame. Film so only you are in view, or move closer to them so they're out of shot." });

  const vis = (f: number[], i: number) => f[i * 4 + 3];
  const sideScore = (s: Side) => found.reduce((t, f) => t + Object.values(INDEX[s]).reduce((u, i) => u + vis(f, i), 0), 0);
  const idx = INDEX[sideScore("left") >= sideScore("right") ? "left" : "right"];

  const missing = needed.filter(
    (j) => found.filter((f) => vis(f, idx[j]) >= CHECK_VIS && inFrame(f, idx[j])).length < PASS_SHARE * found.length,
  );
  if (missing.some((j) => FEET.includes(j)))
    problems.push({ code: "not_visible", message: "Your feet are cut off or hidden. Move the camera back or tilt it down so both feet are in the frame." });
  if (missing.some((j) => !FEET.includes(j)))
    problems.push({
      code: "not_visible",
      message: `Your ${missing.filter((j) => !FEET.includes(j)).map((j) => `${j}s`).join(" and ")} aren't clearly visible. Keep the side facing the camera clear of the rack and plates.`,
    });

  const size = median(found.map((f) => poseSize(Array.from({ length: 33 }, (_, i) => ({ x: f[i * 4], y: f[i * 4 + 1] })), aspect)));
  if (size < MIN_SIZE)
    problems.push({ code: "too_small", message: "You're small in the frame. Move the camera closer, 3 to 4 m away, with your whole body still in view." });

  const ratio = median(
    found.map((f) => {
      const p = (i: number) => ({ x: f[i * 4] * aspect, y: f[i * 4 + 1] });
      const ls = p(11), rs = p(12), lh = p(23), rh = p(24);
      const torso = Math.hypot((ls.x + rs.x - lh.x - rh.x) / 2, (ls.y + rs.y - lh.y - rh.y) / 2);
      return Math.hypot(ls.x - rs.x, ls.y - rs.y) / torso;
    }),
  );
  if (ratio >= MAX_SHOULDER_RATIO)
    problems.push({ code: "not_side", message: "This looks like a front or angled view. Put the camera directly to your side, square to the way you face." });

  return { ok: problems.length === 0, problems };
}
