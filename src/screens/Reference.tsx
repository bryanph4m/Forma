import { useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { isLift } from "../../convex/shared";
import { referenceJoints } from "../analysis/analyze";
import { byImportance, cameraCheck, detectView } from "../analysis/camera";
import { buildReference } from "../analysis/generic";
import { buildTrack, type View } from "../analysis/track";
import { useExercise } from "../exercise";
import { runPose, type PoseRun } from "../pose";
import { go, message, useSession } from "../session";
import { Header, More, Progress, Thumb, VideoPick } from "../ui";

/** Record the reference a generic exercise is judged against: 2 to 5 reps of the user's best form. */
export function RecordReference({ exerciseKey }: { exerciseKey: string }) {
  const { token } = useSession();
  const ex = useExercise(exerciseKey);
  const save = useMutation(api.exercises.saveReference);
  const saveBuiltin = useMutation(api.exercises.saveBuiltin);
  const admin = useQuery(api.exercises.amAdmin, token ? { sessionToken: token } : "skip");
  const video = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string>();
  const [file, setFile] = useState<File>();
  const [progress, setProgress] = useState<{ done: number; total: number; started: number }>();
  const [run, setRun] = useState<PoseRun>();
  const [detected, setDetected] = useState<View | null>();
  const [view, setView] = useState<View>("side");
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!file) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    setRun(undefined);
    setError(undefined);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  useEffect(() => { if (url) void process(); }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  const built = useMemo(() => {
    if (!run) return null;
    const reference = buildReference(buildTrack(run, undefined, view));
    const camera = cameraCheck(run, { view, joints: "error" in reference ? [] : referenceJoints(reference) });
    return { reference, camera };
  }, [run, view]);

  const header = <Header title="Reference" back={`lift/${exerciseKey}`} />;
  if (isLift(exerciseKey)) return <>{header}<main className="screen"><p>Squat, bench and deadlift use Forma's expert rules, so they don't need a reference.</p></main></>;
  if (ex === undefined) return <>{header}<main className="screen"><p className="muted">Loading…</p></main></>;
  if (ex === null) return <>{header}<main className="screen"><p>This exercise isn't in your list. <a href="#/add">Add it</a></p></main></>;

  async function process() {
    setError(undefined);
    const started = performance.now();
    setProgress({ done: 0, total: 1, started });
    try {
      const r = await runPose(video.current!, { clip: file!.name, model: "lite", delegate: "CPU", fps: 15 }, (done, total) => setProgress({ done, total, started }));
      const v = detectView(r);
      setDetected(v);
      setView(v ?? "side");
      setRun(r);
    } catch (e) {
      setError(message(e));
    } finally {
      setProgress(undefined);
    }
  }

  const ref = built && !("error" in built.reference) ? built.reference : null;
  const problems = built ? byImportance(built.camera.problems) : [];
  return (
    <>
      {header}
      <main className="screen">
        <div className="ex-head"><Thumb url={ex.thumbnailUrl} title={ex.title} /><b>{ex.title}</b></div>
        <div>
          <p>Film 2 to 5 reps of your best form, whole body in frame.</p>
          <More label="How it works">
            <p>Forma learns your joint angles through each rep and judges later sets against them. Film from the side or the front, and film later sets the same way.</p>
            <p>The video stays on this phone; only the angle curves are saved.</p>
            {!ex.custom && <p>{ex.source === "yours" ? "This replaces your current reference." : "Optional: yours replaces Forma's rules for your checks only, and you can go back at any time."}</p>}
          </More>
        </div>

        {url && <div className="stage"><video ref={video} src={url} playsInline muted preload="auto" style={{ maxHeight: "32svh" }} /></div>}
        {progress && <Progress {...progress} />}

        {run && built && (
          <div className="stack">
            <p>{detected ? <>Filmed from the <b>{detected}</b>, as far as Forma can tell.</> : <>Forma couldn't tell the view. Pick one:</>}</p>
            <div className="segmented" role="group" aria-label="View">
              {(["side", "front"] as const).map((v) => (
                <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>{v === "side" ? "Side" : "Front"}</button>
              ))}
            </div>
            {"error" in built.reference && <p className="error">{built.reference.error}</p>}
            {problems.length > 0 && (
              <div className="problem">
                <b>Change the camera, then film again</b>
                <p>{problems[0].message}</p>
                {problems.length > 1 && <More>{problems.slice(1).map((p) => <p key={p.code + p.message}>{p.message}</p>)}</More>}
              </div>
            )}
            {ref && built.camera.ok && (
              <>
                <p>Found <b>{ref.reps} reps</b>.</p>
                <More label="How far later reps may differ">
                  <ul>{ref.angles.map((a) => <li key={a.id}>{a.label}: ±{Math.round(a.tolerance)}°</li>)}</ul>
                </More>
                <button className="block" onClick={async () => {
                  try {
                    await save({ sessionToken: token!, key: exerciseKey, reference: ref });
                    go(`lift/${exerciseKey}`);
                  } catch (e) { setError(message(e)); }
                }}>{ex.hasOwn ? "Replace my reference" : "Save as my reference"}</button>
                {admin && !ex.custom && ex.templateId && (
                  <button className="secondary block" onClick={async () => {
                    try {
                      await saveBuiltin({ sessionToken: token!, templateId: ex.templateId!, reference: ref });
                      go(`lift/${exerciseKey}`);
                    } catch (e) { setError(message(e)); }
                  }}>Save as Forma's reference for everyone</button>
                )}
              </>
            )}
          </div>
        )}
        {error && <p className="error">{error}</p>}
        {!progress && <VideoPick onPick={setFile} />}
      </main>
    </>
  );
}
