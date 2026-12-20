import { ConvexError, v } from "convex/values";
import { internalQuery, mutation, query, type QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { sessionUser } from "./auth";
import { reference } from "./schema";
import { EXERCISE_KEY, templateKey } from "./shared";

// Generic exercises a user added, each with its reference curves.

export function checkKey(key: string) {
  if (!EXERCISE_KEY.test(key)) throw new ConvexError("Unknown exercise");
  return key;
}

const byKey = (ctx: QueryCtx, userId: Id<"users">, key: string) =>
  ctx.db.query("exercises").withIndex("by_user_key", (q) => q.eq("userId", userId).eq("key", key)).unique();

export const list = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await sessionUser(ctx, sessionToken);
    if (!user) return [];
    return ctx.db.query("exercises").withIndex("by_user_key", (q) => q.eq("userId", user._id)).take(200);
  },
});

export const get = query({
  args: { sessionToken: v.string(), key: v.string() },
  handler: async (ctx, { sessionToken, key }) => {
    const user = await sessionUser(ctx, sessionToken);
    return user && EXERCISE_KEY.test(key) ? byKey(ctx, user._id, key) : null;
  },
});

/** Adds a Hevy exercise (built-in or custom) for generic checks. Returns its key. */
export const add = mutation({
  args: { sessionToken: v.string(), templateId: v.string(), title: v.string(), thumbnailUrl: v.union(v.string(), v.null()) },
  handler: async (ctx, a) => {
    const user = await sessionUser(ctx, a.sessionToken);
    if (!user) throw new ConvexError("Not connected to Hevy");
    const key = checkKey(templateKey(a.templateId));
    if (!a.title.trim() || a.title.length > 120) throw new ConvexError("Bad exercise title");
    if (!(await byKey(ctx, user._id, key)))
      await ctx.db.insert("exercises", { userId: user._id, key, templateId: a.templateId, title: a.title.trim(), thumbnailUrl: a.thumbnailUrl });
    return key;
  },
});

export const saveReference = mutation({
  args: { sessionToken: v.string(), key: v.string(), reference },
  handler: async (ctx, a) => {
    const user = await sessionUser(ctx, a.sessionToken);
    const ex = user && (await byKey(ctx, user._id, checkKey(a.key)));
    if (!ex) throw new ConvexError("Add the exercise first");
    if (a.reference.angles.length > 24 || a.reference.angles.some((x) => x.mean.length > 64)) throw new ConvexError("Reference too large");
    await ctx.db.patch("exercises", ex._id, { reference: a.reference });
  },
});

/** Removes the exercise and its checks. */
export const remove = mutation({
  args: { sessionToken: v.string(), key: v.string() },
  handler: async (ctx, { sessionToken, key }) => {
    const user = await sessionUser(ctx, sessionToken);
    const ex = user && (await byKey(ctx, user._id, checkKey(key)));
    if (!ex) return;
    for (const a of await ctx.db.query("analyses").withIndex("by_user_lift", (q) => q.eq("userId", user._id).eq("lift", key)).collect())
      await ctx.db.delete("analyses", a._id);
    await ctx.db.delete("exercises", ex._id);
  },
});

export const getInternal = internalQuery({
  args: { userId: v.id("users"), key: v.string() },
  handler: (ctx, { userId, key }) => byKey(ctx, userId, key),
});

/** Search Hevy's built-in exercises in the template cache (custom ones come from hevy.customExercises). */
export const search = query({
  args: { q: v.string() },
  handler: async (ctx, { q }) => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const all = await ctx.db.query("templates").take(2000);
    return all
      .filter((t) => words.every((w) => t.title.toLowerCase().includes(w)))
      .slice(0, 30)
      .map((t) => ({ templateId: t.templateId, title: t.title, thumbnailUrl: t.thumbnailUrl }));
  },
});
