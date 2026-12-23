// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { sha256Hex } from "./crypto";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const sessionToken = "test-token";

async function setup() {
  const t = convexTest(schema, modules);
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", { hevyUserId: "u1", username: "lifter" });
    await ctx.db.insert("sessions", { tokenHash: await sha256Hex(sessionToken), userId: id });
    return id;
  });
  const check = (lift: string) => t.mutation(api.analyses.save, { sessionToken, lift, clip: "a.mov", side: "left", breakdownRep: null, reps: [] });
  return { t, userId, check };
}

describe("exercises.remove", () => {
  it("hides a built-in lift, deletes its checks and returns their ids; restore brings it back", async () => {
    const { t, check } = await setup();
    const squat = [await check("squat"), await check("squat")];
    const bench = await check("bench");

    const removed = await t.mutation(api.exercises.remove, { sessionToken, key: "squat" });
    expect(removed.sort()).toEqual(squat.sort());
    expect((await t.query(api.auth.me, { sessionToken }))!.hidden).toEqual(["squat"]);
    expect(await t.query(api.analyses.list, { sessionToken, lift: "squat" })).toEqual([]);
    expect((await t.query(api.analyses.list, { sessionToken, lift: "bench" })).map((a) => a._id)).toEqual([bench]);

    // Removing twice doesn't list it twice.
    await t.mutation(api.exercises.remove, { sessionToken, key: "squat" });
    expect((await t.query(api.auth.me, { sessionToken }))!.hidden).toEqual(["squat"]);

    await t.mutation(api.exercises.restore, { sessionToken, key: "squat" });
    expect((await t.query(api.auth.me, { sessionToken }))!.hidden).toEqual([]);
  });

  it("deletes an added exercise with its reference and checks", async () => {
    const { t, check } = await setup();
    const key = await t.mutation(api.exercises.add, { sessionToken, templateId: "abc", title: "Bicep Curl (Dumbbell)", thumbnailUrl: null, custom: false });
    const ids = [await check(key)];
    expect(await t.mutation(api.exercises.remove, { sessionToken, key })).toEqual(ids);
    expect(await t.query(api.exercises.get, { sessionToken, key })).toBeNull();
    expect(await t.query(api.analyses.list, { sessionToken, lift: key })).toEqual([]);
    expect((await t.query(api.auth.me, { sessionToken }))!.hidden).toEqual([]);
  });

  it("does nothing without a session", async () => {
    const { t, check } = await setup();
    await check("deadlift");
    expect(await t.mutation(api.exercises.remove, { sessionToken: "someone-else", key: "deadlift" })).toEqual([]);
    expect(await t.query(api.analyses.list, { sessionToken, lift: "deadlift" })).toHaveLength(1);
  });
});

describe("analyses.existing", () => {
  it("keeps only this user's checks that still exist, and answers null without a session", async () => {
    const { t, check } = await setup();
    const kept = await check("squat");
    const gone = await check("bench");
    await t.mutation(api.exercises.remove, { sessionToken, key: "bench" });
    expect(await t.query(api.analyses.existing, { sessionToken, ids: [kept, gone, "not-an-id"] })).toEqual([kept]);
    expect(await t.query(api.analyses.existing, { sessionToken: "nobody", ids: [kept] })).toBeNull();
  });
});
