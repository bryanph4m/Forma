import { MIN_CONFIDENCE, type Finding, type RepStatus } from "./breakdown";
import { byImportance, type CameraProblem } from "./camera";
import { driftText, metricDef } from "./cues";
import { phaseWords, type Reference } from "./generic";
import type { Judge } from "./analyze";

// The result screen in two sentences: what usually goes wrong and where in the set, then how to fix it.
// Rule-based, works with AI off. No numbers except rep numbers: no degrees, ratios, limits or percentages.

export type StoredRep = { status: RepStatus; confidence: number; values: Record<string, number | null>; findings: Finding[] };
export type { Judge };

export type Fault = {
  /** The metric and which way it went wrong: a limit, each direction of a two-sided limit, or a change from the baseline rep. */
  key: string;
  /** The finding on the first rep with this fault, for drawing it. */
  finding: Finding;
  /** 0-based reps with this fault, in order. */
  reps: number[];
  /** The rep to show: the first one with this fault. */
  rep: number;
  /** This fault on its own, for its frame. */
  sentence: string;
  fix: string | null;
};

export type Summary = {
  headline: string;
  /** The headline without the "also" sentence: one line for lists. */
  brief: string;
  fix: string | null;
  /** Most reps first (ties: first in the set), at most 3. faults[0] is the main fault. */
  faults: Fault[];
  /** The rep to show first. null when there are no reps. */
  rep: number | null;
  total: number;
  checked: number;
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

type Words = { kind: "limit" | "drift" | "fallback"; phrase: string; key: string; fix: string | null };

/** Second-person phrases for a reference deviation, without the degrees (see deviationText in generic.ts). */
function referenceWords(ref: Reference, f: Finding, at: number): Words {
  const id = f.metric.slice(4);
  const a = ref.angles.find((x) => x.id === id);
  const when = phaseWords(at, ref.signal.startsAt);
  const key = `${f.metric}:${f.value < 0 ? "low" : "high"}`;
  const say = (phrase: string, fix: string): Words => ({ kind: "limit", key, phrase: `${phrase} than in your reference ${when}`, fix: `${cap(fix)} ${when}, as in your reference.` });
  if (!a) return { kind: "fallback", key, phrase: "moved differently from your reference", fix: null };
  if (a.kind === "joint" && id.endsWith("shoulder")) {
    const arm = a.label.replace("shoulder", "arm");
    return f.value < 0 ? say(`you keep your ${arm} closer to your body`, `lift your ${arm} further`) : say(`you lift your ${arm} further`, `keep your ${arm} closer to your body`);
  }
  if (a.kind === "joint")
    return f.value < 0 ? say(`you bend your ${a.label} more`, `keep your ${a.label} straighter`) : say(`you keep your ${a.label} straighter`, `bend your ${a.label} more`);
  if (id === "shin")
    return f.value > 0 ? say("your knees travel further forward", "keep your shins more upright") : say("your shins stay more upright", "let your knees travel forward more");
  if (ref.view === "front") return say("you tilt further to one side", "keep your torso level");
  return f.value > 0 ? say("you lean further forward", "keep your chest up") : say("you stay more upright", "lean forward a little more");
}

/** The words for one finding: its phrase, which way it went wrong, and its fix. */
export function wordsOf(judge: Judge, f: Finding, values: Record<string, number | null>): Words {
  if (f.metric.startsWith("dev:")) {
    const ref = judge.reference;
    const at = values[`at:${f.metric.slice(4)}`] ?? 0.5;
    return ref ? referenceWords(ref, f, at) : { kind: "fallback", key: f.metric, phrase: "moved differently from your reference", fix: null };
  }
  const m = metricDef(judge.profile, f.metric);
  const fix = m?.cue?.cue ?? null;
  if (f.reason === "drift") {
    const phrase = m?.cue?.youDrift;
    return phrase
      ? { kind: "drift", key: `${f.metric}:drift`, phrase: driftText(m, f), fix }
      : { kind: "fallback", key: `${f.metric}:drift`, phrase: driftText(m, f), fix };
  }
  const high = f.value > f.bound;
  const two = m?.cue?.youHigh && m.cue.youLow;
  const phrase = two ? (high ? m!.cue!.youHigh! : m!.cue!.youLow!) : m?.cue?.you;
  const key = `${f.metric}:${two ? (high ? "high" : "low") : "limit"}`;
  if (phrase) return { kind: "limit", key, phrase, fix };
  // Claude drafts saved before Dec 22 have no phrases: say the fault plainly.
  const fault = (m && m.faultHigh && m.faultLow ? (high ? m.faultHigh : m.faultLow) : m?.cue?.fault) ?? m?.label ?? f.metric;
  return { kind: "fallback", key, phrase: fault, fix };
}

type Shape = "every" | "one" | "tail" | "most" | "some";

function shapeOf(reps: number[], statuses: RepStatus[], checked: number): Shape {
  if (reps.length === checked) return "every";
  if (reps.length === 1) return "one";
  const k = reps[0], set = new Set(reps);
  // Fine, then this fault to the end: every rep before it passed and every rep from it on has it.
  if (k > 0 && statuses.slice(0, k).every((s) => s === "pass") && statuses.slice(k).every((_, i) => set.has(k + i))) return "tail";
  return reps.length > checked / 2 ? "most" : "some";
}

const firstGood = (k: number) => (k === 1 ? "Your first rep looks good." : `Your first ${k} reps look good.`);

function sentence(w: Words, reps: number[], shape: Shape, allChecked: boolean) {
  const k = reps[0] + 1;
  const P = w.phrase;
  if (w.kind === "fallback")
    return `Main issue: ${lower(P)}${shape === "every" ? "" : shape === "one" ? ` on rep ${k}` : `, starting at rep ${k}`}.`;
  if (w.kind === "drift")
    switch (shape) {
      case "one": return `On rep ${k}, ${P}.`;
      case "tail": return `${firstGood(k - 1)} From rep ${k}, ${P}.`;
      case "some": return `On ${reps.length} reps, starting at rep ${k}, ${P}.`;
      default: return `On most reps, starting at rep ${k}, ${P}.`;
    }
  switch (shape) {
    case "every": return `${cap(P)} on every rep${allChecked ? "" : " Forma checked"}.`;
    case "one": return `${cap(P)} on rep ${k}.`;
    case "tail": return `${firstGood(k - 1)} From rep ${k}, ${P}.`;
    case "most": return `${cap(P)} on most reps, starting at rep ${k}.`;
    case "some": return `${cap(P)} on ${reps.length} reps, starting at rep ${k}.`;
  }
}

/** The second fault, after the main one: "You also lean forward on rep 7." */
function alsoSentence(w: Words, reps: number[], shape: Shape) {
  const k = reps[0] + 1;
  const where = shape === "every" ? "on every rep" : shape === "one" ? `on rep ${k}` : `on ${reps.length} reps, starting at rep ${k}`;
  if (w.kind === "fallback") return `Also: ${lower(w.phrase)} ${where}.`;
  if (w.kind === "drift") return `Also, ${where}, ${w.phrase}.`;
  return w.phrase.startsWith("you ") ? `You also ${w.phrase.slice(4)} ${where}.` : `Also, ${w.phrase} ${where}.`;
}

function cameraFix(reps: StoredRep[], judge: Judge, camera?: CameraProblem[]) {
  const worst = byImportance(camera ?? [])[0];
  if (worst) return worst.message;
  if (reps.every((r) => r.confidence < MIN_CONFIDENCE))
    return `Film from the ${judge.profile?.view ?? judge.reference?.view ?? "side"} with your whole body in frame, and keep your joints clear of the rack and plates.`;
  // Tracked well, but a measurement couldn't be taken: that metric's filming tip.
  const missing = reps.flatMap((r) => Object.entries(r.values).filter(([id, v]) => v === null && !id.startsWith("at:")).map(([id]) => id))[0];
  return metricDef(judge.profile, missing ?? "")?.cue?.filming ?? "Keep your whole body in frame for the whole set.";
}

/**
 * A timed hold in words: how long the position held, and when and how it broke. The one place a sentence shows a
 * number with a unit: the time is the result itself (Bryan, Dec 22: "You held a straight plank for 38 s").
 */
function summarizeHold(reps: StoredRep[], judge: Judge, camera?: CameraProblem[]): Summary {
  const what = judge.profile!.hold!.what, r = reps[0];
  const none = (headline: string): Summary => ({ headline, brief: headline, fix: cameraFix(reps, judge, camera), faults: [], rep: r ? 0 : null, total: reps.length, checked: 0 });
  if (!r) return none(`Forma couldn't find ${what} in this video.`);
  if (r.status === "cant_assess") return none("Forma couldn't check this hold.");
  const sec = (k: string) => Math.round(r.values[k] ?? 0);
  if (r.status === "pass") { const h = `You held ${what} for ${sec("held")} s.`; return { headline: h, brief: h, fix: null, faults: [], rep: 0, total: 1, checked: 1 }; }
  const f = r.findings[0], w = wordsOf(judge, f, r.values), good = sec("good");
  const sentence = good < 1 ? `${cap(w.phrase)} from the start of the hold.` : `You held ${what} for ${good} s. From ${good} s, ${w.phrase}.`;
  return { headline: sentence, brief: sentence, fix: w.fix, faults: [{ key: w.key, finding: f, reps: [0], rep: 0, sentence, fix: w.fix }], rep: 0, total: 1, checked: 1 };
}

/** Headline, fix, the main faults and the rep to show, from the stored reps. camera: the camera check's problems, if known. */
export function summarize(reps: StoredRep[], judge: Judge, camera?: CameraProblem[]): Summary {
  if (judge.profile?.hold) return summarizeHold(reps, judge, camera);
  const total = reps.length;
  const statuses = reps.map((r) => r.status);
  const checked = statuses.filter((s) => s !== "cant_assess").length;
  const firstChecked = statuses.findIndex((s) => s !== "cant_assess");

  if (!total) return { headline: "Forma couldn't find any reps in this set.", brief: "Forma couldn't find any reps.", fix: cameraFix(reps, judge, camera), faults: [], rep: null, total, checked };
  if (!checked) return { headline: "Forma couldn't check this set.", brief: "Forma couldn't check this set.", fix: cameraFix(reps, judge, camera), faults: [], rep: 0, total, checked };

  // Group findings by fault, in order of first appearance; a stable sort by count keeps ties in set order.
  const groups = new Map<string, { words: Words; finding: Finding; reps: number[] }>();
  reps.forEach((r, i) => {
    for (const f of r.findings) {
      const w = wordsOf(judge, f, r.values);
      const g = groups.get(w.key);
      if (!g) groups.set(w.key, { words: w, finding: f, reps: [i] });
      else if (!g.reps.includes(i)) g.reps.push(i);
    }
  });
  const ranked = [...groups.entries()].sort((a, b) => b[1].reps.length - a[1].reps.length).slice(0, 3);

  if (!ranked.length) {
    const headline = total === 1 ? "Your rep looks good." : checked === total ? `All ${total} reps look good.` : checked === 1 ? "The one rep Forma checked looks good." : `All ${checked} checked reps look good.`;
    return { headline, brief: headline, fix: null, faults: [], rep: firstChecked, total, checked };
  }

  const allChecked = checked === total;
  const faults: Fault[] = ranked.map(([key, g]) => ({
    key, finding: g.finding, reps: g.reps, rep: g.reps[0],
    sentence: sentence(g.words, g.reps, shapeOf(g.reps, statuses, checked), allChecked),
    fix: g.words.fix,
  }));
  const main = faults[0];
  // For lists: lead with where it starts, not "Your first 5 reps look good."
  const brief = main.sentence.replace(/^Your first (?:rep looks|\d+ reps look) good\. /, "");
  let headline = main.sentence;
  if (ranked.length > 1) headline += ` ${alsoSentence(ranked[1][1].words, ranked[1][1].reps, shapeOf(ranked[1][1].reps, statuses, checked))}`;
  else if (main.reps.length === 1) headline += statuses.every((s, i) => s === "pass" || i === main.rep) ? " The rest look good." : " The other reps Forma checked look good.";
  // Its own frame says only that fault; the first frame carries the headline.
  faults[0] = { ...main, sentence: headline };
  return { headline, brief, fix: main.fix, faults, rep: main.rep, total, checked };
}
