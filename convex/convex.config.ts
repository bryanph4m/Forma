import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    TOKEN_ENCRYPTION_KEY: v.string(), // base64 of 32 random bytes (AES-256-GCM)
    // Optional until the Hevy OAuth app exists; start() refuses to run without them.
    HEVY_CLIENT_ID: v.optional(v.string()),
    HEVY_CLIENT_SECRET: v.optional(v.string()),
    APP_URL: v.optional(v.string()), // the deployed app, linked from the callback page
    ANTHROPIC_API_KEY: v.optional(v.string()), // AI coaching (opt-in per user); off for everyone until set
    ADMIN_HEVY_USER_IDS: v.optional(v.string()), // comma-separated Hevy user ids allowed to save Forma's built-in references
  },
});

export default app;
