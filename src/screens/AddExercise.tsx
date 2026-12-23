import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import { LIFT_TITLES, type Lift } from "../../convex/shared";
import { go, message, useSession } from "../session";
import { stateOfTitle } from "../analysis/state";
import { Header, Icon, Item, StateBadge, stateLine, Thumb } from "../ui";

type Option = { templateId: string; title: string; thumbnailUrl: string | null; custom?: boolean };

/** Pick any Hevy exercise (built-in or the user's custom ones). */
export function AddExercise() {
  const { token } = useSession();
  const [q, setQ] = useState("");
  const builtIn = useQuery(api.exercises.search, { q });
  const loadCustom = useAction(api.hevy.customExercises);
  const add = useMutation(api.exercises.add);
  const restore = useMutation(api.exercises.restore);
  const [custom, setCustom] = useState<Option[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!token) return;
    loadCustom({ sessionToken: token }).then(
      (c) => setCustom(c.map((x) => ({ ...x, thumbnailUrl: null, custom: true }))),
      () => setCustom([]),
    );
  }, [token, loadCustom]);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (t: string) => words.every((w) => t.toLowerCase().includes(w));
  const options: Option[] = [...(custom ?? []).filter((c) => matches(c.title)), ...(builtIn ?? [])];

  async function pick(o: Option) {
    // Squat, bench and deadlift have expert profiles: use those instead of a reference.
    const lift = (Object.entries(LIFT_TITLES) as [Lift, string][]).find(([, t]) => t === o.title)?.[0];
    if (lift) {
      await restore({ sessionToken: token!, key: lift }).catch(() => {}); // if it was removed
      return go(`lift/${lift}`);
    }
    try {
      const key = await add({ sessionToken: token!, templateId: o.templateId, title: o.title, thumbnailUrl: o.thumbnailUrl, custom: !!o.custom });
      // Custom exercises need the user's reference; Hevy's own come with Forma's rules.
      go(o.custom ? `reference/${key}` : `lift/${key}`);
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <>
      <Header title="Add exercise" back="" />
      <main className="screen">
        <label className="search">
          <Icon.search />
          <input type="search" placeholder="Search Hevy's exercises and yours" aria-label="Search exercises" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
        </label>
        <p className="muted small">Your custom exercises need a short clip of your best form first.</p>
        {error && <p className="error">{error}</p>}
        {custom === undefined && <p className="muted small">Loading your custom exercises…</p>}
        {words.length > 0 && options.length === 0 && <p className="empty">No exercises match.</p>}
        <ul className="list">
          {options.map((o) => {
            const state = stateOfTitle(o.title, o.custom);
            return (
              <li key={o.templateId}>
                <Item onClick={state.kind === "cant" ? undefined : () => pick(o)} thumb={<Thumb url={o.thumbnailUrl} title={o.title} />} title={o.title} wrap={state.kind === "cant"}
                  sub={[o.custom && "Your custom exercise", stateLine(state)].filter(Boolean).join(" · ") || undefined} badge={<StateBadge state={state} />} />
              </li>
            );
          })}
        </ul>
      </main>
    </>
  );
}
