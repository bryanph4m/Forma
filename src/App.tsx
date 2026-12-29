import { useConvex, useMutation } from "convex/react";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { api } from "../convex/_generated/api";
import { randomHex, sha256Hex } from "../convex/crypto";
import { sweepClips } from "./clips";
import { diagOn, layoutLine } from "./diag";
import { isExerciseKey } from "./exercise";
import { PoseLab } from "./PoseLab";
import { AddExercise } from "./screens/AddExercise";
import { Check } from "./screens/Check";
import { Exercises, InstallHint } from "./screens/Exercises";
import { LiftPage } from "./screens/Lift";
import { Privacy } from "./screens/Privacy";
import { RecordReference } from "./screens/Reference";
import { Result } from "./screens/Result";
import { Sample } from "./screens/Sample";
import { Settings } from "./screens/Settings";
import { message, setToken, useRoute, useSession } from "./session";
import { Header, INDEPENDENT, RemovalToasts, TabBar, type TabId } from "./ui";

/** Dev only: the result screen in every state with made-up data (#/gallery). Not in production builds. */
const Gallery = import.meta.env.DEV ? lazy(() => import("./screens/Gallery")) : () => null;

export function App() {
  const [screen, arg, ...rest] = useRoute();
  const { me, token } = useSession();
  const convex = useConvex();
  const signedIn = !!me;
  // Once per launch: delete videos left on the phone by checks that no longer exist.
  useEffect(() => {
    if (signedIn && token) sweepClips((ids) => convex.query(api.analyses.existing, { sessionToken: token, ids })).catch(() => {});
  }, [signedIn, token, convex]);

  let body: ReactNode;
  let tab: TabId | null = "exercises";
  if (import.meta.env.DEV && screen === "gallery") body = <Suspense fallback={null}><Gallery n={arg} view={rest[0]} /></Suspense>;
  else if (screen === "lab") { body = <PoseLab />; tab = null; }
  else if (screen === "privacy") { body = <Privacy />; tab = me ? "settings" : null; }
  else if (screen === "sample") { body = <Sample />; tab = null; } // before sign-in: a visitor needs no Hevy account
  else if (me === undefined) { body = <><Header title="Forma" /><main className="screen"><p className="muted">Checking your Hevy connection…</p></main></>; tab = null; }
  else if (!me) { body = <Connect />; tab = null; }
  else if (screen === "settings") { body = <Settings />; tab = "settings"; }
  else if (screen === "check") { body = isExerciseKey(arg) ? <Check lift={arg} /> : <Exercises pick />; tab = "check"; }
  else if (screen === "lift" && isExerciseKey(arg)) body = <LiftPage lift={arg} />;
  else if (screen === "reference" && isExerciseKey(arg)) body = <RecordReference exerciseKey={arg} />;
  else if (screen === "add") body = <AddExercise />;
  else if (screen === "result" && arg) body = <Result id={arg} view={rest[0]} rep={rest[1]} />;
  else body = <Exercises />;

  return (
    <div className={`app${tab ? "" : " no-tabs"}`}>
      {body}
      <RemovalToasts />
      {tab && <TabBar active={tab} />}
      {diagOn() && <LayoutProbe route={[screen, arg].filter(Boolean).join("/")} />}
    </div>
  );
}

const heights: string[] = []; // innerHeight over time since launch: "0.3s 797", "0.9s 844"
/** Diagnostics on: the layout numbers over every screen, measured again on every resize, scroll, focus and tab change. */
function LayoutProbe({ route }: { route: string }) {
  const [text, setText] = useState("");
  useEffect(() => {
    const update = () => {
      const h = `${(performance.now() / 1000).toFixed(1)}s ${innerHeight}`;
      if (heights.at(-1)?.split(" ")[1] !== String(innerHeight)) heights.push(h);
      setText(`${layoutLine(route)}\ninner over time: ${heights.slice(-6).join(" → ")}`);
    };
    update();
    const timers = [300, 1000, 2500].map((ms) => setTimeout(update, ms));
    const events = ["resize", "scroll", "focusin", "focusout", "visibilitychange", "orientationchange"];
    events.forEach((e) => addEventListener(e, update, { passive: true }));
    visualViewport?.addEventListener("resize", update);
    return () => {
      timers.forEach(clearTimeout);
      events.forEach((e) => removeEventListener(e, update));
      visualViewport?.removeEventListener("resize", update);
    };
  }, [route]);
  return <pre className="diag-probe" aria-hidden>{text}</pre>;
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
    <>
      <Header title="Forma" />
      <main className="screen">
        <div className="stack" style={{ justifyItems: "center", textAlign: "center", paddingTop: 24 }}>
          <img src="/icon.svg" alt="" width={72} height={72} style={{ borderRadius: 16 }} />
          <h2 style={{ fontSize: "1.6rem" }}>Forma</h2>
          <p className="muted">Form checks for the sets you log in Hevy.</p>
        </div>
        <button className="block" onClick={connect}>Connect Hevy</button>
        {error && <p className="error">{error}</p>}
        <a className="button secondary block" href="#/sample">Try a sample</a>
        <p className="muted small">No clip or Hevy account needed for the sample.</p>
        <p className="small">Your videos never leave your phone. <a href="#/privacy">What Forma stores</a></p>
        <InstallHint />
        <p className="fine">{INDEPENDENT}</p>
      </main>
    </>
  );
}
