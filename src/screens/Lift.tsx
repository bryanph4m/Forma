import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import { formatWeight, isLift } from "../../convex/shared";
import { summarize } from "../analysis/summary";
import { judgeLine, useExercise, type ExerciseInfo } from "../exercise";
import { formatDate, go, message, useSession } from "../session";
import { CameraDiagram, Header, Item, More, StateBadge, Thumb } from "../ui";
import { useRemoveExercise } from "./Exercises";

type Tab = "summary" | "history" | "how";

/** Any exercise: thumbnail, name, Check form, then Summary / History / How to, as in Hevy. */
export function LiftPage({ lift }: { lift: string }) {
  const { token } = useSession();
  const ex = useExercise(lift);
  const checks = useQuery(api.analyses.list, token ? { sessionToken: token, lift } : "skip");
  const [tab, setTab] = useState<Tab>("summary");

  if (ex === undefined) return <><Header title="" back="" /><main className="screen"><p className="muted">Loading…</p></main></>;
  if (ex === null) return <><Header title="Exercise" back="" /><main className="screen"><p>This exercise isn't in your list. <a href="#/add">Add an exercise</a></p></main></>;
  const ready = !!ex.profile || !!ex.reference;
  const judge = { profile: ex.profile, reference: ex.reference };

  return (
    <>
      <Header title={ex.title} back="" />
      <main className="screen">
        <div className="ex-head">
          <Thumb url={ex.thumbnailUrl} title={ex.title} large />
          <div className="stack" style={{ gap: 4 }}>
            <h1>{ex.title}</h1>
            <span><StateBadge state={ex.state} /></span>
          </div>
        </div>
        {ex.state.kind === "cant"
          ? <p><b>Can't be checked.</b> {ex.state.reason}</p>
          : ready
          ? <button className="block" onClick={() => go(`check/${lift}`)}>Check form</button>
          : <div className="stack">
              <button className="block" onClick={() => go(`reference/${lift}`)}>Record a reference</button>
              <p className="muted small">{ex.custom ? "Film 2 to 5 reps of your best form first. Later sets are judged against it." : "Forma has no rules for this one yet. Record your own reference to check it."}</p>
            </div>}

        {ex.state.kind === "cant" ? <RemoveButton ex={ex} checks={checks?.length ?? 0} /> : <>
        <div className="tabs" role="tablist">
          {(["summary", "history", "how"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === "summary" ? "Summary" : t === "history" ? "History" : "How to"}</button>
          ))}
        </div>

        {tab === "summary" && (
          <div className="stack" style={{ gap: 16 }}>
            {checks === undefined ? <p className="muted">Loading…</p> : checks[0] ? (
              <a href={`#/result/${checks[0]._id}`} style={{ color: "inherit", textDecoration: "none" }} className="stack card">
                <span className="muted small">Latest check · {formatDate(checks[0]._creationTime)}</span>
                <span className="headline">{summarize(checks[0].reps, judge).headline}</span>
              </a>
            ) : <p className="muted">No checks yet. Film a set and tap Check form.</p>}
            <Trend lift={lift} />
          </div>
        )}

        {tab === "history" && (checks === undefined ? <p className="muted">Loading…</p> : checks.length === 0 ? <p className="empty">No checks yet.</p> : (
          <ul className="list">
            {checks.map((c) => (
              <li key={c._id}>
                <Item href={`#/result/${c._id}`} title={formatDate(c._creationTime)}
                  sub={`${summarize(c.reps, judge).brief}${c.linked ? "" : " · not linked"}`} />
              </li>
            ))}
          </ul>
        ))}

        {tab === "how" && <HowTo ex={ex} ready={ready} checks={checks?.length ?? 0} />}
        </>}
      </main>
    </>
  );
}

function HowTo({ ex, ready, checks }: { ex: ExerciseInfo; ready: boolean; checks: number }) {
  const { token } = useSession();
  const clearOwn = useMutation(api.exercises.clearReference);
  const view = ex.profile?.view ?? ex.reference?.view ?? null;
  const metrics = ex.profile?.metrics.filter((m) => !m.rule.experimental) ?? [];

  return (
    <div className="stack" style={{ gap: 20 }}>
      <section className="stack">
        <h2 className="h2">Camera</h2>
        {view && <CameraDiagram view={view} />}
        <p>{ex.setup}</p>
      </section>

      <section className="stack">
        <h2 className="h2">What Forma checks</h2>
        <p>{judgeLine(ex)}</p>
        {metrics.length > 0 && <ul className="more-text">{metrics.map((m) => <li key={m.id}>{m.label}</li>)}</ul>}
        {ex.source === "ai" && ex.profile && (
          <More label="The drafted limits">
            <ul>{ex.profile.metrics.map((m) => {
              const u = (n: number) => `${n}${m.unit === "°" ? "°" : ` ${m.unit}`}`;
              const parts = [m.rule.min !== undefined && `at least ${u(m.rule.min)}`, m.rule.max !== undefined && `at most ${u(m.rule.max)}`, m.rule.drift && `no more than ${u(Math.abs(m.rule.drift))} off rep 1`];
              return <li key={m.id}>{m.label}: {parts.filter(Boolean).join(", ")}</li>;
            })}</ul>
          </More>
        )}
      </section>

      <section className="stack">
        <h2 className="h2">What it can't see</h2>
        <p>{ex.cantSee}</p>
      </section>

      {ex.source !== "expert" && (
        <section className="stack">
          <h2 className="h2">Your reference</h2>
          <p className="muted">{ex.hasOwn ? "Your sets are judged against your own reference clip." : ex.custom ? "Custom exercises are judged against a clip of your best form." : "Optional: record your own best form to be judged against it instead."}</p>
          <button className="secondary block" onClick={() => go(`reference/${ex.key}`)}>
            {ex.hasOwn ? "Re-record my reference" : ex.custom || !ready ? "Record a reference" : "Use my own reference"}
          </button>
          {ex.hasOwn && !ex.custom && (
            <button className="secondary block" onClick={() => clearOwn({ sessionToken: token!, key: ex.key })}>Go back to Forma's rules</button>
          )}
        </section>
      )}

      {(ex.source === null || (ex.source === "ai" && !ex.aiApproved)) && <DraftRules lift={ex.key} redraft={ex.source === "ai"} custom={ex.custom} />}

      <RemoveButton ex={ex} checks={checks} />
    </div>
  );
}

/** The way to remove an exercise without swiping: back to the list, with 5 s to undo. */
function RemoveButton({ ex, checks }: { ex: ExerciseInfo; checks: number }) {
  const remove = useRemoveExercise();
  return (
    <div className="stack">
      <button className="danger block" onClick={() => { remove(ex.key, ex.title, checks); go(""); }}>Remove this exercise</button>
      <p className="muted small">{isLift(ex.key) ? "Deletes its checks and their videos. Add it again any time from Add exercise." : "Deletes its checks, their videos and your reference."} Notes and routines in Hevy stay.</p>
    </div>
  );
}

/** Claude drafts rules for an exercise Forma has no pattern for (AI coaching only). Admins can approve a built-in's draft for everyone. */
function DraftRules({ lift, redraft, custom }: { lift: string; redraft: boolean; custom: boolean }) {
  const { token, me } = useSession();
  const draft = useAction(api.ai.draftRules);
  const approve = useMutation(api.ai.approveRules);
  const admin = useQuery(api.exercises.amAdmin, token ? { sessionToken: token } : "skip");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  if (!me?.ai) return redraft ? null : <p className="muted">Or turn on AI coaching in Settings, and Claude can draft rules for this exercise.</p>;
  const run = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    try { await fn(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  return (
    <section className="stack">
      <h2 className="h2">Rules from Claude</h2>
      <button className="secondary block" disabled={busy} onClick={run(async () => {
        const r = await draft({ sessionToken: token!, key: lift });
        if (!r.supported) setNote(`Claude couldn't draft rules for this one: ${r.reason}`);
      })}>{busy ? "Drafting…" : redraft ? "Redraft rules with Claude" : "Draft rules with Claude"}</button>
      {redraft && admin && !custom && (
        <button className="secondary block" disabled={busy} onClick={run(async () => { await approve({ sessionToken: token!, key: lift }); setNote("Approved: these are now Forma's rules for everyone."); })}>
          Approve as Forma's rules
        </button>
      )}
      {!redraft && <p className="muted small">Claude (Anthropic's AI) gets only the exercise's name. Its rules are a starting point, not checked against real clips.</p>}
      {note && <p>{note}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

const MIN_POINTS = 5;
type Point = {
  analysisId: string;
  date: string;
  weightKg: number | null;
  loggedReps: number | null;
  rpe: number | null;
  share: number | null;
  breakdownRep: number | null;
  detectedReps: number;
  assessed: number;
};

/** Breakdown rep against load as a share of e1RM: the user against their own past sets only. */
function Trend({ lift }: { lift: string }) {
  const { token, me } = useSession();
  const load = useAction(api.hevy.trend);
  const checks = useQuery(api.analyses.list, token ? { sessionToken: token, lift } : "skip");
  const [points, setPoints] = useState<Point[]>();
  const [error, setError] = useState<string>();
  const [picked, setPicked] = useState<string>();
  const linkedCount = checks?.filter((c) => c.linked).length;

  useEffect(() => {
    if (!token || linkedCount === undefined) return;
    load({ sessionToken: token, lift }).then(setPoints, (e) => setError(message(e)));
  }, [token, lift, load, linkedCount]);

  const usable = (points ?? []).filter((p) => p.share !== null && p.assessed > 0);
  const units = me?.units ?? "kg";
  const need = MIN_POINTS - usable.length;
  return (
    <section className="stack">
      <h2 className="h2">When your form breaks down</h2>
      {error && <p className="error">{error}</p>}
      {points && need > 0 && <p className="muted">Link {need} more {need === 1 ? "check" : "checks"} to a logged Hevy set to see this.</p>}
      {usable.length >= MIN_POINTS && (
        <>
          <p className="muted small">First rep that broke down, against the weight as a share of your estimated 1RM. Your own {usable.length} linked checks only.</p>
          <Scatter points={usable} picked={picked} onPick={setPicked} />
          {me?.ai && <Explain lift={lift} n={usable.length} />}
          <More label="Show the numbers">
            <table className="table">
              <thead><tr><th>Date</th><th>Set</th><th>% e1RM</th><th>Broke down</th></tr></thead>
              <tbody>
                {usable.map((p) => (
                  <tr key={p.analysisId} data-press onClick={() => go(`result/${p.analysisId}`)}>
                    <td>{formatDate(p.date)}</td>
                    <td>{p.weightKg !== null ? formatWeight(p.weightKg, units) : "?"} × {p.loggedReps ?? "?"}{p.rpe !== null ? ` @ ${p.rpe}` : ""}</td>
                    <td>{Math.round(p.share! * 100)}%</td>
                    <td>{p.breakdownRep !== null ? `rep ${p.breakdownRep + 1}` : "no"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </More>
        </>
      )}
    </section>
  );
}

function Explain({ lift, n }: { lift: string; n: number }) {
  const { token } = useSession();
  const explain = useAction(api.ai.explainTrend);
  const [text, setText] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (text) return <div className="stack"><p>{text}</p><p className="muted small">Written by Claude (Anthropic's AI) from your {n} linked checks. It can be wrong; the chart is what counts.</p></div>;
  return (
    <>
      <button className="secondary block" disabled={busy} onClick={async () => {
        setBusy(true);
        setError(undefined);
        try { setText(await explain({ sessionToken: token!, lift })); } catch (e) { setError(message(e)); } finally { setBusy(false); }
      }}>{busy ? "Thinking…" : "Explain this with Claude"}</button>
      {error && <p className="error">{error}</p>}
    </>
  );
}

const W = 340, H = 200, PAD = { l: 44, r: 12, t: 12, b: 30 };

function Scatter({ points, picked, onPick }: { points: Point[]; picked?: string; onPick: (id: string) => void }) {
  const shares = points.map((p) => p.share!);
  const x0 = Math.min(0.5, ...shares), x1 = Math.max(1, ...shares);
  const maxRep = Math.max(5, ...points.map((p) => p.detectedReps));
  const none = maxRep + 1; // top row: no breakdown
  const x = (s: number) => PAD.l + ((s - x0) / (x1 - x0)) * (W - PAD.l - PAD.r);
  const y = (r: number) => H - PAD.b - ((r - 1) / (none - 1)) * (H - PAD.t - PAD.b);
  const xTicks = [x0, (x0 + x1) / 2, x1];
  const sel = points.find((p) => p.analysisId === picked);

  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Breakdown rep against share of estimated 1RM. Same data under Show the numbers.">
        {[1, Math.ceil(maxRep / 2), maxRep, none].map((r) => (
          <g key={r}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(r)} y2={y(r)} className="grid" />
            <text x={PAD.l - 6} y={y(r) + 4} textAnchor="end" className="axis">{r === none ? "none" : `rep ${r}`}</text>
          </g>
        ))}
        {xTicks.map((s) => (
          <text key={s} x={x(s)} y={H - 10} textAnchor="middle" className="axis">{Math.round(s * 100)}%</text>
        ))}
        {points.map((p) => {
          const cx = x(p.share!), cy = y(p.breakdownRep !== null ? p.breakdownRep + 1 : none);
          return (
            <g key={p.analysisId} data-press onClick={() => onPick(p.analysisId)} style={{ cursor: "pointer" }}>
              <circle cx={cx} cy={cy} r={14} fill="transparent" />
              <circle cx={cx} cy={cy} r={p.analysisId === picked ? 7 : 5} className="dot" />
            </g>
          );
        })}
      </svg>
      <figcaption className="muted small">
        {sel
          ? `${formatDate(sel.date)}: ${Math.round(sel.share! * 100)}% of e1RM, ${sel.breakdownRep !== null ? `broke down at rep ${sel.breakdownRep + 1}` : "no breakdown"}${sel.rpe !== null ? `, RPE ${sel.rpe}` : ""}`
          : "Tap a dot for its set."}
      </figcaption>
    </figure>
  );
}
