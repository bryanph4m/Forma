import { useAction, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import { formatWeight, LIFT_TITLES, type Lift } from "../../convex/shared";
import { READY } from "../analysis/analyze";
import { faultText } from "../analysis/cues";
import { formatDate, go, message, useSession } from "../session";

const SETUP: Record<Lift, string> = {
  squat: "Film from the side, camera at hip height, 3 to 4 m away. Keep your whole body in frame, both feet included.",
  bench: "Film from the side, camera at bench height, level with your shoulder.",
  deadlift: "Film from the side, camera at hip height, with the bar and your whole body in frame.",
};

export function LiftPage({ lift }: { lift: Lift }) {
  const { token } = useSession();
  const checks = useQuery(api.analyses.list, token ? { sessionToken: token, lift } : "skip");

  return (
    <>
      <section className="card">
        <h2>{LIFT_TITLES[lift]}</h2>
        <p className="muted">{SETUP[lift]}</p>
        {READY[lift]
          ? <button onClick={() => go(`check/${lift}`)}>Check form</button>
          : <p>Form metrics for this lift arrive after the bench test. Rep counting works in the Pose lab.</p>}
      </section>

      {READY[lift] && <Trend lift={lift} />}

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
                    {f ? `breakdown at rep ${c.breakdownRep! + 1}: ${faultText(lift, f)}` : c.reps.some((r) => r.status === "pass") ? "no breakdown" : "couldn't assess"}
                    {c.linked ? "" : " · not linked"}
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </section>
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
function Trend({ lift }: { lift: Lift }) {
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
