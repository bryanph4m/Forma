import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { sessionUser } from "./auth";
import { checkKey } from "./exercises";
import schema, { lift, linkedSet } from "./schema";

const analysisFields = schema.tables.analyses.validator.fields;
const MAX_REPS = 30;

export const save = mutation({
  args: {
    sessionToken: v.string(),
    lift,
    clip: analysisFields.clip,
    side: analysisFields.side,
    breakdownRep: analysisFields.breakdownRep,
    reps: analysisFields.reps,
  },
  handler: async (ctx, { sessionToken, ...a }) => {
    const user = await sessionUser(ctx, sessionToken);
    if (!user) throw new ConvexError("Not connected to Hevy");
    if (a.reps.length > MAX_REPS) throw new ConvexError("Too many reps in one set");
    checkKey(a.lift);
    return ctx.db.insert("analyses", { userId: user._id, ...a });
  },
});

export const list = query({
  args: { sessionToken: v.string(), lift },
  handler: async (ctx, { sessionToken, lift }) => {
    const user = await sessionUser(ctx, sessionToken);
    if (!user) return [];
    return ctx.db
      .query("analyses")
      .withIndex("by_user_lift", (q) => q.eq("userId", user._id).eq("lift", lift))
      .order("desc")
      .take(100);
  },
});

export const get = query({
  args: { sessionToken: v.string(), id: v.string() }, // a string from the URL; a bad one reads as "not found"
  handler: async (ctx, { sessionToken, id }) => {
    const user = await sessionUser(ctx, sessionToken);
    const aid = ctx.db.normalizeId("analyses", id);
    const a = aid && (await ctx.db.get("analyses", aid));
    return user && a && a.userId === user._id ? a : null;
  },
});

export const remove = mutation({
  args: { sessionToken: v.string(), id: v.id("analyses") },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await sessionUser(ctx, sessionToken);
    const a = await ctx.db.get("analyses", id);
    if (user && a && a.userId === user._id) await ctx.db.delete("analyses", id);
  },
});

/** Which of these check ids (video file names on the phone) still exist for this user. null when not signed in,
 * so the phone never mistakes a lost session for "every check is gone". */
export const existing = query({
  args: { sessionToken: v.string(), ids: v.array(v.string()) },
  handler: async (ctx, { sessionToken, ids }) => {
    const user = await sessionUser(ctx, sessionToken);
    if (!user) return null;
    if (ids.length > 1000) throw new ConvexError("Too many ids");
    const kept: string[] = [];
    for (const id of ids) {
      const aid = ctx.db.normalizeId("analyses", id);
      const a = aid && (await ctx.db.get("analyses", aid));
      if (a && a.userId === user._id) kept.push(id);
    }
    return kept;
  },
});

/** "Not logged yet" again: drop the link. */
export const unlink = mutation({
  args: { sessionToken: v.string(), id: v.id("analyses") },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await sessionUser(ctx, sessionToken);
    const a = await ctx.db.get("analyses", id);
    if (user && a && a.userId === user._id) await ctx.db.patch("analyses", id, { linked: undefined });
  },
});

export const setUnits = mutation({
  args: { sessionToken: v.string(), units: v.union(v.literal("kg"), v.literal("lb")) },
  handler: async (ctx, { sessionToken, units }) => {
    const user = await sessionUser(ctx, sessionToken);
    if (user) await ctx.db.patch("users", user._id, { units });
  },
});

// Used by the Hevy actions.

export const forUser = internalQuery({
  args: { userId: v.id("users"), id: v.id("analyses") },
  handler: async (ctx, { userId, id }) => {
    const a = await ctx.db.get("analyses", id);
    return a && a.userId === userId ? a : null;
  },
});

export const listInternal = internalQuery({
  args: { userId: v.id("users"), lift },
  handler: (ctx, { userId, lift }) =>
    ctx.db.query("analyses").withIndex("by_user_lift", (q) => q.eq("userId", userId).eq("lift", lift)).take(500),
});

export const setLinked = internalMutation({
  args: { id: v.id("analyses"), linked: v.union(linkedSet, v.null()) },
  handler: async (ctx, { id, linked }) => {
    await ctx.db.patch("analyses", id, { linked: linked ?? undefined });
  },
});
