import { isLift, type Lift } from "../../convex/shared";
import type { PoseRun } from "../pose";
import { assess } from "./breakdown";
import { cameraCheck } from "./camera";
import { analyzeGeneric, angleSet, type Reference } from "./generic";
import { cameraSetup, profileMetrics, profileReps, rulesOf, type PointRef } from "./profile";
import { PROFILES } from "./profiles";
import { buildTrack, type Joint } from "./track";

/** Profiles checked against real clips so far; the others say they're unvalidated. */
export const VALIDATED: Record<Lift, boolean> = { squat: true, bench: false, deadlift: false };

/** The joints a reference's angles use: what the camera check asks to see. */
export function referenceJoints(ref: Reference): Joint[] {
  const base = (p: PointRef): Joint[] =>
    p === "midHip" ? ["hip"] : p === "midShoulder" ? ["shoulder"] : p === "midfoot" ? ["heel", "toe"] : [p.replace(/^[LR]\./, "") as Joint];
  const pts = angleSet(ref.view).filter((a) => ref.angles.some((x) => x.id === a.id)).flatMap((a) => a.pts);
  return [...new Set(pts.flatMap(base))];
}

/**
 * The whole pipeline on one clip's landmarks: an expert profile for squat, bench and
 * deadlift, otherwise the exercise's recorded reference.
 */
export function analyze(run: PoseRun, key: string, reference?: Reference | null) {
  if (isLift(key)) {
    const profile = PROFILES[key];
    const track = buildTrack(run, undefined, profile.view);
    const reps = profileReps(track, profile);
    const inputs = profileMetrics(track, reps, profile);
    const result = assess(inputs, rulesOf(profile));
    return finish(track, reps, inputs, result, cameraCheck(run, cameraSetup(profile)));
  }
  if (!reference) throw new Error("Record a reference for this exercise first.");
  const track = buildTrack(run, undefined, reference.view);
  const { reps, inputs, result } = analyzeGeneric(track, reference);
  return finish(track, reps, inputs, result, cameraCheck(run, { view: reference.view, joints: referenceJoints(reference) }));
}

function finish(
  track: ReturnType<typeof buildTrack>,
  reps: ReturnType<typeof profileReps>,
  inputs: ReturnType<typeof profileMetrics>,
  result: ReturnType<typeof assess>,
  camera: ReturnType<typeof cameraCheck>,
) {
  return {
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
