import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import { LIFT_TITLES, type Lift } from "../../convex/shared";
import { go, message, useSession } from "../session";

type Option = { templateId: string; title: string; thumbnailUrl: string | null; custom?: boolean };

/** Pick any Hevy exercise (built-in or the user's custom ones) for generic checks. */
export function AddExercise() {
  const { token } = useSession();
  const [q, setQ] = useState("");
  const builtIn = useQuery(api.exercises.search, { q });
  const loadCustom = useAction(api.hevy.customExercises);
  const add = useMutation(api.exercises.add);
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
    if (lift) return go(`lift/${lift}`);
    try {
      const key = await add({ sessionToken: token!, templateId: o.templateId, title: o.title, thumbnailUrl: o.thumbnailUrl, custom: !!o.custom });
      // Custom exercises need the user's reference; Hevy's own come with Forma's.
      go(o.custom ? `reference/${key}` : `lift/${key}`);
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <section className="card">
      <h2>Add an exercise</h2>
      <p className="muted">
        Hevy's exercises come with Forma's reference. For your custom exercises, you record a short clip of your own best form.
      </p>
      <input className="search" type="search" placeholder="Search exercises, e.g. lateral raise" value={q} autoFocus
        onChange={(e) => setQ(e.target.value)} />
      {custom === undefined && <p className="muted">Loading your custom exercises…</p>}
      {words.length > 0 && options.length === 0 && <p className="muted">No exercises match.</p>}
      <ul className="list picker-list">
        {options.map((o) => (
          <li key={o.templateId}>
            <button className="secondary lift-card" onClick={() => pick(o)}>
              {o.thumbnailUrl ? <img src={o.thumbnailUrl} alt="" width={44} height={44} /> : <span className="thumb small" />}
              <span>{o.title}{o.custom && <span className="muted"> · custom</span>}</span>
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
