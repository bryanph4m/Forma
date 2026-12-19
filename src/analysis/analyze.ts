import type { PoseRun } from "../pose";
import { assess } from "./breakdown";
import { cameraCheck } from "./camera";
import { SQUAT_CANT_SEE, SQUAT_JOINTS, squatMetrics, SQUAT_RULES } from "./metrics/squat";
import { countReps, type Lift } from "./segment";
import { buildTrack } from "./track";

/** Lifts with metrics so far. Bench and deadlift only count reps until their metrics land. */
export const READY: Record<Lift, boolean> = { squat: true, bench: false, deadlift: false };
export const CANT_SEE: Record<Lift, string> = {
  squat: SQUAT_CANT_SEE,
  bench: "This side view can't see elbow flare, an uneven press or shoulder-blade position.",
  deadlift: "Pose models have no spine points, so spine rounding can't be measured.",
};

/** The whole pipeline on one clip's landmarks. */
export function analyze(run: PoseRun, lift: Lift) {
  const track = buildTrack(run);
  const reps = countReps(track, lift);
  const camera = cameraCheck(run, lift === "squat" ? SQUAT_JOINTS : undefined);
  const inputs = lift === "squat" ? squatMetrics(track, reps) : null;
  const result = inputs ? assess(inputs, SQUAT_RULES) : null;
  return {
    track,
    reps,
    camera,
    breakdownRep: result?.breakdownRep ?? null,
    /** Per-rep results in the shape Convex stores. */
    stored: inputs && result
      ? reps.map((r, i) => ({
          status: result.reps[i].status,
          confidence: inputs[i].confidence,
          concentricS: r.concentricS,
          values: inputs[i].values,
          findings: result.reps[i].findings,
        }))
      : null,
  };
}
