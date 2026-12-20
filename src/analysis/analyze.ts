import type { Lift } from "../../convex/shared";
import type { PoseRun } from "../pose";
import { assess } from "./breakdown";
import { cameraCheck } from "./camera";
import { cameraSetup, profileMetrics, profileReps, rulesOf } from "./profile";
import { PROFILES } from "./profiles";
import { buildTrack } from "./track";

/** Profiles checked against real clips so far; the others say they're unvalidated. */
export const VALIDATED: Record<Lift, boolean> = { squat: true, bench: false, deadlift: false };

/** The whole pipeline on one clip's landmarks, driven by the exercise's profile. */
export function analyze(run: PoseRun, lift: Lift) {
  const profile = PROFILES[lift];
  const track = buildTrack(run, undefined, profile.view);
  const reps = profileReps(track, profile);
  const camera = cameraCheck(run, cameraSetup(profile));
  const inputs = profileMetrics(track, reps, profile);
  const result = assess(inputs, rulesOf(profile));
  return {
    profile,
    track,
    reps,
    camera,
    breakdownRep: result.breakdownRep,
    /** Per-rep results in the shape Convex stores. */
    stored: reps.map((r, i) => ({
      status: result.reps[i].status,
      confidence: inputs[i].confidence,
      concentricS: r.concentricS,
      values: inputs[i].values,
      findings: result.reps[i].findings,
    })),
  };
}
