import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import { formatWeight, isLift } from "../../convex/shared";
import { VALIDATED } from "../analysis/analyze";
import { faultText } from "../analysis/cues";
import { judgeLine, useExercise } from "../exercise";
import { formatDate, go, message, useSession } from "../session";

/** Any exercise: an expert profile (squat, bench, deadlift) or a generic one judged against its reference. */
export function LiftPage({ lift }: { lift: string }) {
  const { token } = useSession();
  const ex = useExercise(lift);
  const checks = useQuery(api.analyses.list, token ? { sessionToken: token, lift } : "skip");
  const remove = useMutation(api.exercises.remove);
  const clearOwn = useMutation(api.exercises.clearReference);
  const [confirming, setConfirming] = useState(false);

  if (ex === undefined) return <p className="card muted">Loading…</p>;
  if (ex === null) return <p className="card">This exercise isn't in your list. <a href="#/add">Add an exercise</a></p>;
  const ready = !!ex.profile || !!ex.reference;

  return (
    <>
      <section className="card">
        <h2>{ex.title}</h2>
        <p className="muted">{ex.setup}</p>
        {isLift(lift) && !VALIDATED[lift] && (
          <p className="warn">These rules are drafts from Forma's plan and haven't been checked against real clips yet. Treat results as experimental.</p>
        )}
        {ex.source !== "expert" && <p className={ex.source === "pattern" || ex.source === "ai" ? "warn" : undefined}>{judgeLine(ex)}</p>}
        {ex.source === "ai" && ex.profile && (
          <ul className="muted">{ex.profile.metrics.map((m) => {
            const u = (n: number) => `${n}${m.unit === "°" ? "°" : ` ${m.unit}`}`;
            const parts = [m.rule.min !== undefined && `at least ${u(m.rule.min)}`, m.rule.max !== undefined && `at most ${u(m.rule.max)}`, m.rule.drift && `no more than ${u(Math.abs(m.rule.drift))} off rep 1`];
            return <li key={m.id}>{m.label}: {parts.filter(Boolean).join(", ")}</li>;
          })}</ul>
        )}
        <div className="row">
          {ready && <button onClick={() => go(`check/${lift}`)}>Check form</button>}
          {ex.source !== "expert" && (
            <button className={ready ? "secondary" : ""} onClick={() => go(`reference/${lift}`)}>
              {ex.hasOwn ? "Re-record my reference" : ex.custom || !ready ? "Record reference" : "Use my own reference"}
            </button>
          )}
          {ex.hasOwn && !ex.custom && (
            <button className="secondary" onClick={() => clearOwn({ sessionToken: token!, key: lift })}>Go back to Forma's reference</button>
          )}
        </div>
        {(ex.source === null || (ex.source === "ai" && !ex.aiApproved)) && <DraftRules lift={lift} redraft={ex.source === "ai"} custom={ex.custom} />}
      </section>

      <Trend lift={lift} />

      <section className="card">
        <h2>Past checks</h2>
        {checks === undefined ? <p className="muted">Loading…</p> : checks.length === 0 ? <p className="muted">None yet.</p> : (
          <ul className="list">
            {checks.map((c) => {
              const f = c.breakdownRep !== null ? c.reps[c.breakdownRep].findings[0] : null;
              return (
                <li key={c._id}>
                  <a href={`#/result/${c._id}`}>
                    <b>{formatDate(c._creationTime)}</b> · {c.reps.length} reps ·{" "}
                    {f ? `breakdown at rep ${c.breakdownRep! + 1}: ${faultText(ex.profile, f, { reference: ex.reference, values: c.reps[c.breakdownRep!].values })}` : c.reps.some((r) => r.status === "pass") ? "no breakdown" : "couldn't assess"}
                    {c.linked ? "" : " · not linked"}
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {!ex.profile && (
        <p className="row">
          <button className="secondary" onClick={async () => {
            if (!confirming) return setConfirming(true);
            await remove({ sessionToken: token!, key: lift });
            go("");
          }}>{confirming ? "Tap again to remove it and its checks" : "Remove this exercise"}</button>
        </p>
      )}
    </>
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
    <>
      <div className="row">
        <button className="secondary" disabled={busy} onClick={run(async () => {
          const r = await draft({ sessionToken: token!, key: lift });
          if (!r.supported) setNote(`Claude couldn't draft rules for this one: ${r.reason}`);
        })}>{busy ? "Drafting…" : redraft ? "Redraft rules with Claude" : "Draft rules with Claude"}</button>
        {redraft && admin && !custom && (
          <button className="secondary" disabled={busy} onClick={run(async () => { await approve({ sessionToken: token!, key: lift }); setNote("Approved: these are now Forma's rules for everyone."); })}>
            Approve as Forma's rules
          </button>
        )}
      </div>
      {!redraft && <p className="muted">Claude (Anthropic's AI) gets only the exercise's name. Its rules are a starting point, not checked against real clips.</p>}
      {note && <p>{note}</p>}
      {error && <p className="error">{error}</p>}
    </>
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
  return (
    <section className="card">
      <h2>When form breaks down</h2>
      <p className="muted">
        First breakdown rep against load as a share of your estimated 1RM (Epley, best work set in the 12 weeks before).
        Only your own sets. {usable.length} linked {usable.length === 1 ? "check" : "checks"}.
      </p>
      {error && <p className="error">{error}</p>}
      {points && usable.length < MIN_POINTS && (
        <p>Link {MIN_POINTS - usable.length} more {MIN_POINTS - usable.length === 1 ? "check" : "checks"} to a logged Hevy set to see a pattern.</p>
      )}
      {usable.length >= MIN_POINTS && <Scatter points={usable} picked={picked} onPick={setPicked} />}
      {usable.length >= MIN_POINTS && me?.ai && <Explain lift={lift} n={usable.length} />}
      {usable.length > 0 && (
        <table className="table">
          <thead><tr><th>Date</th><th>Set</th><th>% e1RM</th><th>Breakdown</th></tr></thead>
          <tbody>
            {usable.map((p) => (
              <tr key={p.analysisId} className={p.analysisId === picked ? "picked" : ""} onClick={() => go(`result/${p.analysisId}`)}>
                <td>{formatDate(p.date)}</td>
                <td>{p.weightKg !== null ? formatWeight(p.weightKg, units) : "?"} × {p.loggedReps ?? "?"}{p.rpe !== null ? ` @ ${p.rpe}` : ""}</td>
                <td>{Math.round(p.share! * 100)}%</td>
                <td>{p.breakdownRep !== null ? `rep ${p.breakdownRep + 1}` : "none"}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
  if (text) return <><p>{text}</p><p className="muted">Written by Claude (Anthropic's AI) from your {n} linked checks. It can be wrong; the chart and table are what count.</p></>;
  return (
    <>
      <button className="secondary" disabled={busy} onClick={async () => {
        setBusy(true);
        setError(undefined);
        try { setText(await explain({ sessionToken: token!, lift })); } catch (e) { setError(message(e)); } finally { setBusy(false); }
      }}>{busy ? "Thinking…" : "Explain this with Claude"}</button>
      {error && <p className="error">{error}</p>}
    </>
  );
}

const W = 340, H = 200, PAD = { l: 44, r: 12, t: 12, b: 30 };
const DOT = "#338ced"; // dataviz reference slot 1 (dark), validated on the card surface #181b22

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
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Breakdown rep against share of estimated 1RM. Same data in the table below.">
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
            <g key={p.analysisId} onClick={() => onPick(p.analysisId)} style={{ cursor: "pointer" }}>
              <circle cx={cx} cy={cy} r={14} fill="transparent" />
              <circle cx={cx} cy={cy} r={p.analysisId === picked ? 7 : 5} fill={DOT} stroke="#181b22" strokeWidth={2} />
            </g>
          );
        })}
      </svg>
      <figcaption className="muted">
        {sel
          ? `${formatDate(sel.date)}: ${Math.round(sel.share! * 100)}% of e1RM, ${sel.breakdownRep !== null ? `broke down at rep ${sel.breakdownRep + 1}` : "no breakdown"}${sel.rpe !== null ? `, RPE ${sel.rpe}` : ""}`
          : "Tap a dot for its set."}
      </figcaption>
    </figure>
  );
}
