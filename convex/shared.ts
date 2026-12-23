// Plain values shared by Convex functions and the app (no server imports here).

export type Lift = "squat" | "bench" | "deadlift";

/** Hevy's exercise template titles for the three lifts. */
export const LIFT_TITLES: Record<Lift, string> = {
  squat: "Squat (Barbell)",
  bench: "Bench Press (Barbell)",
  deadlift: "Deadlift (Barbell)",
};

export const LIFTS: Lift[] = ["squat", "bench", "deadlift"];
export const isLift = (key: string): key is Lift => Object.hasOwn(LIFT_TITLES, key);
export const EXERCISE_KEY = /^(squat|bench|deadlift|t:[A-Za-z0-9-]{1,64})$/;
export const templateKey = (templateId: string) => `t:${templateId}`;

/** What a corrective routine contains: the approval card shows exactly this. */
export const ROUTINE = { sets: 3, repStart: 6, repEnd: 8, restSeconds: 120 } as const;

export const NOTE_MAX = 2000;

/** Epley, from the plan: e1RM = weight × (1 + reps / 30). */
export const epley = (weightKg: number, reps: number) => weightKg * (1 + reps / 30);

/** Logged work sets count toward e1RM; warm-ups and drop sets don't. */
const WORK_SETS = new Set(["normal", "failure"]);
export const E1RM_WINDOW_DAYS = 84;

export type HistorySet = { start: string; setType: string; weightKg: number | null; reps: number | null };

/** Best Epley e1RM over work sets in the 12 weeks up to and including `at`. Null without data. */
export function e1rmAt(history: HistorySet[], at: string): number | null {
  const end = Date.parse(at), begin = end - E1RM_WINDOW_DAYS * 86_400_000;
  let best = 0;
  for (const h of history) {
    const t = Date.parse(h.start);
    if (t > end || t <= begin || !WORK_SETS.has(h.setType) || !h.weightKg || !h.reps) continue;
    best = Math.max(best, epley(h.weightKg, h.reps));
  }
  return best || null;
}

/** Weights are kg everywhere except the screen. One decimal place. */
export const formatWeight = (kg: number, units: "kg" | "lb") =>
  units === "kg" ? `${+kg.toFixed(1)} kg` : `${+(kg * 2.20462).toFixed(1)} lb`;
