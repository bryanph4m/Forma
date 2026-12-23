import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { formatWeight, NOTE_MAX, ROUTINE } from "../../convex/shared";
import { MIN_CONFIDENCE } from "../analysis/breakdown";
import { cueOf, faultText, formatMetric, metricDef } from "../analysis/cues";
import { loadClip, removeClip, type Clip } from "../clips";
import { useExercise, type ExerciseInfo } from "../exercise";
import { formatDate, go, installed, message, useSession } from "../session";
import { Replay } from "./Replay";

type Analysis = Doc<"analyses">;
type Units = "kg" | "lb";

export function Result({ id }: { id: string }) {
  const { token, me } = useSession();
  const a = useQuery(api.analyses.get, token ? { sessionToken: token, id } : "skip");
  const remove = useMutation(api.analyses.remove);
  const ex = useExercise(a?.lift ?? "");
  const [picked, setPicked] = useState<number>();
  const [clip, setClip] = useState<Clip | null>();
  useEffect(() => { loadClip(id).then(setClip); }, [id]);

  if (a === undefined) return <p className="card muted">Loading…</p>;
  if (a === null) return <p className="card">This check doesn't exist or belongs to another account.</p>;
  if (!ex) return <p className="card muted">Loading…</p>;
  const against = againstText(ex);

  const units = me?.units ?? "kg";
  const sel = picked ?? a.breakdownRep ?? 0;
  const rep = a.reps[sel];

  return (
    <>
      <section className="card">
        <h2>{ex.title}</h2>
        <p className="muted">{formatDate(a._creationTime)} · {a.clip} · filmed from the {a.side}</p>
        <p>
          {a.breakdownRep !== null
            ? <>Form broke down at <b>rep {a.breakdownRep + 1}</b> of {a.reps.length}, compared with {against}.</>
            : a.reps.some((r) => r.status === "pass")
              ? <>No breakdown in {a.reps.length} reps, compared with {against}.</>
              : <>Forma couldn't assess any of the {a.reps.length} reps. Check the camera setup.</>}
        </p>

        {clip ? <Replay lift={a.lift} profile={ex.profile} reference={ex.reference} clip={clip} stored={a.reps} sel={sel} /> : clip === null && (
          <p className="muted">
            {installed()
              ? "The video for this check isn't on this phone."
              : "Videos are kept only when Forma runs from your Home Screen, because Safari deletes a website's files after 7 days."}
          </p>
        )}

        <div className="rep-strip" role="tablist">
          {a.reps.map((r, i) => (
            <button key={i} role="tab" aria-selected={i === sel} className={`chip ${r.status} ${i === sel ? "on" : ""}`} onClick={() => setPicked(i)}>
              {i + 1} {r.status === "pass" ? "✓" : r.status === "fail" ? "✕" : "?"}
            </button>
          ))}
        </div>

        <RepFindings ex={ex} rep={rep} index={sel} reps={a.reps} />
        <p className="muted">{ex.cantSee}</p>
        <p className="muted">
          Concentric time per rep (a fatigue signal, not a fault): {a.reps.map((r) => r.concentricS.toFixed(2)).join(", ")} s
        </p>
      </section>

      {me?.ai && <AiSummary a={a} ex={ex} />}

      <HevyPanel a={a} ex={ex} units={units} />

      <p className="row">
        <button className="secondary" onClick={async () => { await remove({ sessionToken: token!, id: a._id }); await removeClip(a._id); go(`lift/${a.lift}`); }}>
          Delete this check
        </button>
      </p>
    </>
  );
}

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
    const values = Object.entries(r.values).filter(([id, v]) => v !== null && !id.startsWith("at:")).map(([id, v]) => `${label(id)} ${formatMetric(ex.profile, id, v!)}`).join("; ");
    const faults = r.findings.map((f) => `${faultText(ex.profile, f, generic(r))} (${formatMetric(ex.profile, f.metric, f.value)}, ${f.reason === "limit" ? "limit" : "allowed up to"} ${formatMetric(ex.profile, f.metric, f.bound)})`).join("; ");
    return `Rep ${i + 1}: ${r.status === "cant_assess" ? "can't assess" : r.status}, tracking confidence ${Math.round(r.confidence * 100)}%, concentric ${r.concentricS.toFixed(2)} s. ${values}${faults ? `. Faults: ${faults}` : ""}`;
  });
  const cue = a.breakdownRep !== null ? cueOf(ex.profile, a.reps[a.breakdownRep].findings[0].metric) : undefined;
  return [
    `Exercise: ${ex.title}. Judged against ${againstText(ex)}. Filmed from the ${a.side}.`,
    `Forma counted ${a.reps.length} reps. ${a.breakdownRep !== null ? `First breakdown: rep ${a.breakdownRep + 1}.` : "No breakdown."}`,
    ...reps,
    cue ? `Forma's rule-based cue for that fault: ${cue.cue}` : "",
    `What this camera view can't see: ${ex.cantSee}`,
  ].join("\n").slice(0, 6000);
}

function AiSummary({ a, ex }: { a: Analysis; ex: ExerciseInfo }) {
  const { token } = useSession();
  const summarize = useAction(api.ai.summarize);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <section className="card">
      <h2>Coach's summary</h2>
      {a.ai ? (
        <>
          <p>{a.ai.summary}</p>
          <p className="muted">Written by Claude (Anthropic's AI) from the results above. It can be wrong; the measurements are what count.</p>
        </>
      ) : (
        <>
          <p className="muted">Claude can turn these results into a short summary and a cue for your pinned note. Forma sends the results and the linked set, never the video.</p>
          <button disabled={busy} onClick={async () => {
            setBusy(true);
            setError(undefined);
            try { await summarize({ sessionToken: token!, analysisId: a._id, facts: factsOf(a, ex) }); }
            catch (e) { setError(message(e)); }
            finally { setBusy(false); }
          }}>{busy ? "Writing…" : "Summarize with Claude"}</button>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function RepFindings({ ex, rep, index, reps }: { ex: ExerciseInfo; rep: Analysis["reps"][number]; index: number; reps: Analysis["reps"] }) {
  const lift = ex.key;
  const generic = { reference: ex.reference, values: rep.values };
  const conf = `${Math.round(rep.confidence * 100)}%`;
  if (rep.status === "cant_assess")
    return (
      <p>
        <b>Rep {index + 1}: can't assess.</b>{" "}
        {rep.confidence < MIN_CONFIDENCE
          ? `The joints Forma needs were tracked in ${conf} of its frames; it needs ${Math.round(MIN_CONFIDENCE * 100)}%.`
          : "One of the measurements couldn't be taken on this rep."}
      </p>
    );
  if (rep.status === "pass") return <p><b>Rep {index + 1}:</b> within {ex.source === "expert" ? "Hevy's demo range" : ex.source === "pattern" ? "Forma's standard ranges" : ex.source === "ai" ? "the drafted rules' ranges" : "the reference's range"} on every measured point. Tracking confidence {conf}.</p>;
  return (
    <ul className="findings">
      {rep.findings.map((f) => {
        const cue = cueOf(ex.profile, f.metric);
        const baseRep = f.baselineRep !== null ? reps[f.baselineRep] : null;
        return (
          <li key={f.metric}>
            <b>{capitalize(faultText(ex.profile, f, generic))}</b>
            <div>
              Rep {index + 1}: {formatMetric(ex.profile, f.metric, f.value)} ·{" "}
              {f.metric.startsWith("dev:") ? `allowed ±${Math.round(Math.abs(f.bound))}°` : <>{f.reason === "limit" ? "limit" : "allowed up to"} {formatMetric(ex.profile, f.metric, f.bound)}</>}
              {baseRep && f.baselineRep !== index && <> · rep {f.baselineRep! + 1}: {formatMetric(ex.profile, f.metric, baseRep.values[f.metric]!)}</>}
              {" "}· confidence {conf}
            </div>
            {cue && <div>Cue: {cue.cue} Accessory: {cue.accessory}. Next time: {cue.filming}</div>}
          </li>
        );
      })}
    </ul>
  );
}

// ---------- Hevy panel ----------

function HevyPanel({ a, ex, units }: { a: Analysis; ex: ExerciseInfo; units: Units }) {
  const { token } = useSession();
  const unlink = useMutation(api.analyses.unlink);
  const [picking, setPicking] = useState(false);
  const l = a.linked;
  const finding = a.breakdownRep !== null ? a.reps[a.breakdownRep].findings[0] : null;

  return (
    <section className="card">
      <h2>Hevy</h2>
      {l && !picking ? (
        <>
          <p>
            Linked to <b>{l.workoutTitle}</b>, {formatDate(l.workoutStart)}:{" "}
            {l.weightKg !== null ? formatWeight(l.weightKg, units) : "no weight"} × {l.reps ?? "?"}{l.rpe !== null ? ` at RPE ${l.rpe}` : ""}
            {l.setType !== "normal" ? ` (${l.setType})` : ""}
          </p>
          {l.reps !== null && (l.reps === a.reps.length
            ? <p>✓ Forma counted {a.reps.length} reps, the same as Hevy.</p>
            : <p className="warn">⚠ Tracking problem: Forma counted {a.reps.length} reps but Hevy has {l.reps}. Treat these results with caution.</p>)}
          <div className="row">
            <button className="secondary" onClick={() => setPicking(true)}>Change set</button>
            <button className="secondary" onClick={() => unlink({ sessionToken: token!, id: a._id })}>Not logged yet</button>
          </div>
        </>
      ) : picking || !l ? (
        <SetPicker a={a} units={units} onDone={() => setPicking(false)} />
      ) : null}

      {finding && <PinCard a={a} ex={ex} units={units} />}
      {finding && cueOf(ex.profile, finding.metric)?.accessory && <RoutineCard a={a} ex={ex} />}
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
        <p>Not linked to a logged set yet. Linking adds the weight, reps and RPE, checks the rep count and feeds the trend.</p>
        <button disabled={busy} onClick={more}>{busy ? "Loading workouts…" : "Link to a logged set"}</button>
        {error && <p className="error">{error}</p>}
      </>
    );
  return (
    <div className="picker">
      <p>Pick the set this video shows:</p>
      {list.length === 0 && !busy && <p className="muted">No sets of this exercise found yet.</p>}
      {list.map((w) => (
        <div key={w.id} className="workout">
          <b>{w.title}</b> <span className="muted">{formatDate(w.start)}</span>
          <div className="row">
            {w.exercises.flatMap((e) =>
              e.sets.map((s) => (
                <button key={`${e.index}-${s.index}`} className="secondary" disabled={busy} onClick={() => pick(w.id, e.index, s.index)}>
                  {s.type === "warmup" ? "W" : `Set ${s.index + 1}`}: {s.weightKg !== null ? formatWeight(s.weightKg, units) : "?"} × {s.reps ?? "?"}
                  {s.rpe !== null ? ` @ ${s.rpe}` : ""}
                </button>
              )),
            )}
          </div>
        </div>
      ))}
      <div className="row">
        {next !== null && <button className="secondary" disabled={busy} onClick={more}>{busy ? "Loading…" : "Older workouts"}</button>}
        <button className="secondary" onClick={onDone}>Not logged yet</button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

// ---------- Approval cards: show exactly what gets written, then write only on "Add to Hevy" ----------

export function noteText(a: Analysis, units: Units, ex: ExerciseInfo, useAi = false) {
  const f = a.reps[a.breakdownRep!].findings[0];
  const cue = cueOf(ex.profile, f.metric);
  const l = a.linked;
  const set = l && l.weightKg !== null && l.reps !== null ? ` at ${formatWeight(l.weightKg, units)} × ${l.reps}` : "";
  const when = formatDate(l ? l.workoutStart : a._creationTime);
  if (useAi && a.ai) return `Forma check ${when}${set}: ${a.ai.note}`.slice(0, NOTE_MAX);
  return `Forma check ${when}: ${capitalize(faultText(ex.profile, f, { reference: ex.reference, values: a.reps[a.breakdownRep!].values }))} from rep ${a.breakdownRep! + 1} of ${a.reps.length}${set}. ${cue ? `Cue: ${cue.cue}` : ex.source === "yours" ? "Compared with your reference." : "Compared with Forma's reference."}`.slice(0, NOTE_MAX);
}

function PinCard({ a, ex, units }: { a: Analysis; ex: ExerciseInfo; units: Units }) {
  const { token, me } = useSession();
  const writes = useQuery(api.writes.list, token ? { sessionToken: token } : "skip");
  const pin = useAction(api.hevy.pinNote);
  const undo = useAction(api.hevy.undo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const byClaude = !!(me?.ai && a.ai);
  const text = noteText(a, units, ex, byClaude);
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
      <p className="muted">
        {byClaude ? "Cue written by Claude. " : ""}Where: pinned to {ex.title} in Hevy, shown every time you log it.
        {active && !pinned ? " Replaces the text of Forma's current note there." : ""} You can undo this from Forma.
      </p>
      {writes === undefined ? null : pinned ? (
        <div className="row">
          <span>✓ Pinned in Hevy.</span>
          <button className="secondary" disabled={busy} onClick={act(() => undo({ sessionToken: token!, writeId: active!._id }))}>
            {busy ? "Undoing…" : active!.createdNote ? "Undo (remove the note)" : "Undo (put back the previous text)"}
          </button>
        </div>
      ) : (
        <button disabled={busy} onClick={act(() => pin({ sessionToken: token!, lift: a.lift, content: text }))}>
          {busy ? "Adding…" : "Add to Hevy"}
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function RoutineCard({ a, ex }: { a: Analysis; ex: ExerciseInfo }) {
  const { token } = useSession();
  const create = useAction(api.hevy.createRoutine);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const f = a.reps[a.breakdownRep!].findings[0];
  const cue = cueOf(ex.profile, f.metric)!;
  const title = `Forma · ${ex.title.replace(/ \(.*\)$/, "")}: ${cue.fault}`.slice(0, 100);

  return (
    <div className="approval">
      <h3>Add a corrective routine</h3>
      <blockquote>
        <b>{title}</b>
        <div>{cue.accessory}: {ROUTINE.sets} sets × {ROUTINE.repStart}–{ROUTINE.repEnd} reps, weight left blank, {ROUTINE.restSeconds / 60} min rest</div>
        <div>Note: {cue.cue}</div>
      </blockquote>
      <p className="muted">
        Where: a new routine in My Routines in Hevy. It can't be undone from Forma, because Hevy's API has no delete for
        routines: delete it in Hevy if you don't want it. Free Hevy accounts can hold 4 routines.
      </p>
      {done ? <p>✓ Added to Hevy as a routine.</p> : (
        <button disabled={busy} onClick={async () => {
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
