import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { EXERCISE_KEY, isLift } from "../convex/shared";
import type { Reference } from "./analysis/generic";
import type { Profile } from "./analysis/profile";
import { PROFILES } from "./analysis/profiles";
import type { View } from "./analysis/track";
import { useSession } from "./session";

export const isExerciseKey = (s?: string): s is string => !!s && EXERCISE_KEY.test(s);

export type ExerciseInfo = {
  key: string;
  title: string;
  thumbnailUrl: string | null;
  profile: Profile | null;
  /** Generic exercises only; null until recorded. */
  reference: Reference | null;
  setup: string;
  cantSee: string;
};

export const genericSetup = (view: View | null) =>
  view
    ? `Film from the ${view}, whole body in frame, the same way you filmed your reference.`
    : "Record a reference first: 2 to 5 reps of your best form, filmed from the side or the front.";

export const genericCantSee = (view: View | null) =>
  view === "front"
    ? "This front view compares your joint angles with your reference. It can't see movement toward or away from the camera, such as forward lean or bar path."
    : "This side view compares your joint angles with your reference. It can't see movement toward or away from the camera, such as knees caving in or one side working harder.";

/** Title, thumbnail, profile or reference for any exercise key. undefined while loading, null if unknown. */
export function useExercise(key: string): ExerciseInfo | null | undefined {
  const { token } = useSession();
  const templates = useQuery(api.hevy.liftTemplates);
  const ex = useQuery(api.exercises.get, token && !isLift(key) ? { sessionToken: token, key } : "skip");
  if (isLift(key)) {
    const p = PROFILES[key];
    return { key, title: p.hevyTitle, thumbnailUrl: templates?.[key]?.thumbnailUrl ?? null, profile: p, reference: null, setup: p.setup, cantSee: p.cantSee };
  }
  if (ex === undefined) return undefined;
  if (!ex) return null;
  const reference = (ex.reference as Reference | undefined) ?? null;
  return {
    key, title: ex.title, thumbnailUrl: ex.thumbnailUrl, profile: null, reference,
    setup: genericSetup(reference?.view ?? null), cantSee: genericCantSee(reference?.view ?? null),
  };
}
