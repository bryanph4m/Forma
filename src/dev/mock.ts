import { ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { Finding } from "../analysis/breakdown";

// Dev only (?mock): a stand-in Convex client with made-up data, so every screen can be looked at headless,
// in both themes, without a Hevy account. Writes do nothing. Never imported by production code paths.

const lim = (metric: string, value: number, bound: number): Finding => ({ metric, value, reason: "limit", bound, baseline: null, baselineRep: null });
const rep = (findings: Finding[] = [], status?: "cant_assess") => ({
  status: status ?? (findings.length ? "fail" as const : "pass" as const), confidence: status ? 0.5 : 0.94, concentricS: 1.2,
  values: Object.fromEntries(findings.map((f) => [f.metric, f.value])), findings,
});
const day = (d: number) => Date.parse("2026-12-22T10:00:00Z") - d * 86_400_000;
const D = [lim("depth", 6, 0)];

const CHECKS: Record<string, unknown[]> = {
  squat: [
    { _id: "c1", _creationTime: day(0), lift: "squat", clip: "IMG_9001.MOV", side: "left", breakdownRep: 2, reps: [rep(), rep(), rep(D), rep(D), rep(D)],
      linked: { workoutId: "w1", workoutTitle: "Lower", workoutStart: "2026-12-22T09:00:00Z", exerciseIndex: 0, setIndex: 2, setType: "normal", weightKg: 100, reps: 5, rpe: 8 } },
    { _id: "c2", _creationTime: day(4), lift: "squat", clip: "IMG_8990.MOV", side: "left", breakdownRep: null, reps: [rep(), rep(), rep(), rep(), rep()] },
    { _id: "c3", _creationTime: day(9), lift: "squat", clip: "IMG_8960.MOV", side: "right", breakdownRep: 3, reps: [rep(), rep(), rep(), rep([lim("torsoLean", 58, 55)]), rep(), rep(undefined, "cant_assess")] },
  ],
  "t:curl": [{ _id: "c4", _creationTime: day(2), lift: "t:curl", clip: "IMG_8999.MOV", side: "left", breakdownRep: 3, reps: [rep(), rep(), rep(), rep([lim("swing", 16, 12)]), rep([lim("swing", 18, 12)])] }],
};
const MINE = [
  { _id: "e1", key: "t:curl", templateId: "curl", title: "Bicep Curl (Dumbbell)", thumbnailUrl: null },
  { _id: "e2", key: "t:pullapart", templateId: "pa", title: "Banded Pull Apart", thumbnailUrl: null, custom: true },
  { _id: "e3", key: "t:running", templateId: "run", title: "Running", thumbnailUrl: null },
];
const DATA: Record<string, (args: Record<string, unknown>) => unknown> = {
  "auth:me": () => ({ username: "lifter", units: "kg", ai: true }),
  "hevy:liftTemplates": () => ({}),
  "exercises:list": () => MINE,
  "exercises:get": (a) => MINE.find((e) => e.key === a.key) ?? null,
  "exercises:builtin": () => null,
  "exercises:amAdmin": () => false,
  "exercises:search": (a) => ["Lateral Raise (Dumbbell)", "Leg Press (Machine)", "Plank", "Bird Dog", "Running", "Power Clean", "Russian Twist (Weighted)"]
    .filter((t) => t.toLowerCase().includes(String(a.q ?? "").toLowerCase())).map((title, i) => ({ templateId: `s${i}`, title, thumbnailUrl: null })),
  "ai:builtinRules": () => null,
  "analyses:list": (a) => CHECKS[String(a.lift)] ?? [],
  "analyses:get": (a) => Object.values(CHECKS).flat().find((c) => (c as { _id: string })._id === a.id) ?? null,
  "writes:list": () => [{ _id: "w1", _creationTime: day(1), lift: "squat", kind: "pinned_note", hevyId: "1234", content: "Forma check Dec 21: You stop above parallel on most reps, starting at rep 3. Sit down between your heels until your hip crease drops below your knees.", createdNote: true, undone: false }],
};
const ACTIONS: Record<string, (args: Record<string, unknown>) => unknown> = {
  "hevy:trend": (a) => a.lift !== "squat" ? [] : [0.62, 0.7, 0.75, 0.8, 0.85, 0.9].map((share, i) => ({
    analysisId: `c${i}`, date: new Date(day(30 - i * 5)).toISOString(), weightKg: 80 + i * 5, loggedReps: 5, rpe: 7 + i * 0.5, share,
    breakdownRep: share < 0.75 ? null : 5 - i, detectedReps: 5, assessed: 5,
  })),
  "hevy:customExercises": () => [{ templateId: "pa", title: "Banded Pull Apart" }],
  "hevy:workouts": () => ({ workouts: [{ id: "w1", title: "Lower", start: "2026-12-22T09:00:00Z", exercises: [{ index: 0, sets: [0, 1, 2].map((i) => ({ index: i, type: i ? "normal" : "warmup", weightKg: 60 + 20 * i, reps: 5, rpe: i ? 8 : null })) }] }], nextPage: null }),
};

const name = (f: FunctionReference<"query" | "mutation" | "action">) => getFunctionName(f);

export const client = {
  watchQuery: (q: FunctionReference<"query">, args: Record<string, unknown>) => ({
    onUpdate: () => () => {},
    localQueryResult: () => (DATA[name(q)] ?? (() => null))(args ?? {}),
    journal: () => undefined,
  }),
  // A saved check stays in memory until reload, so a full run in the browser ends on its result screen; other writes do nothing.
  mutation: async (f: FunctionReference<"mutation">, a: Record<string, unknown>) => {
    if (name(f) !== "analyses:save") return null;
    const id = `new${Date.now()}`;
    (CHECKS[String(a.lift)] ??= []).unshift({ _id: id, _creationTime: Date.now(), lift: a.lift, clip: a.clip, side: a.side, breakdownRep: a.breakdownRep, reps: a.reps });
    return id;
  },
  query: async () => null,
  action: async (f: FunctionReference<"action">, args: Record<string, unknown>) => (ACTIONS[name(f)] ?? (() => null))(args ?? {}),
} as unknown as ConvexReactClient;
