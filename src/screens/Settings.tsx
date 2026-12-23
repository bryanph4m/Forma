import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import { isLift, LIFT_TITLES, LIFTS } from "../../convex/shared";
import { clearClips } from "../clips";
import { diagOn, lastAnalysis, logLines, oldLayoutOn, setDiag } from "../diag";
import { formatDate, go, message, setToken, useSession } from "../session";
import { Header, INDEPENDENT, Item, More } from "../ui";

const SCOPES = [
  ["read-workout", "read your workouts and exercise history"],
  ["read-exercise", "read exercises and pinned notes"],
  ["modify-exercise", "create, edit and delete pinned notes"],
  ["modify-routine", "create routines"],
];

export function Settings() {
  const { token, me } = useSession();
  const setUnits = useMutation(api.analyses.setUnits);
  const setAi = useMutation(api.ai.setAi);
  const disconnect = useMutation(api.auth.disconnect);
  const writes = useQuery(api.writes.list, token ? { sessionToken: token } : "skip");
  const mine = useQuery(api.exercises.list, token ? { sessionToken: token } : "skip");
  const titleOf = (key: string) => (isLift(key) ? LIFT_TITLES[key] : mine?.find((e) => e.key === key)?.title ?? "an exercise you removed");
  const undo = useAction(api.hevy.undo);
  const [storage, setStorage] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => setStorage(`${((e.usage ?? 0) / 1e6).toFixed(1)} MB`));
  }, []);

  if (!me) return <><Header title="Settings" /><main className="screen"><p>Not connected to Hevy. <a href="#/">Connect</a></p></main></>;

  // Only the latest change to each exercise's note can be undone.
  const keys = [...LIFTS, ...(mine ?? []).map((e) => e.key)];
  const undoable = new Set(keys.flatMap((l) => {
    const w = writes?.find((x) => x.kind === "pinned_note" && x.lift === l && !x.undone);
    return w ? [w._id] : [];
  }));

  return (
    <>
      <Header title="Settings" />
      <main className="screen">
        <ul className="list">
          <li className="setting">
            <span>Units</span>
            <div className="segmented" role="group" aria-label="Units">
              {(["kg", "lb"] as const).map((u) => (
                <button key={u} aria-pressed={me.units === u || (!me.units && u === "kg")} onClick={() => setUnits({ sessionToken: token!, units: u })}>{u}</button>
              ))}
            </div>
          </li>
          <li>
            <label className="setting">
              <span>AI coaching with Claude</span>
              <input type="checkbox" role="switch" className="switch" checked={!!me.ai} onChange={(e) => setAi({ sessionToken: token!, on: e.target.checked })} />
            </label>
          </li>
        </ul>
        <More label="What AI coaching sends">
          <p>When on, you can ask Claude, Anthropic's AI, to summarize a check, draft rules for an exercise Forma has no rules for, and explain your trend. Nothing is sent until you tap a Claude button.</p>
          <p>Forma sends only what each request needs: exercise names, per-rep results, and the linked sets' weight, reps and RPE. Never your videos, your Hevy login or your username. Anthropic deletes it within 30 days and doesn't train on it.</p>
        </More>

        <h2 className="section-title">Hevy</h2>
        <ul className="list">
          <li className="setting"><span>Connected as {me.username}</span></li>
        </ul>
        <More label="What Forma can do in Hevy">
          <ul>{SCOPES.map(([s, what]) => <li key={s}><code>{s}</code>: {what}</li>)}</ul>
          <p>It can't edit or delete your logged workouts.</p>
        </More>

        <h2 className="section-title">Changes made in Hevy</h2>
        {!writes?.length ? <p className="empty">None yet. Forma writes only after you tap "Add to Hevy".</p> : (
          <ul className="list">
            {writes.map((w) => (
              <li key={w._id} className="setting" style={{ alignItems: "flex-start" }}>
                <div className="item-main">
                  <span className="item-title">{w.kind === "pinned_note" ? "Pinned note" : "Routine"} on {titleOf(w.lift)}</span>
                  <span className="item-sub">{formatDate(w._creationTime)}{w.undone ? " · undone" : w.kind === "routine" ? " · delete it in Hevy" : ""}</span>
                  <More label="Show text"><p>{w.content}</p><p className="small">Hevy ID {w.hevyId}</p></More>
                </div>
                {undoable.has(w._id) && (
                  <button className="secondary" onClick={() => undo({ sessionToken: token!, writeId: w._id }).catch((e) => setError(message(e)))}>Undo</button>
                )}
              </li>
            ))}
          </ul>
        )}

        <h2 className="section-title">This phone</h2>
        <ul className="list">
          <li className="setting"><span>Storage used</span><span className="muted">{storage ?? "…"}</span></li>
          <li><Item href="#/privacy" title="Privacy" sub="What Forma stores, and how to delete it" /></li>
          <li>
            <label className="setting">
              <span>Diagnostics</span>
              <input type="checkbox" role="switch" className="switch" checked={diagOn()} onChange={(e) => { setDiag(e.target.checked); location.reload(); }} />
            </label>
          </li>
          {diagOn() && (
            <li>
              <label className="setting">
                <span>Old layout (before the bar fix)</span>
                <input type="checkbox" role="switch" className="switch" checked={oldLayoutOn()} onChange={(e) => { setDiag(true, e.target.checked); location.reload(); }} />
              </label>
            </li>
          )}
        </ul>
        <LastAnalysis />

        <button className="danger" onClick={async () => {
          if (!confirming) return setConfirming(true);
          await disconnect({ sessionToken: token! });
          await clearClips();
          setToken(null);
          go("");
        }}>{confirming ? "Tap again to delete everything" : "Disconnect and delete"}</button>
        <p className="muted small">Deletes all your Forma data and the videos on this phone. Notes and routines in Hevy stay.</p>
        {error && <p className="error">{error}</p>}

        <p className="fine">{INDEPENDENT}</p>
        <p className="fine">Build {__BUILD__}</p>
      </main>
    </>
  );
}

/** The last video analysis on this phone: each step with its time, and where it failed. For bug reports. */
function LastAnalysis() {
  const log = lastAnalysis();
  const [copied, setCopied] = useState(false);
  if (!log) return null;
  const text = logLines(log).join("\n");
  return (
    <More label={`Last analysis: ${log.result === "ok" ? "finished" : log.result ? `failed at ${log.result.step}` : "didn't finish"}`}>
      <pre className="diag-log">{text}</pre>
      <button className="secondary" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => {})}>{copied ? "Copied" : "Copy"}</button>
    </More>
  );
}
