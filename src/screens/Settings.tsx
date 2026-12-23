import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import { isLift, LIFT_TITLES } from "../../convex/shared";
import { clearClips } from "../clips";
import { formatDate, go, message, setToken, useSession } from "../session";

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
    navigator.storage?.estimate?.().then((e) => setStorage(`${((e.usage ?? 0) / 1e6).toFixed(1)} MB used`));
  }, []);

  if (!me) return <p className="card">Not connected to Hevy. <a href="#/">Connect</a></p>;

  // Only the latest change to each lift's note can be undone.
  const undoable = new Set(
    (["squat", "bench", "deadlift"] as const).flatMap((l) => {
      const w = writes?.find((x) => x.kind === "pinned_note" && x.lift === l && !x.undone);
      return w ? [w._id] : [];
    }),
  );

  return (
    <>
      <section className="card">
        <h2>Units</h2>
        <div className="row">
          {(["kg", "lb"] as const).map((u) => (
            <button key={u} className={me.units === u ? "" : "secondary"} aria-pressed={me.units === u} onClick={() => setUnits({ sessionToken: token!, units: u })}>
              {u}
            </button>
          ))}
        </div>
        <p className="muted">Hevy stores kg. Forma converts only for display and for the text of pinned notes.</p>
      </section>

      <section className="card">
        <h2>AI coaching</h2>
        <div className="row">
          {([false, true] as const).map((on) => (
            <button key={String(on)} className={me.ai === on ? "" : "secondary"} aria-pressed={me.ai === on} onClick={() => setAi({ sessionToken: token!, on })}>
              {on ? "On" : "Off"}
            </button>
          ))}
        </div>
        <p className="muted">
          When on, you can ask Claude, Anthropic's AI, to summarize a check, draft rules for an exercise Forma has no rules for, and explain your trend.
          Forma sends Anthropic only what each request needs: exercise names, per-rep results, and the linked sets' weight, reps and RPE.
          Never your videos, your Hevy login or your username. Anthropic deletes it within 30 days and doesn't train on it. Off by default; nothing is sent until you tap a Claude button. <a href="#/privacy">Privacy</a>
        </p>
      </section>

      <section className="card">
        <h2>Hevy account</h2>
        <p>Connected as <b>{me.username}</b>. Forma can:</p>
        <ul>{SCOPES.map(([s, what]) => <li key={s}><code>{s}</code>: {what}</li>)}</ul>
        <p className="muted">It can't edit or delete your logged workouts.</p>
      </section>

      <section className="card">
        <h2>Changes made in Hevy</h2>
        {!writes?.length ? <p className="muted">None yet. Forma writes only after you tap "Add to Hevy".</p> : (
          <ul className="list">
            {writes.map((w) => (
              <li key={w._id}>
                <b>{w.kind === "pinned_note" ? "Pinned note" : "Routine"}</b> on {titleOf(w.lift)} · {formatDate(w._creationTime)}
                {w.undone ? " · undone" : ""}
                <div className="muted">{w.content}</div>
                <div className="muted">Hevy ID {w.hevyId}</div>
                {undoable.has(w._id) && (
                  <button className="secondary" onClick={() => undo({ sessionToken: token!, writeId: w._id }).catch((e) => setError(message(e)))}>Undo</button>
                )}
                {w.kind === "routine" && <div className="muted">Delete routines in the Hevy app.</div>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>Storage</h2>
        <p>{storage ?? "…"} on this phone.</p>
      </section>

      <section className="card">
        <h2>Disconnect and delete</h2>
        <p>Removes your Hevy connection, every check, link and change log Forma keeps for you, and the videos stored on this phone. Notes and routines already in Hevy stay there.</p>
        <button className={confirming ? "" : "secondary"} onClick={async () => {
          if (!confirming) return setConfirming(true);
          await disconnect({ sessionToken: token! });
          await clearClips();
          setToken(null);
          go("");
        }}>{confirming ? "Tap again to delete everything" : "Disconnect and delete"}</button>
      </section>
      {error && <p className="error">{error}</p>}
    </>
  );
}
