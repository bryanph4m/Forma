import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, env, internalMutation, internalQuery, query, type ActionCtx } from "./_generated/server";
import { decrypt, encrypt } from "./crypto";
import type { Infer } from "convex/values";
import { lift, linkedSet } from "./schema";

type LinkedSet = Infer<typeof linkedSet>;
export type TrendPoint = {
  analysisId: Id<"analyses">;
  date: string;
  weightKg: number | null;
  loggedReps: number | null;
  rpe: number | null;
  e1rmKg: number | null;
  share: number | null;
  breakdownRep: number | null;
  detectedReps: number;
  assessed: number;
};
import { checkKey } from "./exercises";
import { e1rmAt, isLift, LIFT_TITLES, NOTE_MAX, ROUTINE, type Lift } from "./shared";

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

async function hevy(ctx: ActionCtx, userId: Id<"users">, path: string, init: { method?: string; body?: unknown } = {}) {
  const res = await fetch(API + path, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${await accessToken(ctx, userId)}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 401) {
    await ctx.runMutation(internal.hevy.dropTokens, { userId });
    throw reconnect();
  }
  return res;
}

const failed = (res: Response, what: string) => new ConvexError(`Hevy returned ${res.status} for ${what}`);

async function hevyJson<T>(ctx: ActionCtx, userId: Id<"users">, path: string, init: { method?: string; body?: unknown } = {}) {
  const res = await hevy(ctx, userId, path, init);
  if (!res.ok) throw failed(res, `${init.method ?? "GET"} ${path.split("?")[0]}`);
  return (await res.json()) as T;
}

export async function requireUser(ctx: ActionCtx, sessionToken: string): Promise<Id<"users">> {
  const userId = await ctx.runQuery(internal.auth.sessionUserId, { sessionToken });
  if (!userId) throw new ConvexError("Not connected to Hevy");
  return userId;
}

const ID = /^[A-Za-z0-9-]{1,64}$/; // Hevy ids go into URL paths
const checkId = (id: string) => {
  if (!ID.test(id)) throw new ConvexError("Bad Hevy id");
  return id;
};

// ---------- Exercise templates (read-exercise), cached ----------

const templateFields = { templateId: v.string(), title: v.string(), thumbnailUrl: v.union(v.string(), v.null()) };

export const templatesByTitle = internalQuery({
  args: { titles: v.array(v.string()) },
  handler: (ctx, { titles }) =>
    Promise.all(titles.map((title) => ctx.db.query("templates").withIndex("by_title", (q) => q.eq("title", title)).first())),
});

export const replaceTemplates = internalMutation({
  args: { items: v.array(v.object(templateFields)) },
  handler: async (ctx, { items }) => {
    for (const t of await ctx.db.query("templates").take(5000)) await ctx.db.delete("templates", t._id);
    for (const t of items) await ctx.db.insert("templates", t);
  },
});

/** The three lifts' templates from the cache; null until someone has refreshed it. */
export const liftTemplates = query({
  args: {},
  handler: async (ctx) =>
    Object.fromEntries(
      await Promise.all(
        (Object.entries(LIFT_TITLES) as [Lift, string][]).map(async ([lift, title]) => {
          const t = await ctx.db.query("templates").withIndex("by_title", (q) => q.eq("title", title)).first();
          return [lift, t && { title: t.title, templateId: t.templateId, thumbnailUrl: t.thumbnailUrl }] as const;
        }),
      ),
    ) as Record<Lift, { title: string; templateId: string; thumbnailUrl: string | null } | null>,
});

type TemplatePage = {
  page_count: number;
  exercise_templates: { id: string; title: string; is_custom?: boolean; thumbnail_url?: string | null }[];
};

/** Template ids by exact title. Refreshes the cache from Hevy (GET /v1/exercise_templates) when a title is missing. */
async function templates(ctx: ActionCtx, userId: Id<"users">, titles: string[]): Promise<Map<string, string>> {
  let found: (Doc<"templates"> | null)[] = await ctx.runQuery(internal.hevy.templatesByTitle, { titles });
  if (found.some((f) => !f)) {
    const items: { templateId: string; title: string; thumbnailUrl: string | null }[] = [];
    for (let page = 1; ; page++) {
      const r = await hevyJson<TemplatePage>(ctx, userId, `/v1/exercise_templates?page=${page}&pageSize=100`);
      for (const t of r.exercise_templates)
        if (!t.is_custom) items.push({ templateId: t.id, title: t.title, thumbnailUrl: t.thumbnail_url ?? null });
      if (page >= r.page_count) break;
    }
    await ctx.runMutation(internal.hevy.replaceTemplates, { items });
    found = await ctx.runQuery(internal.hevy.templatesByTitle, { titles });
  }
  const missing = titles.filter((_, i) => !found[i]);
  if (missing.length) throw new ConvexError(`Hevy has no exercise called ${missing.join(", ")}`);
  return new Map(found.map((f) => [f!.title, f!.templateId]));
}

/** The Hevy template behind an exercise key: a profile's title looked up, or the id in "t:<id>". */
async function templateFor(ctx: ActionCtx, userId: Id<"users">, key: string): Promise<string> {
  checkKey(key);
  if (isLift(key)) return (await templates(ctx, userId, [LIFT_TITLES[key]])).get(LIFT_TITLES[key])!;
  return key.slice(2);
}

/** Fills the template cache, so the Lifts screen gets ids and thumbnails. */
export const refreshTemplates = action({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    await templates(ctx, await requireUser(ctx, sessionToken), Object.values(LIFT_TITLES));
  },
});

// ---------- (a) Link a video to a logged set (read-workout) ----------

type HevySet = { index: number; type: string; weight_kg: number | null; reps: number | null; rpe: number | null; duration_seconds?: number | null };
type HevyWorkout = {
  id: string;
  title: string;
  start_time: string;
  exercises: { index: number; exercise_template_id: string; sets: HevySet[] }[];
};

const SCAN_PAGES = 5; // Hevy pages hold 10 workouts; many recent ones may not include this lift
const WANT_WORKOUTS = 3;

/** GET /v1/workouts from `page` on, keeping workouts and sets of this lift, until a few are found. */
export const workouts = action({
  args: { sessionToken: v.string(), lift, page: v.number() },
  handler: async (ctx, { sessionToken, lift, page }) => {
    const userId = await requireUser(ctx, sessionToken);
    const templateId = await templateFor(ctx, userId, lift);
    const found = [];
    let p = Math.max(1, Math.floor(page)), pageCount = p;
    for (const last = p + SCAN_PAGES - 1; p <= last && p <= pageCount && found.length < WANT_WORKOUTS; p++) {
      const r = await hevyJson<{ page_count: number; workouts: HevyWorkout[] }>(ctx, userId, `/v1/workouts?page=${p}&pageSize=10`);
      pageCount = r.page_count;
      for (const w of r.workouts) {
        const exercises = w.exercises
          .filter((e) => e.exercise_template_id === templateId)
          .map((e) => ({
            index: e.index,
            sets: e.sets.map((s) => ({ index: s.index, type: s.type, weightKg: s.weight_kg, reps: s.reps, rpe: s.rpe, durationS: s.duration_seconds ?? null })),
          }));
        if (exercises.length) found.push({ id: w.id, title: w.title, start: w.start_time, exercises });
      }
    }
    return { workouts: found, nextPage: p <= pageCount ? p : null };
  },
});

/** Links an analysis to a set, reading the set back from GET /v1/workouts/{id} so nothing comes from the client. */
export const link = action({
  args: { sessionToken: v.string(), analysisId: v.id("analyses"), workoutId: v.string(), exerciseIndex: v.number(), setIndex: v.number() },
  handler: async (ctx, a): Promise<LinkedSet> => {
    const userId = await requireUser(ctx, a.sessionToken);
    const analysis = await ctx.runQuery(internal.analyses.forUser, { userId, id: a.analysisId });
    if (!analysis) throw new ConvexError("Check not found");
    const templateId = await templateFor(ctx, userId, analysis.lift);
    const w = await hevyJson<HevyWorkout>(ctx, userId, `/v1/workouts/${checkId(a.workoutId)}`);
    const ex = w.exercises.find((e) => e.index === a.exerciseIndex && e.exercise_template_id === templateId);
    const set = ex?.sets.find((s) => s.index === a.setIndex);
    if (!ex || !set) throw new ConvexError("That set isn't from this exercise in this workout");
    const linked = {
      workoutId: w.id,
      workoutTitle: w.title,
      workoutStart: w.start_time,
      exerciseIndex: ex.index,
      setIndex: set.index,
      setType: set.type,
      weightKg: set.weight_kg,
      reps: set.reps,
      rpe: set.rpe,
      ...(set.duration_seconds != null && { durationS: set.duration_seconds }), // timed holds
    };
    await ctx.runMutation(internal.analyses.setLinked, { id: a.analysisId, linked });
    return linked;
  },
});

// ---------- (b) Trend (read-workout) ----------

type HistoryEntry = { workout_start_time: string; set_type: string; weight_kg: number | null; reps: number | null };

/**
 * GET /v1/exercise_history/{id}, joined with this user's own linked checks: first breakdown
 * rep against load as a share of e1RM. Compares the user only with their own past sets.
 */
export const trend = action({
  args: { sessionToken: v.string(), lift },
  handler: async (ctx, { sessionToken, lift }): Promise<TrendPoint[]> => trendPoints(ctx, await requireUser(ctx, sessionToken), lift),
});

export async function trendPoints(ctx: ActionCtx, userId: Id<"users">, lift: string): Promise<TrendPoint[]> {
    const templateId = await templateFor(ctx, userId, lift);
    const r = await hevyJson<{ exercise_history: HistoryEntry[] }>(ctx, userId, `/v1/exercise_history/${templateId}`);
    const history = r.exercise_history.map((h) => ({ start: h.workout_start_time, setType: h.set_type, weightKg: h.weight_kg, reps: h.reps }));
    const all: Doc<"analyses">[] = await ctx.runQuery(internal.analyses.listInternal, { userId, lift });
    const checks = all.filter((a) => a.linked);
    return checks.map((a) => {
      const l = a.linked!;
      const e1rmKg = e1rmAt(history, l.workoutStart);
      return {
        analysisId: a._id,
        date: l.workoutStart,
        weightKg: l.weightKg,
        loggedReps: l.reps,
        rpe: l.rpe,
        e1rmKg,
        share: e1rmKg && l.weightKg ? l.weightKg / e1rmKg : null,
        breakdownRep: a.breakdownRep,
        detectedReps: a.reps.length,
        assessed: a.reps.filter((x) => x.status !== "cant_assess").length,
      };
    });
}

// ---------- (c) Writes, each after the user tapped "Add to Hevy" on an approval card ----------

/** Pin a form cue (modify-exercise). One Forma note per lift: created once, then its text is replaced. */
export const pinNote = action({
  args: { sessionToken: v.string(), lift, content: v.string() },
  handler: async (ctx, a): Promise<Id<"writes">> => {
    const content = a.content.trim();
    if (!content || content.length > NOTE_MAX) throw new ConvexError(`A note must be 1 to ${NOTE_MAX} characters`);
    const userId = await requireUser(ctx, a.sessionToken);
    const templateId = await templateFor(ctx, userId, a.lift);

    // Read the live text first, so undo restores what was really there (the user may have edited it in Hevy).
    const active: Doc<"writes"> | null = await ctx.runQuery(internal.writes.activeNote, { userId, lift: a.lift });
    let previous: string | undefined;
    if (active) {
      const notes = await hevyJson<{ pinned_notes: { id: string; content: string }[] }>(
        ctx, userId, `/v1/pinned_notes?exercise_template_id=${templateId}&pageSize=100`,
      );
      previous = notes.pinned_notes.find((n) => n.id === active.hevyId)?.content;
    }
    // Already pinned with this exact text: writing again would log a no-op change whose undo changes nothing.
    if (active && previous === content) return active._id;

    let hevyId: string;
    if (active && previous !== undefined) {
      const res = await hevy(ctx, userId, `/v1/pinned_notes/${checkId(active.hevyId)}`, { method: "PUT", body: { pinned_note: { content } } });
      if (!res.ok) throw failed(res, "updating the pinned note");
      hevyId = active.hevyId;
    } else {
      // No Forma note yet, or the user deleted it in Hevy.
      const note = await hevyJson<{ id: string }>(ctx, userId, "/v1/pinned_notes", {
        method: "POST",
        body: { pinned_note: { exercise_template_id: templateId, content } },
      });
      hevyId = note.id;
    }
    return ctx.runMutation(internal.writes.record, {
      userId, lift: a.lift, kind: "pinned_note", hevyId, content,
      createdNote: previous === undefined, previousContent: previous, undone: false,
    });
  },
});

/** Undo the latest pinned-note change: DELETE a note Forma created, or PUT back the text it replaced. */
export const undo = action({
  args: { sessionToken: v.string(), writeId: v.id("writes") },
  handler: async (ctx, { sessionToken, writeId }) => {
    const userId = await requireUser(ctx, sessionToken);
    const w = await ctx.runQuery(internal.writes.get, { userId, id: writeId });
    if (!w || w.undone) throw new ConvexError("Nothing to undo");
    if (w.kind !== "pinned_note") throw new ConvexError("Hevy's API can't delete routines. Delete it in the Hevy app.");
    const active = await ctx.runQuery(internal.writes.activeNote, { userId, lift: w.lift });
    if (active?._id !== w._id) throw new ConvexError("Only the latest change to a note can be undone");
    const path = `/v1/pinned_notes/${checkId(w.hevyId)}`;
    const res = w.createdNote
      ? await hevy(ctx, userId, path, { method: "DELETE" })
      : await hevy(ctx, userId, path, { method: "PUT", body: { pinned_note: { content: w.previousContent } } });
    if (!res.ok && res.status !== 404) throw failed(res, "undoing the note"); // 404: already gone in Hevy
    await ctx.runMutation(internal.writes.markUndone, { id: w._id });
  },
});

/** Corrective routine (modify-routine). No delete route exists, so the approval card says undo happens in Hevy. */
export const createRoutine = action({
  args: { sessionToken: v.string(), lift, title: v.string(), notes: v.string(), accessory: v.string() },
  handler: async (ctx, a): Promise<Id<"writes">> => {
    if (!a.title.trim() || a.title.length > 100 || a.notes.length > NOTE_MAX) throw new ConvexError("Routine title or notes too long");
    const userId = await requireUser(ctx, a.sessionToken);
    checkKey(a.lift);
    const accessoryId = (await templates(ctx, userId, [a.accessory])).get(a.accessory)!;
    const sets = Array.from({ length: ROUTINE.sets }, () => ({
      type: "normal", weight_kg: null, reps: null, rep_range: { start: ROUTINE.repStart, end: ROUTINE.repEnd },
    }));
    const res = await hevy(ctx, userId, "/v1/routines", {
      method: "POST",
      body: {
        routine: {
          title: a.title.trim(),
          folder_id: null,
          notes: a.notes,
          exercises: [{ exercise_template_id: accessoryId, superset_id: null, rest_seconds: ROUTINE.restSeconds, notes: a.notes, sets }],
        },
      },
    });
    if (res.status === 403) {
      const e = (await res.json().catch(() => ({}))) as { message?: string };
      throw new ConvexError(e.message ?? "Hevy won't create more routines on this account.");
    }
    if (!res.ok) throw failed(res, "creating the routine");
    const { routine } = (await res.json()) as { routine: { id: string } };
    return ctx.runMutation(internal.writes.record, {
      userId, lift: a.lift, kind: "routine", hevyId: routine.id,
      content: `${a.title.trim()}: ${a.accessory}, ${ROUTINE.sets} × ${ROUTINE.repStart}–${ROUTINE.repEnd}`, undone: false,
    });
  },
});

/** The user's own custom exercises (GET /v1/exercise_templates, custom only), for adding generic exercises. */
export const customExercises = action({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }): Promise<{ templateId: string; title: string }[]> => {
    const userId = await requireUser(ctx, sessionToken);
    const out: { templateId: string; title: string }[] = [];
    for (let page = 1; ; page++) {
      const r = await hevyJson<TemplatePage>(ctx, userId, `/v1/exercise_templates?page=${page}&pageSize=100`);
      for (const t of r.exercise_templates) if (t.is_custom) out.push({ templateId: t.id, title: t.title });
      if (page >= r.page_count) break;
    }
    return out;
  },
});
