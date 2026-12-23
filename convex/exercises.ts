import { ConvexError, v } from "convex/values";
import { env, internalQuery, mutation, query, type QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { sessionUser } from "./auth";
import { reference } from "./schema";
import { EXERCISE_KEY, isLift, templateKey } from "./shared";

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
  args: { sessionToken: v.string(), templateId: v.string(), title: v.string(), thumbnailUrl: v.union(v.string(), v.null()), custom: v.boolean() },
  handler: async (ctx, a) => {
    const user = await sessionUser(ctx, a.sessionToken);
    if (!user) throw new ConvexError("Not connected to Hevy");
    const key = checkKey(templateKey(a.templateId));
    if (!a.title.trim() || a.title.length > 120) throw new ConvexError("Bad exercise title");
    if (!(await byKey(ctx, user._id, key)))
      await ctx.db.insert("exercises", { userId: user._id, key, templateId: a.templateId, title: a.title.trim(), thumbnailUrl: a.thumbnailUrl, custom: a.custom });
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

/** Built-in exercises: drop the user's own reference and go back to Forma's. */
export const clearReference = mutation({
  args: { sessionToken: v.string(), key: v.string() },
  handler: async (ctx, { sessionToken, key }) => {
    const user = await sessionUser(ctx, sessionToken);
    const ex = user && (await byKey(ctx, user._id, checkKey(key)));
    if (ex && !ex.custom) await ctx.db.patch("exercises", ex._id, { reference: undefined });
  },
});

/** Forma's filmed reference for a built-in exercise, if one exists. */
export const builtin = query({
  args: { templateId: v.string() },
  handler: (ctx, { templateId }) =>
    ctx.db.query("builtinReferences").withIndex("by_template", (q) => q.eq("templateId", templateId)).first(),
});

export const isAdmin = (hevyUserId: string) => (env.ADMIN_HEVY_USER_IDS ?? "").split(",").map((s) => s.trim()).includes(hevyUserId);

export const amAdmin = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await sessionUser(ctx, sessionToken);
    return !!user && isAdmin(user.hevyUserId);
  },
});

/** Admin only: save a reference as Forma's built-in reference for every user of this exercise. */
export const saveBuiltin = mutation({
  args: { sessionToken: v.string(), templateId: v.string(), reference },
  handler: async (ctx, a) => {
    const user = await sessionUser(ctx, a.sessionToken);
    if (!user || !isAdmin(user.hevyUserId)) throw new ConvexError("Only Forma's maintainers can save built-in references");
    checkKey(templateKey(a.templateId));
    const old = await ctx.db.query("builtinReferences").withIndex("by_template", (q) => q.eq("templateId", a.templateId)).first();
    if (old) await ctx.db.replace("builtinReferences", old._id, { templateId: a.templateId, reference: a.reference });
    else await ctx.db.insert("builtinReferences", { templateId: a.templateId, reference: a.reference });
  },
});

/** Removes the exercise, its checks and its reference. Squat, bench and deadlift aren't rows: they're hidden for this user
 * until added again (restore). Returns the removed checks' ids, so the app can delete their videos on the phone. */
export const remove = mutation({
  args: { sessionToken: v.string(), key: v.string() },
  handler: async (ctx, { sessionToken, key }) => {
    const user = await sessionUser(ctx, sessionToken);
    if (!user) return [];
    if (isLift(checkKey(key))) {
      if (!user.hidden?.includes(key)) await ctx.db.patch("users", user._id, { hidden: [...(user.hidden ?? []), key] });
    } else {
      const ex = await byKey(ctx, user._id, key);
      if (!ex) return [];
      await ctx.db.delete("exercises", ex._id);
    }
    const checks = await ctx.db.query("analyses").withIndex("by_user_lift", (q) => q.eq("userId", user._id).eq("lift", key)).collect();
    for (const a of checks) await ctx.db.delete("analyses", a._id);
    return checks.map((a) => a._id);
  },
});

/** Brings back a removed built-in lift (found again in Add exercise). Other exercises come back through add. */
export const restore = mutation({
  args: { sessionToken: v.string(), key: v.string() },
  handler: async (ctx, { sessionToken, key }) => {
    const user = await sessionUser(ctx, sessionToken);
    if (user?.hidden?.includes(key)) await ctx.db.patch("users", user._id, { hidden: user.hidden.filter((k) => k !== key) });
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
