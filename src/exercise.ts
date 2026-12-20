import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { EXERCISE_KEY, isLift } from "../convex/shared";
import type { Reference } from "./analysis/generic";
import { patternFor } from "./analysis/patterns";
import type { Profile } from "./analysis/profile";
import { PROFILES } from "./analysis/profiles";
import type { View } from "./analysis/track";
import { useSession } from "./session";

export const isExerciseKey = (s?: string): s is string => !!s && EXERCISE_KEY.test(s);

/**
 * What judges an exercise:
 * - expert: hand-built rules (squat, bench, deadlift)
 * - yours: the user's own reference clip (required for custom exercises, optional override for built-ins)
 * - forma: a reference Forma filmed for this built-in exercise
 * - pattern: Forma's rule-based movement pattern for this built-in exercise
 * - null: nothing yet (a custom exercise without a reference, or a built-in Forma can't judge)
 */
export type Source = "expert" | "yours" | "forma" | "pattern" | null;

export type ExerciseInfo = {
  key: string;
  title: string;
  thumbnailUrl: string | null;
  templateId: string | null;
  custom: boolean;
  source: Source;
  /** Rule-based judge: an expert profile or a movement pattern. */
  profile: Profile | null;
  /** Curve judge: the user's or Forma's reference. */
  reference: Reference | null;
  /** The user's own reference exists (built-ins: an override they can drop). */
  hasOwn: boolean;
  patternName: string | null;
  setup: string;
  cantSee: string;
};

export const genericSetup = (view: View | null) =>
  view
    ? `Film from the ${view}, whole body in frame, the same way the reference was filmed.`
    : "Record a reference first: 2 to 5 reps of your best form, filmed from the side or the front.";

export const genericCantSee = (view: View | null) =>
  view === "front"
    ? "This front view compares your joint angles with a reference. It can't see movement toward or away from the camera, such as forward lean or bar path."
    : "This side view compares your joint angles with a reference. It can't see movement toward or away from the camera, such as knees caving in or one side working harder.";

/** The judge for an exercise row (no network): what the home cards use. */
export function judgeOf(e: { title: string; custom?: boolean; reference?: unknown }, forma?: Reference | null) {
  const own = (e.reference as Reference | undefined) ?? null;
  const pattern = e.custom ? null : patternFor(e.title);
  const reference = own ?? forma ?? null;
  const profile = reference ? null : pattern;
  const source: Source = own ? "yours" : forma ? "forma" : pattern ? "pattern" : null;
  return { own, pattern, reference, profile, source };
}

/** Title, judge and texts for any exercise key. undefined while loading, null if not in the user's list. */
export function useExercise(key: string): ExerciseInfo | null | undefined {
  const { token } = useSession();
  const templates = useQuery(api.hevy.liftTemplates);
  const ex = useQuery(api.exercises.get, token && !isLift(key) ? { sessionToken: token, key } : "skip");
  const builtin = useQuery(api.exercises.builtin, ex && !ex.custom ? { templateId: ex.templateId } : "skip");

  if (isLift(key)) {
    const p = PROFILES[key];
    return {
      key, title: p.hevyTitle, thumbnailUrl: templates?.[key]?.thumbnailUrl ?? null, templateId: templates?.[key]?.templateId ?? null,
      custom: false, source: "expert", profile: p, reference: null, hasOwn: false, patternName: null, setup: p.setup, cantSee: p.cantSee,
    };
  }
  if (ex === undefined || (ex && !ex.custom && builtin === undefined)) return undefined;
  if (!ex) return null;
  const j = judgeOf(ex, (builtin?.reference as Reference | undefined) ?? null);
  return {
    key, title: ex.title, thumbnailUrl: ex.thumbnailUrl, templateId: ex.templateId, custom: !!ex.custom,
    source: j.source, profile: j.profile, reference: j.reference, hasOwn: !!j.own, patternName: j.pattern?.name ?? null,
    setup: j.profile ? j.profile.setup : genericSetup(j.reference?.view ?? null),
    cantSee: j.profile ? j.profile.cantSee : genericCantSee(j.reference?.view ?? null),
  };
}

/** One line on what this exercise is judged against. */
export function judgeLine(ex: ExerciseInfo) {
  switch (ex.source) {
    case "expert": return "Judged by Forma's expert rules for this lift.";
    case "pattern": return `Judged by Forma's standard ${ex.patternName} rules. They're drafts and haven't been checked against real clips of this exercise yet.`;
    case "forma": return `Judged against Forma's reference clip for this exercise (${ex.reference!.view} view).`;
    case "yours": return `Judged against your own reference (${ex.reference!.reps} reps, ${ex.reference!.view} view).`;
    default: return ex.custom
      ? "Record a reference of your best form to start checking sets."
      : "Forma doesn't have a reference for this exercise yet. Record your own to start checking sets.";
  }
}
