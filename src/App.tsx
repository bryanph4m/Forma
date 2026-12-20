import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../convex/_generated/api";
import { randomHex, sha256Hex } from "../convex/crypto";
import { LIFT_TITLES, type Lift } from "../convex/shared";
import { READY } from "./analysis/analyze";
import { faultText } from "./analysis/cues";
import { PoseLab } from "./PoseLab";
import { Privacy } from "./screens/Privacy";
import { Check } from "./screens/Check";
import { LiftPage } from "./screens/Lift";
import { Result } from "./screens/Result";
import { Settings } from "./screens/Settings";
import { formatDate, go, installed, message, setToken, useRoute, useSession } from "./session";

export const LIFTS: Lift[] = ["squat", "bench", "deadlift"];
const isLift = (s?: string): s is Lift => LIFTS.includes(s as Lift);

export function App() {
  const [screen, arg] = useRoute();
  const { me } = useSession();

  let body;
  if (screen === "lab") body = <PoseLab />;
  else if (screen === "privacy") body = <Privacy />;
  else if (screen === "settings") body = <Settings />;
  else if (me === undefined) body = <p className="card muted">Checking Hevy connection…</p>;
  else if (!me) body = <><Install /><Connect /></>;
  else if (screen === "lift" && isLift(arg)) body = <LiftPage lift={arg} />;
  else if (screen === "check" && isLift(arg)) body = <Check lift={arg} />;
  else if (screen === "result" && arg) body = <Result id={arg} />;
  else body = <><Install /><Lifts /></>;

  return (
    <main>
      <header className="top">
        <a href="#/" className="brand"><h1>Forma</h1></a>
        {me && <a href="#/settings" className="muted">Settings</a>}
      </header>
      {body}
      <footer className="muted">
        An independent companion for Hevy users. Not made or endorsed by Hevy. · <a href="#/privacy">Privacy</a> · <a href="#/lab">Pose lab</a>
        <div className="build">Build {__BUILD__}</div>
      </footer>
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

function Connect() {
  const start = useMutation(api.auth.start);
  const [error, setError] = useState<string>();
  async function connect() {
    setError(undefined);
    try {
      const token = randomHex();
      setToken(token);
      location.href = await start({ state: randomHex(), sessionHash: await sha256Hex(token) });
    } catch (e) {
      setError(message(e));
    }
  }
  return (
    <section className="card">
      <h2>Connect Hevy</h2>
      <p>Forma reads your logged sets and can add form cues to Hevy, only after you approve each one.</p>
      <p>Before you connect, read <a href="#/privacy">what Forma stores and how to delete it</a>. Your videos never leave your phone.</p>
      <button onClick={connect}>Connect Hevy</button>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function Lifts() {
  const { token } = useSession();
  const templates = useQuery(api.hevy.liftTemplates);
  const refresh = useAction(api.hevy.refreshTemplates);
  const asked = useRef(false);
  useEffect(() => {
    if (templates && token && !asked.current && LIFTS.some((l) => !templates[l])) {
      asked.current = true;
      refresh({ sessionToken: token }).catch(() => {});
    }
  }, [templates, token, refresh]);

  return (
    <section className="lift-cards">
      {LIFTS.map((lift) => <LiftCard key={lift} lift={lift} thumb={templates?.[lift]?.thumbnailUrl ?? null} />)}
    </section>
  );
}

function LiftCard({ lift, thumb }: { lift: Lift; thumb: string | null }) {
  const { token } = useSession();
  const checks = useQuery(api.analyses.list, token ? { sessionToken: token, lift } : "skip");
  const last = checks?.[0];
  const finding = last && last.breakdownRep !== null ? last.reps[last.breakdownRep].findings[0] : null;
  return (
    <button className="card lift-card" onClick={() => go(`lift/${lift}`)}>
      {thumb ? <img src={thumb} alt="" width={64} height={64} /> : <span className="thumb" />}
      <span>
        <b>{LIFT_TITLES[lift]}</b>
        <span className="muted">
          {!READY[lift]
            ? "Form metrics coming soon"
            : !last
              ? "No checks yet"
              : `${formatDate(last._creationTime)} · ${finding ? `rep ${last.breakdownRep! + 1}: ${faultText(lift, finding)}` : "no breakdown"}`}
        </span>
      </span>
    </button>
  );
}

