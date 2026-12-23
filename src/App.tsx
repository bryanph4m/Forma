import { useAction, useMutation, useQuery } from "convex/react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { api } from "../convex/_generated/api";
import { randomHex, sha256Hex } from "../convex/crypto";
import { LIFT_TITLES, type Lift } from "../convex/shared";
import { faultText } from "./analysis/cues";
import type { Reference } from "./analysis/generic";
import { PROFILES } from "./analysis/profiles";
import type { Profile } from "./analysis/profile";
import { isExerciseKey, judgeOf } from "./exercise";
import { AddExercise } from "./screens/AddExercise";
import { RecordReference } from "./screens/Reference";
import { PoseLab } from "./PoseLab";
import { Privacy } from "./screens/Privacy";
import { Check } from "./screens/Check";
import { LiftPage } from "./screens/Lift";
import { Result } from "./screens/Result";
import { Settings } from "./screens/Settings";
import { formatDate, go, installed, message, setToken, useRoute, useSession } from "./session";

export const LIFTS: Lift[] = ["squat", "bench", "deadlift"];

/** Dev only: the result screen in every state with made-up data (#/gallery). Not in production builds. */
const Gallery = import.meta.env.DEV ? lazy(() => import("./screens/Gallery")) : () => null;

export function App() {
  const [screen, arg, ...rest] = useRoute();
  const { me } = useSession();

  let body;
  if (import.meta.env.DEV && screen === "gallery") body = <Suspense fallback={null}><Gallery n={arg} view={rest[0]} /></Suspense>;
  else if (screen === "lab") body = <PoseLab />;
  else if (screen === "privacy") body = <Privacy />;
  else if (screen === "settings") body = <Settings />;
  else if (me === undefined) body = <p className="card muted">Checking Hevy connection…</p>;
  else if (!me) body = <><Install /><Connect /></>;
  else if (screen === "lift" && isExerciseKey(arg)) body = <LiftPage lift={arg} />;
  else if (screen === "check" && isExerciseKey(arg)) body = <Check lift={arg} />;
  else if (screen === "reference" && isExerciseKey(arg)) body = <RecordReference exerciseKey={arg} />;
  else if (screen === "add") body = <AddExercise />;
  else if (screen === "result" && arg) body = <Result id={arg} view={rest[0]} rep={rest[1]} />;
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

  const mine = useQuery(api.exercises.list, token ? { sessionToken: token } : "skip");
  return (
    <section className="lift-cards">
      {LIFTS.map((lift) => <LiftCard key={lift} exerciseKey={lift} title={LIFT_TITLES[lift]} thumb={templates?.[lift]?.thumbnailUrl ?? null} profile={PROFILES[lift]} reference={null} ready />)}
      {mine?.map((e) => {
        const j = judgeOf(e);
        // A built-in without a pattern may still have Forma's filmed reference; its page says for sure.
        return <LiftCard key={e.key} exerciseKey={e.key} title={e.title} thumb={e.thumbnailUrl} profile={j.profile} reference={j.reference} ready={!e.custom || !!j.own || !!j.ai} />;
      })}
      <button className="card lift-card add" onClick={() => go("add")}>
        <span className="thumb plus">+</span>
        <span><b>Add an exercise</b><span className="muted">Any Hevy exercise, judged against a reference clip of your best form</span></span>
      </button>
    </section>
  );
}

function LiftCard(p: { exerciseKey: string; title: string; thumb: string | null; profile: Profile | null; reference: Reference | null; ready: boolean }) {
  const { token } = useSession();
  const checks = useQuery(api.analyses.list, token ? { sessionToken: token, lift: p.exerciseKey } : "skip");
  const last = checks?.[0];
  const finding = last && last.breakdownRep !== null ? last.reps[last.breakdownRep].findings[0] : null;
  const line = !p.ready
    ? "Record a reference to start"
    : !last
      ? "No checks yet"
      : `${formatDate(last._creationTime)} · ${finding ? `rep ${last.breakdownRep! + 1}: ${faultText(p.profile, finding, { reference: p.reference, values: last.reps[last.breakdownRep!].values })}` : "no breakdown"}`;
  return (
    <button className="card lift-card" onClick={() => go(`lift/${p.exerciseKey}`)}>
      {p.thumb ? <img src={p.thumb} alt="" width={64} height={64} /> : <span className="thumb" />}
      <span>
        <b>{p.title}</b>
        <span className="muted">{line}</span>
      </span>
    </button>
  );
}

