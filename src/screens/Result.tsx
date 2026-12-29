import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { formatWeight, isLift, NOTE_MAX, ROUTINE } from "../../convex/shared";
import { analyze, VALIDATED, type Judge } from "../analysis/analyze";
import { MIN_CONFIDENCE } from "../analysis/breakdown";
import { cueOf, faultText, formatMetric, metricDef } from "../analysis/cues";
import { summarize, wordsOf, type Fault, type Summary } from "../analysis/summary";
import { loadClip, removeClip, type Clip } from "../clips";
import { judgeLine, useExercise, type ExerciseInfo } from "../exercise";
import { formatDate, go, installed, message, useSession } from "../session";
import type { PoseRun } from "../pose";
import { Header, Icon } from "../ui";
import { FaultFrames, type Slide } from "./FaultFrames";
import { Replay } from "./Replay";

type Analysis = Doc<"analyses">;
type Units = "kg" | "lb";
type Recomputed = ReturnType<typeof analyze>;

/** #/result/<id> (the set in five seconds), #/result/<id>/more (the detail), #/result/<id>/rep/<n> (one rep's replay and numbers). */
export function Result({ id, view, rep }: { id: string; view?: string; rep?: string }) {
  const { token, me } = useSession();
  const a = useQuery(api.analyses.get, token ? { sessionToken: token, id } : "skip");
  const writes = useQuery(api.writes.list, token ? { sessionToken: token } : "skip");
  const ex = useExercise(a?.lift ?? "");
  const [clip, setClip] = useState<Clip | null>();
  useEffect(() => { loadClip(id).then(setClip); }, [id]);
  const judge = useMemo<Judge | null>(() => (ex ? { profile: ex.profile, reference: ex.reference } : null), [ex?.profile, ex?.reference]); // eslint-disable-line react-hooks/exhaustive-deps
  const again = useRecomputed(clip, judge);

  const wait = (text: string) => <><Header title="Check" back="" /><main className="screen"><p className="muted">{text}</p></main></>;
  if (a === undefined) return wait("Loading…");
  if (a === null) return wait("This check doesn't exist or belongs to another account.");
  if (!ex || !judge) return wait("Loading…");
  const sum = summarize(a.reps, judge, again?.camera.problems);
  const units = me?.units ?? "kg";

  if (view === "more") return <MoreInfo a={a} ex={ex} units={units} ai={!!me?.ai} />;
  if (view === "rep") return <RepDetail a={a} ex={ex} clip={clip} index={Number(rep)} />;
  return (
    <ResultView a={a} ex={ex} judge={judge} sum={sum} clip={clip} again={again}
      pinned={(fault) => !!writes?.some((w) => w.kind === "pinned_note" && w.lift === a.lift && !w.undone && w.content === noteText(a, units, ex, fault, !!(me?.ai && a.ai && fault === sum.faults[0])))}
      sheet={(fault) => <PinCard a={a} ex={ex} units={units} fault={fault} main={fault === sum.faults[0]} />} />
  );
}

/** Rep frame ranges and the camera check, recomputed on the phone from the stored landmarks. */
function useRecomputed(clip: Clip | null | undefined, judge: Judge | null): Recomputed | null {
  return useMemo(() => {
    if (!clip || !judge) return null;
    try { return analyze(clip.run, judge); } catch { return null; }
  }, [clip, judge]);
}

const validated = (ex: ExerciseInfo) => ex.source === "expert" && isLift(ex.key) && VALIDATED[ex.key];
const betaText = (ex: ExerciseInfo) =>
  ex.source === "expert" ? "Forma's rules for this lift haven't been checked against real clips yet, so treat this result as a guide."
  : ex.source === "yours" || ex.source === "forma" ? `${judgeLine(ex)} Comparing with a reference hasn't been checked against real clips yet.`
  : judgeLine(ex);

const noVideoText = () =>
  installed() ? "No frame: the video for this check isn't on this phone." : "No frame: Forma keeps videos only when you open it from your Home Screen.";

// ---------- The set in five seconds ----------

export type ViewProps = {
  a: Analysis;
  ex: ExerciseInfo;
  judge: Judge;
  sum: Summary;
  /** undefined while loading; null when the video isn't on this phone. */
  clip: Clip | null | undefined;
  again: Recomputed | null;
  pinned: (fault: Fault) => boolean;
  sheet: (fault: Fault) => ReactNode;
  /** The dev gallery's stand-in for a video: landmarks only, drawn on black. */
  landmarks?: PoseRun;
  moreHref?: string;
};

export function ResultView({ a, ex, judge, sum, clip, again, pinned, sheet, landmarks, moreHref = `#/result/${a._id}/more` }: ViewProps) {
  const [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const fault = sum.faults[index] ?? sum.faults[0];
  const slides: Slide[] = sum.faults.length
    ? sum.faults.map((f) => ({ rep: f.rep, finding: f.finding, values: a.reps[f.rep].values }))
    : [{ rep: sum.rep ?? 0 }];
  const unchecked = ex.profile?.hold ? 0 : sum.total - sum.checked;
  const logged = ex.profile?.hold ? null : a.linked?.reps ?? null;
  // A timed hold: Hevy logs a duration, not reps.
  const loggedS = ex.profile?.hold ? a.linked?.durationS ?? null : null, heldS = Math.round(a.reps[0]?.values.held ?? 0);
  const durationOff = loggedS !== null && a.reps[0] && Math.abs(loggedS - heldS) > 5;
  // Frames only when the recomputed reps line up with the stored ones (rules can change after a check is saved).
  const framesOk = again && again.reps.length === a.reps.length;
  const run = clip?.run ?? landmarks;
  const [beta, setBeta] = useState(false);

  return (
    <>
    <Header title={ex.title} back={`lift/${a.lift}`}
      end={!validated(ex) && <button className="link-btn" aria-expanded={beta} onClick={() => setBeta(!beta)}><span className="pill">Beta</span></button>} />
    <main className="screen result">
      {beta && <p className="muted small">{betaText(ex)}</p>}

      {framesOk && run
        ? <FaultFrames video={clip?.video ?? null} run={run} track={again.track} reps={again.reps} judge={judge} slides={slides} index={index} onIndex={setIndex} />
        : clip === undefined && !landmarks ? <div className="frame-placeholder" aria-hidden />
        : <p className="muted small">{again && !framesOk ? "No frame: this check was saved by an earlier version of Forma's rules." : noVideoText()}</p>}

      <p className="headline">{fault?.sentence ?? sum.headline}</p>
      {(fault ? fault.fix : sum.fix) && <p>{fault ? fault.fix : sum.fix}</p>}

      {ex.profile?.notChecked && sum.checked > 0 && <p className="muted small">{ex.profile.notChecked}</p>}

      {(unchecked > 0 && sum.checked > 0) || (logged !== null && logged !== sum.total) || durationOff ? (
        <ul className="notes">
          {unchecked > 0 && sum.checked > 0 && <li>{unchecked} of {sum.total} reps couldn't be checked.</li>}
          {logged !== null && logged !== sum.total && <li>Forma counted {sum.total} reps, but your Hevy set has {logged}.</li>}
          {durationOff && <li>Forma saw a {heldS} s hold, but your Hevy set has {loggedS} s.</li>}
        </ul>
      ) : null}

      <div className="actions">
        {fault && (
          <button onClick={() => dialog.current?.showModal()}>{pinned(fault) ? "Cue added to Hevy ✓" : "Add cue to Hevy"}</button>
        )}
        <a className="button secondary" href={moreHref}>More info</a>
      </div>

      {fault && (
        <dialog ref={dialog} className="sheet" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
          <div className="sheet-body">
            {sheet(fault)}
            <button className="secondary" onClick={() => dialog.current?.close()}>Close</button>
          </div>
        </dialog>
      )}
    </main>
    </>
  );
}

// ---------- More info ----------

const repReason = (ex: ExerciseInfo, r: Analysis["reps"][number]) => {
  if (r.status === "pass") return "Looks good";
  if (r.status === "cant_assess") return r.confidence < MIN_CONFIDENCE ? "Not checked: joints hidden" : "Not checked: part of it wasn't measured";
  const f = r.findings[0];
  const text = f.reason === "limit" && !f.metric.startsWith("dev:")
    ? faultText(ex.profile, f)
    : wordsOf({ profile: ex.profile, reference: ex.reference }, f, r.values).phrase;
  return `${capitalize(text)}${r.findings.length > 1 ? ` (+${r.findings.length - 1} more)` : ""}`;
};

export function MoreInfo({ a, ex, units, ai }: { a: Analysis; ex: ExerciseInfo; units: Units; ai: boolean }) {
  const { token } = useSession();
  const remove = useMutation(api.analyses.remove);
  return (
    <>
      <Header title="More info" back={`result/${a._id}`} />
      <main className="screen">
        <p className="muted small">{ex.title} · {formatDate(a._creationTime)} · filmed from the {a.side}</p>
        <table className="sets">
          <thead><tr><th style={{ width: "4.25rem" }}>Rep</th><th>Result</th></tr></thead>
          <tbody>
            {a.reps.map((r, i) => (
              <tr key={i} className={r.status}>
                <td colSpan={2}>
                  <a href={`#/result/${a._id}/rep/${i}`}>
                    <span className="n">{i + 1}</span>
                    <span className="why"><span className="mark" aria-hidden>{r.status === "pass" ? "✓" : r.status === "fail" ? "✕" : "?"}</span>{repReason(ex, r)}</span>
                    <span className="chev"><Icon.chevron /></span>
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {ai && <AiSummary a={a} ex={ex} />}

        <HevyPanel a={a} ex={ex} units={units} />

        <section className="stack">
          <h2 className="h2">What this camera angle can't see</h2>
          <p>{ex.cantSee}</p>
          {ex.profile?.notChecked && <p>{ex.profile.notChecked}</p>}
        </section>
        <section className="stack">
          <h2 className="h2">Tempo</h2>
          <p className="muted">Time spent lifting, per rep (a sign of tiredness, not a fault): {a.reps.map((r) => `${r.concentricS.toFixed(1)} s`).join(", ")}</p>
        </section>

        <button className="danger" onClick={async () => { await remove({ sessionToken: token!, id: a._id }); await removeClip(a._id); go(`lift/${a.lift}`); }}>
          Delete this check
        </button>
      </main>
    </>
  );
}

// ---------- One rep: the replay player and its numbers ----------

export function RepDetail({ a, ex, clip, index }: { a: Analysis; ex: ExerciseInfo; clip: Clip | null | undefined; index: number }) {
  const rep = a.reps[index];
  if (!rep) return <><Header title="Rep" back={`result/${a._id}/more`} /><main className="screen"><p>This rep doesn't exist.</p></main></>;
  const generic = { reference: ex.reference, values: rep.values };
  const limitOf = (id: string) => {
    const m = metricDef(ex.profile, id);
    if (!m) return id.startsWith("dev:") ? `within ±${Math.round(ex.reference?.angles.find((x) => `dev:${x.id}` === id)?.tolerance ?? 0)}° of your reference` : "";
    const parts = [m.rule.min !== undefined && `at least ${formatMetric(ex.profile, id, m.rule.min)}`, m.rule.max !== undefined && `at most ${formatMetric(ex.profile, id, m.rule.max)}`, m.rule.drift !== undefined && `within ${formatMetric(ex.profile, id, Math.abs(m.rule.drift)).replace(/^\+/, "")} of the first checked rep`];
    return parts.filter(Boolean).join(", ");
  };
  const label = (id: string) => metricDef(ex.profile, id)?.label ?? (id.startsWith("dev:") ? `${ex.reference?.angles.find((x) => `dev:${x.id}` === id)?.label ?? id.slice(4)} vs your reference` : id);
  return (
    <>
      <Header title={`Rep ${index + 1} of ${a.reps.length}`} back={`result/${a._id}/more`} />
      <main className="screen">
        {clip ? <Replay lift={a.lift} profile={ex.profile} reference={ex.reference} clip={clip} stored={a.reps} sel={index} />
          : clip === null && <p className="muted">{noVideoText()}</p>}
        <p>
          <b>{rep.status === "pass" ? "Looks good." : rep.status === "fail" ? `${rep.findings.length} ${rep.findings.length === 1 ? "fault" : "faults"}.` : "Not checked."}</b>{" "}
          Tracking confidence {Math.round(rep.confidence * 100)}%{rep.confidence < MIN_CONFIDENCE ? `; Forma needs ${Math.round(MIN_CONFIDENCE * 100)}% to judge a rep` : ""}.
        </p>
        {rep.findings.length > 0 && (
          <ul className="stack" style={{ paddingLeft: "1.2rem", margin: 0 }}>
            {rep.findings.map((f) => {
              const cue = cueOf(ex.profile, f.metric);
              const base = f.baselineRep !== null ? a.reps[f.baselineRep] : null;
              return (
                <li key={f.metric}>
                  <b>{capitalize(faultText(ex.profile, f, generic))}</b>
                  <div className="muted">
                    {formatMetric(ex.profile, f.metric, f.value)} · {f.reason === "limit" ? "limit" : "allowed up to"} {formatMetric(ex.profile, f.metric, f.bound)}
                    {base && f.baselineRep !== index && <> · rep {f.baselineRep! + 1}: {formatMetric(ex.profile, f.metric, base.values[f.metric]!)}</>}
                  </div>
                  {cue && <div>{cue.cue}{cue.accessory ? ` Accessory: ${cue.accessory}.` : ""} Next time: {cue.filming}</div>}
                </li>
              );
            })}
          </ul>
        )}
        <table className="table">
          <thead><tr><th>Measured</th><th>This rep</th><th>Allowed</th></tr></thead>
          <tbody>
            {Object.entries(rep.values).filter(([id]) => !id.startsWith("at:") && !metricDef(ex.profile, id)?.rule.experimental).map(([id, v]) => (
              <tr key={id}><td>{label(id)}</td><td>{v === null ? "not measured" : formatMetric(ex.profile, id, v)}</td><td>{limitOf(id)}</td></tr>
            ))}
          </tbody>
        </table>
      </main>
    </>
  );
}

// ---------- Claude's summary ----------

const againstText = (ex: ExerciseInfo) =>
  ex.source === "expert" ? "Hevy's demo form"
  : ex.source === "pattern" ? `Forma's standard ${ex.patternName} rules`
  : ex.source === "ai" ? `${ex.patternName} rules Claude drafted`
  : ex.source === "forma" ? "Forma's reference" : "your reference";

/** What Claude gets for a summary: the results as shown on this screen. The server adds the linked set. */
function factsOf(a: Analysis, ex: ExerciseInfo) {
  const generic = (r: Analysis["reps"][number]) => ({ reference: ex.reference, values: r.values });
  const label = (id: string) => metricDef(ex.profile, id)?.label ?? (id.startsWith("dev:") ? `${id.slice(4)} vs reference` : id);
  const reps = a.reps.map((r, i) => {
    const values = Object.entries(r.values).filter(([id, v]) => v !== null && !id.startsWith("at:") && !metricDef(ex.profile, id)?.rule.experimental).map(([id, v]) => `${label(id)} ${formatMetric(ex.profile, id, v!)}`).join("; ");
    const faults = r.findings.map((f) => `${faultText(ex.profile, f, generic(r))} (${formatMetric(ex.profile, f.metric, f.value)}, ${f.reason === "limit" ? "limit" : "allowed up to"} ${formatMetric(ex.profile, f.metric, f.bound)})`).join("; ");
    return `Rep ${i + 1}: ${r.status === "cant_assess" ? "can't assess" : r.status}, tracking confidence ${Math.round(r.confidence * 100)}%, concentric ${r.concentricS.toFixed(2)} s. ${values}${faults ? `. Faults: ${faults}` : ""}`;
  });
  const sum = summarize(a.reps, { profile: ex.profile, reference: ex.reference });
  return [
    `Exercise: ${ex.title}. Judged against ${againstText(ex)}. Filmed from the ${a.side}.`,
    `Forma counted ${a.reps.length} reps. ${a.breakdownRep !== null ? `First breakdown: rep ${a.breakdownRep + 1}.` : "No breakdown."}`,
    `Forma's plain summary: ${sum.headline}${sum.fix ? ` Fix: ${sum.fix}` : ""}`,
    ...reps,
    `What this camera view can't see: ${ex.cantSee}`,
    ...(ex.profile?.notChecked ? [`Limits of these checks (don't judge what they leave out): ${ex.profile.notChecked}`] : []),
  ].join("\n").slice(0, 6000);
}

function AiSummary({ a, ex }: { a: Analysis; ex: ExerciseInfo }) {
  const { token } = useSession();
  const summarizeAi = useAction(api.ai.summarize);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <section className="stack">
      <h2 className="h2">Coach's summary</h2>
      {a.ai ? (
        <>
          <p>{a.ai.summary}</p>
          <p className="muted small">Written by Claude (Anthropic's AI) from these results. It can be wrong; the measurements are what count.</p>
        </>
      ) : (
        <>
          <p className="muted small">Claude can sum up this set and write your pinned note. Forma sends the results, never the video.</p>
          <button className="secondary block" disabled={busy} onClick={async () => {
            setBusy(true);
            setError(undefined);
            try { await summarizeAi({ sessionToken: token!, analysisId: a._id, facts: factsOf(a, ex) }); }
            catch (e) { setError(message(e)); }
            finally { setBusy(false); }
          }}>{busy ? "Writing…" : "Summarize with Claude"}</button>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

// ---------- Hevy panel ----------

function HevyPanel({ a, ex, units }: { a: Analysis; ex: ExerciseInfo; units: Units }) {
  const { token } = useSession();
  const unlink = useMutation(api.analyses.unlink);
  const [picking, setPicking] = useState(false);
  const l = a.linked;
  const main = summarize(a.reps, { profile: ex.profile, reference: ex.reference }).faults[0];

  return (
    <section className="stack">
      <h2 className="h2">Hevy</h2>
      {l && !picking ? (
        <>
          <p>
            Linked to <b>{l.workoutTitle}</b>, {formatDate(l.workoutStart)}:{" "}
            {l.durationS != null ? `${l.durationS} s` : <>{l.weightKg !== null ? formatWeight(l.weightKg, units) : "no weight"} × {l.reps ?? "?"}</>}{l.rpe !== null ? ` at RPE ${l.rpe}` : ""}
            {l.setType !== "normal" ? ` (${l.setType})` : ""}
          </p>
          {l.reps !== null && !ex.profile?.hold && (l.reps === a.reps.length
            ? <p>✓ Forma counted {a.reps.length} reps, the same as Hevy.</p>
            : <p className="warn">⚠ Forma counted {a.reps.length} reps but Hevy has {l.reps}, so tracking may have gone wrong.</p>)}
          <div className="actions">
            <button className="secondary" onClick={() => setPicking(true)}>Change set</button>
            <button className="secondary" onClick={() => unlink({ sessionToken: token!, id: a._id })}>Not logged yet</button>
          </div>
        </>
      ) : picking || !l ? (
        <SetPicker a={a} units={units} onDone={() => setPicking(false)} />
      ) : null}

      {main && cueOf(ex.profile, main.finding.metric)?.accessory && <RoutineCard a={a} ex={ex} fault={main} />}
    </section>
  );
}

type Workouts = FunctionReturnType<typeof api.hevy.workouts>;

function SetPicker({ a, units, onDone }: { a: Analysis; units: Units; onDone: () => void }) {
  const { token } = useSession();
  const loadWorkouts = useAction(api.hevy.workouts);
  const link = useAction(api.hevy.link);
  const [list, setList] = useState<Workouts["workouts"]>();
  const [next, setNext] = useState<number | null>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function more() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await loadWorkouts({ sessionToken: token!, lift: a.lift, page: next ?? 1 });
      setList((l) => [...(l ?? []), ...r.workouts]);
      setNext(r.nextPage);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function pick(workoutId: string, exerciseIndex: number, setIndex: number) {
    setBusy(true);
    try {
      await link({ sessionToken: token!, analysisId: a._id, workoutId, exerciseIndex, setIndex });
      onDone();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  if (!list)
    return (
      <>
        <p className="muted">Link the set you logged, to check the rep count and see your trend.</p>
        <button className="block" disabled={busy} onClick={more}>{busy ? "Loading workouts…" : "Link to a logged set"}</button>
        {error && <p className="error">{error}</p>}
      </>
    );
  return (
    <div className="stack">
      <p>Pick the set this video shows:</p>
      {list.length === 0 && !busy && <p className="muted">No sets of this exercise found yet.</p>}
      {list.map((w) => (
        <div key={w.id} className="stack">
          <span><b>{w.title}</b> <span className="muted">{formatDate(w.start)}</span></span>
          <div className="inline">
            {w.exercises.flatMap((e) =>
              e.sets.map((s) => (
                <button key={`${e.index}-${s.index}`} className="secondary" disabled={busy} onClick={() => pick(w.id, e.index, s.index)}>
                  {s.type === "warmup" ? "W" : `Set ${s.index + 1}`}: {s.durationS != null ? `${s.durationS} s` : <>{s.weightKg !== null ? formatWeight(s.weightKg, units) : "?"} × {s.reps ?? "?"}</>}
                  {s.rpe !== null ? ` @ ${s.rpe}` : ""}
                </button>
              )),
            )}
          </div>
        </div>
      ))}
      <div className="actions">
        {next !== null && <button className="secondary" disabled={busy} onClick={more}>{busy ? "Loading…" : "Older workouts"}</button>}
        <button className="secondary" onClick={onDone}>Not logged yet</button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

// ---------- Approval cards: show exactly what gets written, then write only on "Add to Hevy" ----------

/** The pinned note: the fault's sentence and its fix, as on the result screen. Claude's note when AI wrote one for the main fault. */
export function noteText(a: Analysis, units: Units, ex: ExerciseInfo, fault: Fault, useAi = false) {
  const l = a.linked;
  const set = l && l.weightKg !== null && l.reps !== null ? ` at ${formatWeight(l.weightKg, units)} × ${l.reps}` : "";
  const when = formatDate(l ? l.workoutStart : a._creationTime);
  if (useAi && a.ai) return `Forma check ${when}${set}: ${a.ai.note}`.slice(0, NOTE_MAX);
  const fix = fault.fix ?? (ex.source === "yours" ? "Compared with your reference." : "Compared with Forma's reference.");
  return `Forma check ${when}${set}: ${fault.sentence} ${fix}`.slice(0, NOTE_MAX);
}

function PinCard({ a, ex, units, fault, main }: { a: Analysis; ex: ExerciseInfo; units: Units; fault: Fault; main: boolean }) {
  const { token, me } = useSession();
  const writes = useQuery(api.writes.list, token ? { sessionToken: token } : "skip");
  const pin = useAction(api.hevy.pinNote);
  const undo = useAction(api.hevy.undo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const byClaude = !!(main && me?.ai && a.ai);
  const text = noteText(a, units, ex, fault, byClaude);
  // State comes from Forma's write log, so it survives closing the app.
  const active = writes?.find((w) => w.kind === "pinned_note" && w.lift === a.lift && !w.undone);
  const pinned = active?.content === text;

  const act = (fn: () => Promise<unknown>) => async () => {
    setBusy(true);
    setError(undefined);
    try { await fn(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };

  return (
    <div className="approval">
      <h3>Pin this cue in Hevy</h3>
      <blockquote>{text}</blockquote>
      <p className="muted small">
        {byClaude ? "Cue written by Claude. " : ""}Where: pinned to {ex.title} in Hevy, shown every time you log it.
        {active && !pinned ? " Replaces the text of Forma's current note there." : ""} You can undo this from Forma.
      </p>
      {writes === undefined ? null : pinned ? (
        <div className="stack">
          <span>✓ Pinned in Hevy.</span>
          <button className="secondary" disabled={busy} onClick={act(() => undo({ sessionToken: token!, writeId: active!._id }))}>
            {busy ? "Undoing…" : active!.createdNote ? "Undo (remove the note)" : "Undo (put back the previous text)"}
          </button>
        </div>
      ) : (
        <button className="block" disabled={busy} onClick={act(() => pin({ sessionToken: token!, lift: a.lift, content: text }))}>
          {busy ? "Adding…" : "Add to Hevy"}
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function RoutineCard({ a, ex, fault }: { a: Analysis; ex: ExerciseInfo; fault: Fault }) {
  const { token } = useSession();
  const create = useAction(api.hevy.createRoutine);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const cue = cueOf(ex.profile, fault.finding.metric)!;
  const title = `Forma · ${ex.title.replace(/ \(.*\)$/, "")}: ${cue.fault}`.slice(0, 100);

  return (
    <div className="approval">
      <h3>Add a corrective routine</h3>
      <blockquote>
        <b>{title}</b>
        <div>{cue.accessory}: {ROUTINE.sets} sets × {ROUTINE.repStart}–{ROUTINE.repEnd} reps, weight left blank, {ROUTINE.restSeconds / 60} min rest</div>
        <div>Note: {cue.cue}</div>
      </blockquote>
      <p className="muted small">
        Where: a new routine in My Routines in Hevy. It can't be undone from Forma, because Hevy's API has no delete for
        routines: delete it in Hevy if you don't want it. Free Hevy accounts can hold 4 routines.
      </p>
      {done ? <p>✓ Added to Hevy as a routine.</p> : (
        <button className="block" disabled={busy} onClick={async () => {
          setBusy(true);
          setError(undefined);
          try { await create({ sessionToken: token!, lift: a.lift, title, notes: cue.cue, accessory: cue.accessory! }); setDone(true); }
          catch (e) { setError(message(e)); }
          finally { setBusy(false); }
        }}>{busy ? "Adding…" : "Add to Hevy"}</button>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
