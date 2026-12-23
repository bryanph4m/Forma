import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/** Exercise key: "squat" | "bench" | "deadlift" for expert profiles, "t:<templateId>" for generic exercises. Checked by checkKey(). */
export const lift = v.string();

/** A generic exercise's reference: average angle curves of the user's own good-form clip (derived numbers only). */
export const reference = v.object({
  view: v.union(v.literal("side"), v.literal("front")),
  signal: v.object({
    point: v.string(),
    axis: v.union(v.literal("x"), v.literal("y")),
    startsAt: v.union(v.literal("top"), v.literal("bottom")),
    prominenceTorsos: v.number(),
  }),
  reps: v.number(),
  angles: v.array(
    v.object({
      id: v.string(),
      label: v.string(),
      kind: v.union(v.literal("joint"), v.literal("tilt")),
      mean: v.array(v.union(v.number(), v.null())),
      tolerance: v.number(),
    }),
  ),
});

/** The logged Hevy set a video shows, read back from Hevy when linked (never taken from the client). */
export const linkedSet = v.object({
  workoutId: v.string(),
  workoutTitle: v.string(),
  workoutStart: v.string(),
  exerciseIndex: v.number(),
  setIndex: v.number(),
  setType: v.string(),
  weightKg: v.union(v.number(), v.null()),
  reps: v.union(v.number(), v.null()),
  rpe: v.union(v.number(), v.null()),
  durationS: v.optional(v.number()), // timed sets (holds): Hevy's duration_seconds
});

export default defineSchema({
  // One row per Hevy account, keyed by the user_id from Hevy's token response.
  users: defineTable({
    hevyUserId: v.string(),
    username: v.string(),
    units: v.optional(v.union(v.literal("kg"), v.literal("lb"))), // display only; everything is stored in kg
    ai: v.optional(v.boolean()), // AI coaching opted in (off by default)
    aiDay: v.optional(v.object({ day: v.string(), calls: v.number() })), // daily cap on Claude calls
    hidden: v.optional(v.array(v.string())), // built-in lifts the user removed ("squat" | "bench" | "deadlift")
  }).index("by_hevy_user", ["hevyUserId"]),

  // One form check: per-rep results only. Video and landmarks stay on the phone.
  analyses: defineTable({
    userId: v.id("users"),
    lift: lift,
    clip: v.string(),
    side: v.union(v.literal("left"), v.literal("right")),
    breakdownRep: v.union(v.number(), v.null()), // 0-based
    reps: v.array(
      v.object({
        status: v.union(v.literal("pass"), v.literal("fail"), v.literal("cant_assess")),
        confidence: v.number(),
        concentricS: v.number(),
        values: v.record(v.string(), v.union(v.number(), v.null())),
        findings: v.array(
          v.object({
            metric: v.string(),
            value: v.number(),
            reason: v.union(v.literal("limit"), v.literal("drift")),
            bound: v.number(),
            baseline: v.union(v.number(), v.null()),
            baselineRep: v.union(v.number(), v.null()),
          }),
        ),
      }),
    ),
    linked: v.optional(linkedSet),
    ai: v.optional(v.object({ summary: v.string(), note: v.string() })), // Claude's coaching summary and pinned-note text
  }).index("by_user_lift", ["userId", "lift"]),

  // Generic exercises a user added, with the reference that judges their sets.
  exercises: defineTable({
    userId: v.id("users"),
    key: v.string(), // "t:<templateId>"
    templateId: v.string(),
    title: v.string(),
    thumbnailUrl: v.union(v.string(), v.null()),
    custom: v.optional(v.boolean()), // the user's own Hevy exercise: needs their reference
    reference: v.optional(reference), // built-ins: the user's optional override of Forma's reference
    aiRules: v.optional(v.string()), // JSON of a Draft (convex/aiRules.ts) Claude wrote, checked with checkDraft
  }).index("by_user_key", ["userId", "key"]),

  // Forma's filmed references for Hevy's built-in exercises (from Bryan's own clips; replace patterns).
  builtinReferences: defineTable({
    templateId: v.string(),
    reference,
  }).index("by_template", ["templateId"]),

  // Claude-drafted rules Forma's maintainers approved for a built-in exercise without a pattern.
  builtinRules: defineTable({
    templateId: v.string(),
    rules: v.string(), // JSON of a Draft
  }).index("by_template", ["templateId"]),

  // Every write to Hevy, after the user approved it on an approval card.
  writes: defineTable({
    userId: v.id("users"),
    lift: lift,
    kind: v.union(v.literal("pinned_note"), v.literal("routine")),
    hevyId: v.string(),
    content: v.string(), // note text, or the routine's title and exercises
    createdNote: v.optional(v.boolean()), // pinned note: Forma created it in this write (undo = delete)
    previousContent: v.optional(v.string()), // pinned note: text before this write (undo = restore)
    undone: v.boolean(),
  }).index("by_user", ["userId"]),

  // Hevy's built-in exercise templates (same for every account; custom ones are never cached).
  templates: defineTable({
    templateId: v.string(),
    title: v.string(),
    thumbnailUrl: v.union(v.string(), v.null()),
  }).index("by_title", ["title"]),

  // Encrypted with TOKEN_ENCRYPTION_KEY. Deleted on disconnect or a 401 from Hevy.
  tokens: defineTable({
    userId: v.id("users"),
    accessToken: v.string(),
    refreshToken: v.string(),
    expiresAt: v.number(),
    refreshLockUntil: v.number(), // one refresh at a time per user
  }).index("by_user", ["userId"]),

  // A device's login. The app keeps the token; we keep only its SHA-256.
  sessions: defineTable({
    tokenHash: v.string(),
    userId: v.id("users"),
  })
    .index("by_token", ["tokenHash"])
    .index("by_user", ["userId"]),

  // Started by the app, completed by /oauth/callback. Single use, 10 minute life.
  pendingLogins: defineTable({
    state: v.string(),
    sessionHash: v.string(),
  }).index("by_state", ["state"]),
});
