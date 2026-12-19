import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { sessionUser } from "./auth";
import schema, { lift } from "./schema";

// The log of approved writes to Hevy (plan: "Log the write with its Hevy ID, and an undo where the API allows").

export const list = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await sessionUser(ctx, sessionToken);
    if (!user) return [];
    return ctx.db.query("writes").withIndex("by_user", (q) => q.eq("userId", user._id)).order("desc").take(50);
  },
});

export const get = internalQuery({
  args: { userId: v.id("users"), id: v.id("writes") },
  handler: async (ctx, { userId, id }) => {
    const w = await ctx.db.get("writes", id);
    return w && w.userId === userId ? w : null;
  },
});

/** Forma's live pinned note for a lift: the latest pinned-note write that wasn't undone. */
export const activeNote = internalQuery({
  args: { userId: v.id("users"), lift },
  handler: async (ctx, { userId, lift }) => {
    const all = await ctx.db.query("writes").withIndex("by_user", (q) => q.eq("userId", userId)).order("desc").take(200);
    return all.find((w) => w.kind === "pinned_note" && w.lift === lift && !w.undone) ?? null;
  },
});

const { userId: _u, ...writeFields } = schema.tables.writes.validator.fields;

export const record = internalMutation({
  args: { userId: v.id("users"), ...writeFields },
  handler: (ctx, w) => ctx.db.insert("writes", w),
});

export const markUndone = internalMutation({
  args: { id: v.id("writes") },
  handler: async (ctx, { id }) => {
    await ctx.db.patch("writes", id, { undone: true });
  },
});
