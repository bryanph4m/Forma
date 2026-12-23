import type { Lift } from "../../convex/shared";
import type { PoseRun } from "../pose";
import { assess } from "./breakdown";
import { cameraCheck } from "./camera";
import { analyzeGeneric, angleSet, type Reference } from "./generic";
import { cameraSetup, chooseSide, profileMetrics, profileReps, rulesOf, type PointRef, type Profile } from "./profile";
import { buildTrack, type Joint } from "./track";

/**
 * Expert profiles that passed the validation targets in CLAUDE.md on real clips. None yet (Dec 22): the only real
 * squat clip fails the expert profile's camera check, so squat isn't validated either. Unvalidated rules show "Beta".
 */
export const VALIDATED: Record<Lift, boolean> = { squat: false, bench: false, deadlift: false };

/** The joints a reference's angles use: what the camera check asks to see. */
export function referenceJoints(ref: Reference): Joint[] {
  const base = (p: PointRef): Joint[] =>
    p === "midHip" ? ["hip"] : p === "midShoulder" ? ["shoulder"] : p === "midfoot" ? ["heel", "toe"] : [p.replace(/^[LR]\./, "") as Joint];
  const pts = angleSet(ref.view).filter((a) => ref.angles.some((x) => x.id === a.id)).flatMap((a) => a.pts);
  return [...new Set(pts.flatMap(base))];
}

export type Judge = { profile: Profile | null; reference: Reference | null };

/**
 * The whole pipeline on one clip's landmarks: rules (an expert profile or a movement pattern) or
 * a reference (the user's or Forma's), whichever judges this exercise.
 */
export function analyze(run: PoseRun, judge: Judge) {
  const { profile, reference } = judge;
  if (profile) {
    const track = chooseSide(buildTrack(run, undefined, profile.view), profile);
    const reps = profileReps(track, profile);
    const inputs = profileMetrics(track, reps, profile);
    return finish(track, reps, inputs, assess(inputs, rulesOf(profile)), cameraCheck(run, cameraSetup(profile)));
  }
  if (!reference) throw new Error("This exercise needs a reference first.");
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
