import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../convex/_generated/api";
import { randomHex, sha256Hex } from "../convex/crypto";
import { PoseLab } from "./PoseLab";

const SESSION_KEY = "forma.session";

const installed = () =>
  matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export function App() {
  return (
    <main>
      <header>
        <h1>Forma</h1>
        <p className="muted">Form checks for squat, bench and deadlift. An independent companion for Hevy users.</p>
      </header>
      <Install />
      <Hevy />
      <PoseLab />
    </main>
  );
}

function Install() {
  const [persisted, setPersisted] = useState<boolean | null>(null);
  useEffect(() => {
    if (installed()) navigator.storage?.persist?.().then(setPersisted);
  }, []);

  if (installed())
    return persisted === false ? <p className="card muted">Storage isn't marked persistent yet. Videos may be cleared under storage pressure.</p> : null;
  return (
    <section className="card">
      <h2>Add Forma to your Home Screen</h2>
      <p>
        In Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>, and open Forma from there. Safari deletes
        a website's saved videos after 7 days without a visit. Home Screen apps are exempt.
      </p>
      <p className="muted">Videos live inside the app. Removing it from the Home Screen deletes them.</p>
    </section>
  );
}

function Hevy() {
  const [sessionToken, setSessionToken] = useState(() => localStorage.getItem(SESSION_KEY));
  const me = useQuery(api.auth.me, sessionToken ? { sessionToken } : "skip");
  const start = useMutation(api.auth.start);
  const disconnect = useMutation(api.auth.disconnect);
  const loadLifts = useAction(api.hevy.lifts);
  const [lifts, setLifts] = useState<Awaited<ReturnType<typeof loadLifts>>>();
  const [error, setError] = useState<string>();

  async function connect() {
    setError(undefined);
    try {
      const token = randomHex();
      localStorage.setItem(SESSION_KEY, token);
      setSessionToken(token);
      location.href = await start({ state: randomHex(), sessionHash: await sha256Hex(token) });
    } catch (e) {
      setError(message(e));
    }
  }

  if (sessionToken && me === undefined) return <section className="card muted">Checking Hevy connection…</section>;

  if (!me)
    return (
      <section className="card">
        <h2>Connect Hevy</h2>
        <p>Forma reads your logged sets and can add form cues to Hevy, only after you approve each one.</p>
        <button onClick={connect}>Connect Hevy</button>
        {error && <p className="error">{error}</p>}
      </section>
    );

  return (
    <section className="card">
      <h2>Hevy</h2>
      <p>Connected as <b>{me.username}</b></p>
      <div className="row">
        <button onClick={() => loadLifts({ sessionToken: sessionToken! }).then(setLifts, (e) => setError(message(e)))}>
          Find the three lifts
        </button>
        <button
          className="secondary"
          onClick={async () => {
            await disconnect({ sessionToken: sessionToken! });
            localStorage.removeItem(SESSION_KEY);
            setSessionToken(null);
            setLifts(undefined);
          }}
        >
          Disconnect and delete
        </button>
      </div>
      {lifts && (
        <ul className="lifts">
          {lifts.map((l) => (
            <li key={l.title}>
              {l.thumbnailUrl && <img src={l.thumbnailUrl} alt="" width={48} height={48} />}
              <span>{l.title}</span>
              <span className="muted">{l.id ?? "not found: check the exact title in Hevy"}</span>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

export const message = (e: unknown) =>
  (e as { data?: unknown }).data ? String((e as { data: unknown }).data) : e instanceof Error ? e.message : String(e);
