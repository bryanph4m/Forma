import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // One row per Hevy account, keyed by the user_id from Hevy's token response.
  users: defineTable({
    hevyUserId: v.string(),
    username: v.string(),
  }).index("by_hevy_user", ["hevyUserId"]),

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
