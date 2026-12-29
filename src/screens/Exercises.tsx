import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { LIFT_TITLES, LIFTS } from "../../convex/shared";
import type { Reference } from "../analysis/generic";
import type { Profile } from "../analysis/profile";
import { PROFILES } from "../analysis/profiles";
import { summarize } from "../analysis/summary";
import { judgeOf } from "../exercise";
import { stateFor, type State } from "../analysis/state";
import { removeLater, useRemovals } from "../remove";
import { formatDate, installed, useSession } from "../session";
import { Header, Icon, Item, More, StateBadge, stateLine, SwipeRow, Thumb } from "../ui";

type Row = { key: string; title: string; thumb: string | null; profile: Profile | null; reference: Reference | null; state: State };

/** Your exercises: search, then one row each with its last result in plain words. With `pick`, the Check tab's chooser. */
export function Exercises({ pick }: { pick?: boolean }) {
  const { token, me } = useSession();
  const removing = useRemovals().hidden;
  const templates = useQuery(api.hevy.liftTemplates);
  const refresh = useAction(api.hevy.refreshTemplates);
  const mine = useQuery(api.exercises.list, token ? { sessionToken: token } : "skip");
  const [q, setQ] = useState("");
  const asked = useRef(false);
  useEffect(() => {
    if (templates && token && !asked.current && LIFTS.some((l) => !templates[l])) {
      asked.current = true;
      refresh({ sessionToken: token }).catch(() => {});
    }
  }, [templates, token, refresh]);

  const rows: Row[] = [
    ...LIFTS.filter((l) => !me?.hidden?.includes(l)).map((l) => ({ key: l, title: LIFT_TITLES[l], thumb: templates?.[l]?.thumbnailUrl ?? null, profile: PROFILES[l], reference: null, state: stateFor({ key: l, title: LIFT_TITLES[l], source: "expert" }) })),
    // A built-in without a pattern may still have Forma's filmed reference or approved rules; its page says for sure.
    ...(mine ?? []).map((e) => { const j = judgeOf(e); return { key: e.key, title: e.title, thumb: e.thumbnailUrl, profile: j.profile, reference: j.reference, state: stateFor({ ...e, source: j.source }) }; }),
  ];
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = rows.filter((r) => !removing.has(r.key) && words.every((w) => r.title.toLowerCase().includes(w)));

  return (
    <>
      <Header title={pick ? "Check" : "Exercises"}
        start={pick ? undefined : <a className="brand" href="#/" aria-label="Forma"><img src="/icon.svg" alt="" /></a>}
        end={pick ? undefined : <a className="icon-btn" href="#/add" aria-label="Add an exercise"><Icon.plus /></a>} />
      <main className="screen">
        {pick ? <p className="muted">Choose the exercise in your video.</p> : <InstallHint />}
        <label className="search">
          <Icon.search />
          <input type="search" placeholder="Search your exercises" aria-label="Search your exercises" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <ul className="list">
          {shown.map((r) => <li key={r.key}><ExerciseRow row={r} pick={pick} /></li>)}
          <li>
            <Item href="#/add" thumb={<span className="thumb add"><Icon.plus /></span>} title={words.length && !shown.length ? `Add "${q.trim()}" from Hevy` : "Add an exercise"}
              sub="Any exercise you log in Hevy" />
          </li>
        </ul>
        {pick && <p className="muted small">No clip yet? <a href="#/sample">Try a sample</a></p>}
      </main>
    </>
  );
}

function ExerciseRow({ row, pick }: { row: Row; pick?: boolean }) {
  const { token } = useSession();
  const checks = useQuery(api.analyses.list, token ? { sessionToken: token, lift: row.key } : "skip");
  const last = checks?.[0];
  const ready = row.state.kind === "beta" || row.state.kind === "ready";
  const sub = !ready ? stateLine(row.state)
    : last ? `${formatDate(last._creationTime)} · ${summarize(last.reps, { profile: row.profile, reference: row.reference }).brief}`
    : checks === undefined ? "…" : "No checks yet";
  const href = pick && row.state.kind !== "cant" ? (ready ? `#/check/${row.key}` : `#/reference/${row.key}`) : `#/lift/${row.key}`;
  const item = <Item href={href} thumb={<Thumb url={row.thumb} title={row.title} />} title={row.title} sub={sub} badge={<StateBadge state={row.state} />} />;
  const remove = useRemoveExercise();
  return pick ? item : <SwipeRow label={row.title} onDelete={() => remove(row.key, row.title, checks?.length ?? 0)}>{item}</SwipeRow>;
}

/** Remove an exercise, its checks and their videos, after 5 s for Undo (see remove.ts). Nothing in Hevy changes. */
export function useRemoveExercise() {
  const { token } = useSession();
  const remove = useMutation(api.exercises.remove);
  return (key: string, title: string, checks: number) => removeLater({ key, title, checks }, () => remove({ sessionToken: token!, key }));
}

/** Until Forma is on the Home Screen: one line, the how behind a tap. Once it is: ask for persistent storage. */
export function InstallHint() {
  const [persisted, setPersisted] = useState<boolean | null>(null);
  useEffect(() => {
    if (installed()) navigator.storage?.persist?.().then(setPersisted);
  }, []);
  if (installed())
    return persisted === false ? <p className="muted small">Storage isn't marked persistent yet, so videos may be cleared if the phone runs low on space.</p> : null;
  return (
    <div>
      <p>Add Forma to your Home Screen to keep your videos.</p>
      <More label="How">
        <p>In Safari, tap Share, then Add to Home Screen, and open Forma from there. Safari deletes a website's saved videos after 7 days without a visit; Home Screen apps are exempt.</p>
        <p>Videos live inside the app. Removing it from the Home Screen deletes them.</p>
      </More>
    </div>
  );
}
