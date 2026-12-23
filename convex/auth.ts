import { ConvexError, v } from "convex/values";
import { env, internalMutation, internalQuery, mutation, query, type QueryCtx } from "./_generated/server";
import { sha256Hex } from "./crypto";

// Pending-login handoff. The app makes a random state and session token, keeps the
// token, and sends only its hash. The callback binds the Hevy account to that hash.
// The app's live `me` query then sees the session. This works even when iOS opens
// the Hevy redirect in Safari instead of the Home Screen app (separate storage).
// ponytail: anyone who gets a victim to approve their authorize link would get the
// session (device-flow-style phishing). A confirm code on both screens fixes that if needed.

const HEX64 = /^[0-9a-f]{64}$/;
const PENDING_TTL_MS = 10 * 60_000; // Hevy's codes also expire after 10 minutes

export const REDIRECT_PATH = "/oauth/callback";

export async function sessionUser(ctx: QueryCtx, sessionToken: string) {
  const tokenHash = await sha256Hex(sessionToken);
  const session = await ctx.db.query("sessions").withIndex("by_token", (q) => q.eq("tokenHash", tokenHash)).unique();
  return session ? await ctx.db.get("users", session.userId) : null;
}

/** Returns the Hevy authorize URL for this pending login. */
export const start = mutation({
  args: { state: v.string(), sessionHash: v.string() },
  handler: async (ctx, { state, sessionHash }) => {
    if (!HEX64.test(state) || !HEX64.test(sessionHash)) throw new ConvexError("Bad login request");
    if (!env.HEVY_CLIENT_ID) throw new ConvexError("The Hevy app isn't configured yet");
    await ctx.db.insert("pendingLogins", { state, sessionHash });
    const url = new URL("https://hevy.com/oauth/authorize");
    url.searchParams.set("client_id", env.HEVY_CLIENT_ID);
    url.searchParams.set("redirect_uri", process.env.CONVEX_SITE_URL + REDIRECT_PATH);
    url.searchParams.set("state", state);
    return url.toString();
  },
});

export const me = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await sessionUser(ctx, sessionToken);
    return user && { username: user.username, units: user.units ?? "kg", ai: !!user.ai, hidden: user.hidden ?? [] };
  },
});

/** Deletes every backend row for this user (developer terms, clause 9). */
export const disconnect = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await sessionUser(ctx, sessionToken);
    if (!user) return;
    // Every per-user table must be listed here.
    const id = user._id;
    for (const s of await ctx.db.query("sessions").withIndex("by_user", (q) => q.eq("userId", id)).collect())
      await ctx.db.delete("sessions", s._id);
    for (const t of await ctx.db.query("tokens").withIndex("by_user", (q) => q.eq("userId", id)).collect())
      await ctx.db.delete("tokens", t._id);
    for (const w of await ctx.db.query("writes").withIndex("by_user", (q) => q.eq("userId", id)).collect())
      await ctx.db.delete("writes", w._id);
    for (const a of await ctx.db.query("analyses").withIndex("by_user_lift", (q) => q.eq("userId", id)).collect())
      await ctx.db.delete("analyses", a._id);
    for (const e of await ctx.db.query("exercises").withIndex("by_user_key", (q) => q.eq("userId", id)).collect())
      await ctx.db.delete("exercises", e._id);
    await ctx.db.delete("users", id);
  },
});

export const sessionUserId = internalQuery({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => (await sessionUser(ctx, sessionToken))?._id ?? null,
});

/** Single use: returns the pending login's session hash, or null if unknown or expired. */
export const takePending = internalMutation({
  args: { state: v.string() },
  handler: async (ctx, { state }) => {
    const p = await ctx.db.query("pendingLogins").withIndex("by_state", (q) => q.eq("state", state)).unique();
    if (!p) return null;
    await ctx.db.delete("pendingLogins", p._id);
    return Date.now() - p._creationTime < PENDING_TTL_MS ? p.sessionHash : null;
  },
});

export const complete = internalMutation({
  args: {
    sessionHash: v.string(),
    hevyUserId: v.string(),
    username: v.string(),
    accessToken: v.string(),
    refreshToken: v.string(),
    expiresAt: v.number(),
  },
  handler: async (ctx, { sessionHash, hevyUserId, username, ...tokens }) => {
    const taken = await ctx.db.query("sessions").withIndex("by_token", (q) => q.eq("tokenHash", sessionHash)).unique();
    if (taken) throw new Error("Session already exists");

    const existing = await ctx.db.query("users").withIndex("by_hevy_user", (q) => q.eq("hevyUserId", hevyUserId)).unique();
    const userId = existing?._id ?? (await ctx.db.insert("users", { hevyUserId, username }));
    if (existing) await ctx.db.patch("users", userId, { username });

    const old = await ctx.db.query("tokens").withIndex("by_user", (q) => q.eq("userId", userId)).unique();
    if (old) await ctx.db.replace("tokens", old._id, { userId, ...tokens, refreshLockUntil: 0 });
    else await ctx.db.insert("tokens", { userId, ...tokens, refreshLockUntil: 0 });

    await ctx.db.insert("sessions", { tokenHash: sessionHash, userId });
  },
});
