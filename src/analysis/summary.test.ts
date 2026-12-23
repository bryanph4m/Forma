import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { Draft } from "../../convex/aiRules";
import type { PoseRun } from "../pose";
import { analyze } from "./analyze";
import type { Finding } from "./breakdown";
import { buildReference } from "./generic";
import { fromDraft, patternById, PATTERNS } from "./patterns";
import { PROFILES, SQUAT } from "./profiles";
import { summarize, type Judge, type StoredRep } from "./summary";
import { synthRun } from "./synth";
import { buildTrack } from "./track";

const squat: Judge = { profile: patternById("squat")!, reference: null };

// Reps by hand: "." passes, "?" can't be assessed, otherwise the faults on that rep.
const lim = (metric: string, value = 9, bound = 5): Finding => ({ metric, value, reason: "limit", bound, baseline: -5, baselineRep: 0 });
const drift = (metric: string, baselineRep = 0): Finding => ({ metric, value: 4, reason: "drift", bound: 3, baseline: -5, baselineRep });
const set = (...reps: (Finding[] | "." | "?")[]): StoredRep[] =>
  reps.map((r) => r === "?" ? { status: "cant_assess", confidence: 0.4, values: {}, findings: [] }
    : { status: r === "." || !r.length ? "pass" : "fail", confidence: 0.95, values: {}, findings: r === "." ? [] : r });
const D = [lim("depth")], T = [lim("torso", 60, 55)];
const say = (reps: StoredRep[], judge = squat) => summarize(reps, judge).headline;

test("wording table", () => {
  expect(say(set(D, D, D, D, D))).toBe("You stop short of parallel on every rep.");
  expect(say(set(".", ".", D, D, ".", D, D, D))).toBe("You stop short of parallel on most reps, starting at rep 3.");
  expect(say(set(".", ".", ".", ".", ".", D, D, D))).toBe("Your first 5 reps look good. From rep 6, you stop short of parallel.");
  expect(say(set(".", ".", ".", D, ".", ".", ".", "."))).toBe("You stop short of parallel on rep 4. The rest look good.");
  expect(say(set(".", ".", D, D, D, D, [...D, ...T], D))).toBe("Your first 2 reps look good. From rep 3, you stop short of parallel. You also lean far forward at the bottom on rep 7.");
  expect(say(set(".", ".", ".", ".", ".", ".", ".", "."))).toBe("All 8 reps look good.");
  const none = summarize(set("?", "?", "?"), squat, [{ code: "too_small", message: "Move closer." }, { code: "not_side", message: "Film from the side." }]);
  expect(none.headline).toBe("Forma couldn't check this set.");
  expect(none.fix).toBe("Film from the side."); // the wrong view matters more than size
});

test("the fix is the main fault's cue", () => {
  expect(summarize(set(D, D), squat).fix).toBe("Sit down until your hips are level with your knees.");
  expect(summarize(set(".", "."), squat).fix).toBeNull();
});

test("only one extra fault is named, but up to three get a frame", () => {
  const s = summarize(set(D, D, [...D, ...T], [lim("standUp", 140, 155)]), squat);
  expect(s.faults.map((f) => f.key)).toEqual(["depth:limit", "torso:limit", "standUp:limit"]);
  expect(s.headline).not.toMatch(/stand/);
  expect(s.faults[1].sentence).toBe("You lean far forward at the bottom on rep 3.");
  expect(s.faults[2].fix).toBe("Finish each rep standing tall with straight knees.");
});

test("ties go to the fault that appears first in the set", () => {
  expect(summarize(set(".", D, T, T, D), squat).faults[0].key).toBe("depth:limit");
  expect(summarize(set(T, D, ".", D, T), squat).faults[0].key).toBe("torso:limit");
});

test("drift only: says the rep changed, never that it missed the limit", () => {
  const s = summarize(set(".", ".", ".", [drift("depth")], [drift("depth")]), squat);
  expect(s.headline).toBe("Your first 3 reps look good. From rep 4, you squat less deep than on rep 1.");
  expect(s.headline).not.toMatch(/parallel/);
  expect(say(set(".", ".", [drift("depth")], ".", "."))).toBe("On rep 3, you squat less deep than on rep 1. The rest look good.");
  expect(say(set("?", ".", [drift("depth", 1)], [drift("depth", 1)], ".", [drift("depth", 1)]))).toBe("On most reps, starting at rep 3, you squat less deep than on rep 2.");
});

test("the main fault can start after the breakdown rep", () => {
  const s = summarize(set(".", T, ".", D, D, D, D), squat); // breakdownRep is rep 2 (torso), but depth fails more reps
  expect(s.headline).toBe("You stop short of parallel on most reps, starting at rep 4. You also lean far forward at the bottom on rep 2.");
  expect(s.rep).toBe(3);
});

test("reps that couldn't be checked, in the middle of a set", () => {
  expect(say(set(".", D, "?", D, D))).toBe("You stop short of parallel on most reps, starting at rep 2."); // not "from rep 2": rep 3 wasn't checked
  expect(say(set(D, "?", D))).toBe("You stop short of parallel on every rep Forma checked.");
  expect(say(set(".", D, "?", "."))).toBe("You stop short of parallel on rep 2. The other reps Forma checked look good.");
  expect(say(set(".", "?", ".", "."))).toBe("All 3 checked reps look good.");
  expect(say(set(".", D, ".", ".", ".", D, "."))).toBe("You stop short of parallel on 2 reps, starting at rep 2.");
});

test("a two-sided limit has a phrase for each direction", () => {
  const expert: Judge = { profile: SQUAT, reference: null };
  const lean = (value: number, bound: number) => [{ metric: "torsoLean", value, reason: "limit" as const, bound, baseline: null, baselineRep: null }];
  expect(say(set(lean(60, 55), "."), expert)).toBe("You lean further forward than Hevy's demo on rep 1. The rest look good.");
  expect(say(set(lean(30, 35), "."), expert)).toBe("You stay more upright than Hevy's demo on rep 1. The rest look good.");
});

test("reference comparisons say how, without degrees", () => {
  const run = synthRun(80, (i) => ({ hip: { x: 0.5, y: 0.52 - 0.2 * (1 - Math.cos((2 * Math.PI * Math.max(0, i - 10)) / 30)) / 2 } }));
  const ref = buildReference(buildTrack(run));
  if ("error" in ref) throw new Error(ref.error);
  const judge: Judge = { profile: null, reference: ref };
  const knee = (value: number) => ({ status: "fail" as const, confidence: 1, values: { "at:knee": 0.5 }, findings: [{ metric: "dev:knee", value, reason: "limit" as const, bound: 12, baseline: null, baselineRep: null }] });
  const s = summarize([knee(20), knee(20)], judge);
  expect(s.headline).toBe("You keep your knee straighter than in your reference at the bottom on every rep.");
  expect(s.fix).toBe("Bend your knee more at the bottom, as in your reference.");
  expect(summarize([knee(-20), knee(-20)], judge).headline).toMatch(/^You bend your knee more than in your reference at the bottom/);
});

test("Claude's drafts saved without phrases fall back to the fault", () => {
  const old = fromDraft({
    supported: true, reason: "", name: "press", view: "side", signal: { point: "wrist", axis: "y", startsAt: "top", span: null },
    metrics: [{ id: "depth", label: "Elbow angle at the bottom", measure: "angle", points: ["shoulder", "elbow", "wrist"], scale: null, read: "turn", min: null, max: 100, drift: 15, fault: "Didn't lower far enough", cue: "Lower further.", filming: "Film side-on." }],
  } as unknown as Draft);
  const judge: Judge = { profile: old, reference: null };
  expect(say(set(D, D), judge)).toBe("Main issue: didn't lower far enough.");
  expect(say(set(".", ".", D), judge)).toBe("Main issue: didn't lower far enough on rep 3. The rest look good.");
  expect(say(set(".", [drift("depth")], [drift("depth")]), judge)).toBe("Main issue: elbow angle at the bottom changed from rep 1, starting at rep 2.");
});

// ---------- Every metric's words ----------

const ALL = [...Object.values(PROFILES), ...PATTERNS];
const NUMBER_UNIT = /\d\s*(°|%|×|x\b|kg|lb|s\b|sec|shins?\b|upper arms?\b|torsos?\b|cm\b|m\b)/i;
const BANNED = /\b(drift|metric|pattern|profile|concentric|e1rm|confidence|degrees?|ratio)\b/i;

test("every metric has the phrases it needs, with no numbers", () => {
  let n = 0;
  for (const p of ALL)
    for (const m of p.metrics) {
      n++;
      const c = m.cue!, at = `${p.id}.${m.id}`;
      const twoSided = m.rule.min !== undefined && m.rule.max !== undefined;
      if (twoSided) expect(c.youHigh && c.youLow, at).toBeTruthy();
      else if (m.rule.min !== undefined || m.rule.max !== undefined) expect(c.you, at).toBeTruthy();
      if (m.rule.drift !== undefined) expect(c.youDrift, at).toBeTruthy();
      for (const s of [c.you, c.youHigh, c.youLow, c.youDrift].filter(Boolean) as string[]) {
        expect(s, at).toMatch(/^(you|your|the) [a-z]/);
        expect(s, at).not.toMatch(/\d|[.!?]$/);
      }
    }
  expect(n).toBeGreaterThan(85); // 85 before Phase 3's new patterns
});

test("no summary shows a number with a unit, or the words the result screen avoids", () => {
  const texts: string[] = [];
  for (const p of ALL.filter((x) => !x.hold)) // a hold's time is its result: "You held a straight plank for 38 s" (see holds.test.ts)
    for (const m of p.metrics) {
      const judge: Judge = { profile: p, reference: null };
      const fs: Finding[] = [];
      if (m.rule.max !== undefined) fs.push({ metric: m.id, value: m.rule.max + 1, reason: "limit", bound: m.rule.max, baseline: 0, baselineRep: 0 });
      if (m.rule.min !== undefined) fs.push({ metric: m.id, value: m.rule.min - 1, reason: "limit", bound: m.rule.min, baseline: 0, baselineRep: 0 });
      if (m.rule.drift !== undefined) fs.push({ metric: m.id, value: 1, reason: "drift", bound: 0, baseline: 0, baselineRep: 0 });
      for (const f of fs)
        for (const shape of [[[f], [f], [f]], [".", [f], "."], [".", ".", [f], [f]], [[f], ".", [f], [f], "?"], [".", ".", ".", [f], ".", ".", [f]]] as Parameters<typeof set>[]) {
          const s = summarize(set(...shape), judge);
          texts.push(s.headline, s.fix ?? "", ...s.faults.map((x) => x.sentence));
        }
    }
  texts.push(say(set("?", "?")), say(set(".", ".")), summarize(set("?"), { profile: SQUAT, reference: null }).fix!);
  for (const t of texts) {
    expect(t).not.toMatch(NUMBER_UNIT);
    expect(t).not.toMatch(BANNED);
  }
  expect(texts.length).toBeGreaterThan(500);
});

// ---------- Real clip ----------

const IMG_8490: PoseRun = JSON.parse(readFileSync("fixtures/squat/IMG_8490.lite.CPU.15fps.json", "utf8"));

test("IMG_8490, squat pattern: stops short of parallel on every rep", () => {
  const a = analyze(IMG_8490, squat);
  const s = summarize(a.stored, squat, a.camera.problems);
  expect(s.headline).toBe("You stop short of parallel on every rep.");
  expect(s.fix).toBe("Sit down until your hips are level with your knees.");
  expect(s.rep).toBe(0);
});

test("IMG_8490, squat expert profile: feet cut off, so Forma couldn't check it", () => {
  const judge: Judge = { profile: SQUAT, reference: null };
  const a = analyze(IMG_8490, judge);
  expect(a.camera.ok).toBe(false);
  const s = summarize(a.stored, judge, a.camera.problems);
  expect(s.headline).toBe("Forma couldn't check this set.");
  expect(s.fix).toMatch(/feet are cut off/);
  expect(s.faults).toEqual([]);
});

test("the one-line brief for lists leads with the fault", () => {
  expect(summarize(set(".", ".", ".", ".", ".", D, D, D), squat).brief).toBe("From rep 6, you stop short of parallel.");
  expect(summarize(set(".", D, ".", [...D, ...T]), squat).brief).toBe("You stop short of parallel on 2 reps, starting at rep 2.");
  expect(summarize(set(".", "."), squat).brief).toBe("All 2 reps look good.");
});
