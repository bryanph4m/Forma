import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, env, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { decrypt, encrypt } from "./crypto";

// Every Hevy call goes through here. Paths are fixed in code, never taken from the
// client, so this is not a general proxy. Never add PUT /v1/workouts/{id}.

export const TOKEN_URL = "https://hevy.com/api/token";
const API = "https://api.hevyapp.com";
const LOCK_MS = 30_000;

export type TokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user_id: string;
  username: string;
};

export function clientCredentials() {
  if (!env.HEVY_CLIENT_ID || !env.HEVY_CLIENT_SECRET) throw new ConvexError("The Hevy app isn't configured yet");
  return { client_id: env.HEVY_CLIENT_ID, client_secret: env.HEVY_CLIENT_SECRET };
}

export async function encryptTokens(t: TokenResponse) {
  return {
    accessToken: await encrypt(t.access_token, env.TOKEN_ENCRYPTION_KEY),
    refreshToken: await encrypt(t.refresh_token, env.TOKEN_ENCRYPTION_KEY),
    expiresAt: Date.now() + t.expires_in * 1000,
  };
}

const byUser = { userId: v.id("users") };

export const getTokens = internalQuery({
  args: byUser,
  handler: (ctx, { userId }) => ctx.db.query("tokens").withIndex("by_user", (q) => q.eq("userId", userId)).unique(),
});

/** True if this caller now owns the refresh. Mutations are serialized, so only one caller wins. */
export const lockRefresh = internalMutation({
  args: byUser,
  handler: async (ctx, { userId }) => {
    const t = await ctx.db.query("tokens").withIndex("by_user", (q) => q.eq("userId", userId)).unique();
    if (!t || t.refreshLockUntil > Date.now()) return false;
    await ctx.db.patch("tokens", t._id, { refreshLockUntil: Date.now() + LOCK_MS });
    return true;
  },
});

export const saveRefreshed = internalMutation({
  args: { ...byUser, accessToken: v.string(), refreshToken: v.string(), expiresAt: v.number() },
  handler: async (ctx, { userId, ...fresh }) => {
    const t = await ctx.db.query("tokens").withIndex("by_user", (q) => q.eq("userId", userId)).unique();
    if (t) await ctx.db.patch("tokens", t._id, { ...fresh, refreshLockUntil: 0 });
  },
});

export const unlockRefresh = internalMutation({
  args: byUser,
  handler: async (ctx, { userId }) => {
    const t = await ctx.db.query("tokens").withIndex("by_user", (q) => q.eq("userId", userId)).unique();
    if (t) await ctx.db.patch("tokens", t._id, { refreshLockUntil: 0 });
  },
});

/** Hevy rejected us: forget the tokens and sign out every device. Analysis data stays until Disconnect. */
export const dropTokens = internalMutation({
  args: byUser,
  handler: async (ctx, { userId }) => {
    for (const t of await ctx.db.query("tokens").withIndex("by_user", (q) => q.eq("userId", userId)).collect())
      await ctx.db.delete("tokens", t._id);
    for (const s of await ctx.db.query("sessions").withIndex("by_user", (q) => q.eq("userId", userId)).collect())
      await ctx.db.delete("sessions", s._id);
  },
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reconnect = () => new ConvexError("Hevy signed Forma out. Connect again.");

async function accessToken(ctx: ActionCtx, userId: Id<"users">): Promise<string> {
  for (let tries = 0; tries < 70; tries++) {
    const t = await ctx.runQuery(internal.hevy.getTokens, { userId });
    if (!t) throw reconnect();
    if (t.expiresAt - 60_000 > Date.now()) return decrypt(t.accessToken, env.TOKEN_ENCRYPTION_KEY);
    if (!(await ctx.runMutation(internal.hevy.lockRefresh, { userId }))) {
      await sleep(500); // someone else is refreshing; wait for their save
      continue;
    }
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: await decrypt(t.refreshToken, env.TOKEN_ENCRYPTION_KEY),
        ...clientCredentials(),
      }),
    });
    if (res.status === 400 || res.status === 401) {
      await ctx.runMutation(internal.hevy.dropTokens, { userId });
      throw reconnect();
    }
    if (!res.ok) {
      await ctx.runMutation(internal.hevy.unlockRefresh, { userId });
      throw new ConvexError(`Hevy token refresh failed (${res.status})`);
    }
    const fresh = (await res.json()) as TokenResponse;
    // The old refresh token is dead now: save the new one before using the new access token.
    await ctx.runMutation(internal.hevy.saveRefreshed, { userId, ...(await encryptTokens(fresh)) });
    return fresh.access_token;
  }
  throw new ConvexError("Timed out waiting for a Hevy token refresh");
}

async function hevyGet<T>(ctx: ActionCtx, userId: Id<"users">, path: string): Promise<T> {
  const res = await fetch(API + path, { headers: { Authorization: `Bearer ${await accessToken(ctx, userId)}` } });
  if (res.status === 401) {
    await ctx.runMutation(internal.hevy.dropTokens, { userId });
    throw reconnect();
  }
  if (!res.ok) throw new ConvexError(`Hevy returned ${res.status} for ${path.split("?")[0]}`);
  return (await res.json()) as T;
}

async function requireUser(ctx: ActionCtx, sessionToken: string) {
  const userId = await ctx.runQuery(internal.auth.sessionUserId, { sessionToken });
  if (!userId) throw new ConvexError("Not connected to Hevy");
  return userId;
}

export const LIFT_TITLES = ["Squat (Barbell)", "Bench Press (Barbell)", "Deadlift (Barbell)"] as const;

type TemplatePage = {
  page_count: number;
  exercise_templates: { id: string; title: string; thumbnail_url?: string | null }[];
};

/** GET /v1/exercise_templates (read-exercise): finds the three lifts and their thumbnails. */
export const lifts = action({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const userId = await requireUser(ctx, sessionToken);
    const found = new Map<string, { id: string; thumbnailUrl: string | null }>();
    for (let page = 1; found.size < LIFT_TITLES.length; page++) {
      const r = await hevyGet<TemplatePage>(ctx, userId, `/v1/exercise_templates?page=${page}&pageSize=100`);
      for (const t of r.exercise_templates)
        if ((LIFT_TITLES as readonly string[]).includes(t.title))
          found.set(t.title, { id: t.id, thumbnailUrl: t.thumbnail_url ?? null });
      if (page >= r.page_count) break;
    }
    return LIFT_TITLES.map((title) => ({ title, id: null, thumbnailUrl: null, ...found.get(title) }));
  },
});
