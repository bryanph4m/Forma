import { useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { isLift } from "../../convex/shared";
import { referenceJoints } from "../analysis/analyze";
import { cameraCheck, detectView } from "../analysis/camera";
import { buildReference } from "../analysis/generic";
import { buildTrack, type View } from "../analysis/track";
import { useExercise } from "../exercise";
import { runPose, type PoseRun } from "../pose";
import { go, message, useSession } from "../session";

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
  const [progress, setProgress] = useState<{ done: number; total: number }>();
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

  const built = useMemo(() => {
    if (!run) return null;
    const reference = buildReference(buildTrack(run, undefined, view));
    const camera = cameraCheck(run, { view, joints: "error" in reference ? [] : referenceJoints(reference) });
    return { reference, camera };
  }, [run, view]);

  if (isLift(exerciseKey)) return <p className="card">Squat, bench and deadlift use Forma's expert rules, so they don't need a reference.</p>;
  if (ex === undefined) return <p className="card muted">Loading…</p>;
  if (ex === null) return <p className="card">This exercise isn't in your list. <a href="#/add">Add it</a></p>;

  async function process() {
    setError(undefined);
    try {
      const r = await runPose(video.current!, { clip: file!.name, model: "lite", delegate: "CPU", fps: 15 }, (done, total) => setProgress({ done, total }));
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
  return (
    <section className="card">
      <h2>{ex.custom ? "Reference" : "Your own reference"} for {ex.title}</h2>
      <p>
        Film 2 to 5 reps of your best form, from the side or the front, whole body in frame. Forma learns your joint angles
        through each rep and judges later sets against them. The video stays on this phone; only the angle curves are saved.
      </p>
      {!ex.custom && (
        <p className="muted">
          {ex.source === "yours" ? "This replaces your current reference." : "Optional: Forma already has a reference for this exercise. Yours replaces it for your checks only, and you can go back to Forma's at any time."}
        </p>
      )}
      <input type="file" accept="video/*" disabled={!!progress} onChange={(e) => setFile(e.target.files?.[0])} />
      {url && <div className="stage"><video ref={video} src={url} playsInline muted preload="auto" controls={!progress} /></div>}
      {url && !progress && !run && <div className="row"><button onClick={process}>Analyze reference</button></div>}
      {progress && <div><progress value={progress.done} max={progress.total} /><p className="muted">Frame {progress.done} of {progress.total}</p></div>}

      {run && built && (
        <>
          <p>
            {detected ? <>Filmed from the <b>{detected}</b>, as far as Forma can tell.</> : <>Forma couldn't tell which view this is. Pick one:</>}
          </p>
          <div className="row">
            {(["side", "front"] as const).map((v) => (
              <button key={v} className={view === v ? "" : "secondary"} aria-pressed={view === v} onClick={() => setView(v)}>{v} view</button>
            ))}
          </div>
          {"error" in built.reference && <p className="error">{built.reference.error}</p>}
          {!built.camera.ok && (
            <ul className="problems">{built.camera.problems.map((p) => <li key={p.code + p.message}>{p.message}</li>)}</ul>
          )}
          {ref && built.camera.ok && (
            <>
              <p>Found <b>{ref.reps} reps</b>. Each later rep may differ from these by:</p>
              <ul>{ref.angles.map((a) => <li key={a.id}>{a.label}: ±{Math.round(a.tolerance)}°</li>)}</ul>
              <button onClick={async () => {
                try {
                  await save({ sessionToken: token!, key: exerciseKey, reference: ref });
                  go(`lift/${exerciseKey}`);
                } catch (e) { setError(message(e)); }
              }}>{ex.hasOwn ? "Replace my reference" : "Save as my reference"}</button>
              {admin && !ex.custom && ex.templateId && (
                <button className="secondary" onClick={async () => {
                  try {
                    await saveBuiltin({ sessionToken: token!, templateId: ex.templateId!, reference: ref });
                    go(`lift/${exerciseKey}`);
                  } catch (e) { setError(message(e)); }
                }}>Save as Forma's reference for everyone</button>
              )}
            </>
          )}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
