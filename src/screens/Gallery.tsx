import raw from "../../fixtures/squat/IMG_8490.lite.CPU.15fps.json?raw";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { Draft } from "../../convex/aiRules";
import { analyze, type Judge } from "../analysis/analyze";
import type { Finding } from "../analysis/breakdown";
import { buildReference } from "../analysis/generic";
import { fromDraft, patternById } from "../analysis/patterns";
import { SQUAT } from "../analysis/profiles";
import { summarize, type StoredRep } from "../analysis/summary";
import { buildTrack } from "../analysis/track";
import type { ExerciseInfo } from "../exercise";
import type { PoseRun } from "../pose";
import { Header } from "../ui";
import { MoreInfo, noteText, ResultView } from "./Result";

// Dev only (#/gallery): the result screen in every state, with made-up results on the real IMG_8490 landmarks.
// There's no video here, so frames are drawn on black with a faint skeleton. Nothing is sent anywhere.

const RUN: PoseRun = JSON.parse(raw);
const PATTERN = patternById("squat")!;

const lim = (metric: string, value: number, bound: number): Finding => ({ metric, value, reason: "limit", bound, baseline: null, baselineRep: null });
const drift = (metric: string): Finding => ({ metric, value: 4, reason: "drift", bound: 3, baseline: -5, baselineRep: 0 });
const D = [lim("depth", 9, 5)], T = [lim("torso", 60, 55)], S = [lim("standUp", 140, 155)];
const reps = (...rs: (Finding[] | "." | "?")[]): StoredRep[] =>
  rs.map((r) => r === "?" ? { status: "cant_assess", confidence: 0.5, values: {}, findings: [] }
    : { status: r === "." ? "pass" : "fail", confidence: 0.93, values: Object.fromEntries((r === "." ? [] : r).map((f) => [f.metric, f.value])), findings: r === "." ? [] : r });

const base: ExerciseInfo = {
  key: "t:gallery", title: "Squat (Barbell)", thumbnailUrl: null, templateId: null, custom: false, source: "pattern",
  profile: PATTERN, reference: null, hasOwn: false, patternName: "squat", aiApproved: false, setup: PATTERN.setup, cantSee: PATTERN.cantSee, state: { kind: "beta" },
};
const expert: ExerciseInfo = { ...base, key: "squat", source: "expert", profile: SQUAT, patternName: null, setup: SQUAT.setup, cantSee: SQUAT.cantSee };
// IMG_8490 as its own reference, with the knee curve bent 20° more, so the made-up "straighter knee" deviation shows.
const REF = (() => {
  const r = buildReference(buildTrack(RUN));
  if ("error" in r) throw new Error(r.error);
  return { ...r, angles: r.angles.map((a) => (a.id === "knee" ? { ...a, mean: a.mean.map((v) => (v === null ? null : v - 20)) } : a)) };
})();
const yours: ExerciseInfo = { ...base, title: "Pause Squat (Barbell)", source: "yours", profile: null, reference: REF, hasOwn: true, patternName: null };
const oldDraft = fromDraft({
  supported: true, reason: "", name: "box squat", view: "side", signal: { point: "hip", axis: "y", startsAt: "top", span: null },
  metrics: [{ id: "depth", label: "Knee angle at the bottom", measure: "angle", points: ["hip", "knee", "ankle"], scale: null, read: "turn", min: null, max: 100, drift: 15, fault: "Didn't lower far enough", cue: "Sit back until you touch the box.", filming: "Film side-on." }],
} as unknown as Draft); // saved before Dec 22: no phrases
const ai: ExerciseInfo = { ...base, title: "Box Squat (Barbell)", source: "ai", profile: oldDraft, patternName: "box squat" };
const dev = (value: number): StoredRep => ({ status: "fail", confidence: 0.95, values: { "dev:knee": value, "at:knee": 0.5 }, findings: [lim("dev:knee", value, 12)] });

type State = { name: string; ex: ExerciseInfo; reps?: StoredRep[]; linkedReps?: number; noVideo?: boolean };
const STATES: State[] = [
  { name: "Every rep (real result, squat rules)", ex: base },
  { name: "Most reps", ex: base, reps: reps(".", D, D, ".", D) },
  { name: "Fine, then fails to the end", ex: base, reps: reps(".", ".", ".", D, D) },
  { name: "One rep", ex: base, reps: reps(".", ".", D, ".", ".") },
  { name: "Two faults", ex: base, reps: reps(D, D, D, [...D, ...T], D) },
  { name: "Three faults (swipe)", ex: base, reps: reps(D, [...D, ...T], D, [...D, ...S], D) },
  { name: "Change from rep 1 only", ex: base, reps: reps(".", ".", [drift("depth")], [drift("depth")], [drift("depth")]) },
  { name: "No faults", ex: base, reps: reps(".", ".", ".", ".", ".") },
  { name: "Nothing could be checked (real result, expert rules)", ex: expert },
  { name: "Unchecked reps and a rep-count mismatch", ex: base, reps: reps(".", D, "?", D, D), linkedReps: 6 },
  { name: "Two-sided limit (expert torso lean)", ex: expert, reps: reps(".", ".", [lim("torsoLean", 58, 55)], [lim("torsoLean", 59, 55)], [lim("torsoLean", 61, 55)]) },
  { name: "Bar over midfoot: feet cut off, so no drawing", ex: expert, reps: reps(".", [lim("barOverMidfoot", 0.2, 0.15)], ".", ".", ".") },
  { name: "Against your reference", ex: yours, reps: [{ status: "pass", confidence: 0.95, values: { "dev:knee": 2, "at:knee": 0.5 }, findings: [] }, dev(20), dev(22), dev(19), dev(24)] },
  { name: "Claude's draft saved without phrases", ex: ai, reps: reps(".", ".", D, D, D) },
  { name: "Video not on this phone", ex: base, noVideo: true },
];

function fake(s: State, judge: Judge): Doc<"analyses"> {
  const stored = s.reps ?? analyze(RUN, judge).stored;
  const first = stored.findIndex((r) => r.status === "fail");
  return {
    _id: "gallery" as Id<"analyses">, _creationTime: Date.parse("2026-12-22T10:00:00Z"), userId: "gallery" as Id<"users">,
    lift: s.ex.key, clip: "IMG_8490.MOV", side: "left", breakdownRep: first >= 0 ? first : null, reps: stored.map((r, k) => ({ concentricS: 1.1 + 0.1 * k, ...r })),
    ...(s.linkedReps !== undefined && { linked: { workoutId: "w", workoutTitle: "Leg day", workoutStart: "2026-12-22T09:00:00Z", exerciseIndex: 0, setIndex: 2, setType: "normal", weightKg: 100, reps: s.linkedReps, rpe: 8 } }),
  };
}

export default function Gallery({ n, view }: { n?: string; view?: string }) {
  const i = Number(n);
  const s = STATES[i];
  if (!s)
    return (
      <>
        <Header title="Result gallery" />
        <main className="screen">
          <p className="muted">Made-up results on the real IMG_8490 landmarks. Dev builds only.</p>
          <ol className="stack">{STATES.map((x, k) => <li key={k}><a href={`#/gallery/${k}`}>{x.name}</a></li>)}</ol>
        </main>
      </>
    );
  const judge: Judge = { profile: s.ex.profile, reference: s.ex.reference };
  const a = fake(s, judge);
  const again = analyze(RUN, judge);
  const sum = summarize(a.reps, judge, again.camera.problems);
  const nav = (
    <p className="muted small">
      Gallery {i + 1}/{STATES.length}: {s.name} · {i > 0 && <a href={`#/gallery/${i - 1}`}>‹ prev</a>} {i < STATES.length - 1 && <a href={`#/gallery/${i + 1}`}>next ›</a>} · <a href="#/gallery">all</a>
    </p>
  );
  if (view === "more") return <>{nav}<MoreInfo a={a} ex={s.ex} units="kg" ai={false} /></>;
  return (
    <>
      <ResultView key={i} a={a} ex={s.ex} judge={judge} sum={sum} clip={null} again={again} landmarks={s.noVideo ? undefined : RUN} moreHref={`#/gallery/${i}/more`}
        pinned={() => false}
        sheet={(f) => <div className="approval"><h3>Pin this cue in Hevy</h3><blockquote>{noteText(a, "kg", s.ex, f)}</blockquote><p className="muted">Gallery: nothing is written.</p></div>} />
      {nav}
    </>
  );
}
