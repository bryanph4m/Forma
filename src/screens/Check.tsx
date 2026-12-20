import { useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { analyze } from "../analysis/analyze";
import type { CameraProblem } from "../analysis/camera";
import { keepClip } from "../clips";
import { useExercise } from "../exercise";
import { runPose } from "../pose";
import { go, installed, message, useSession } from "../session";

/** Pick or film a set, process it on the phone, check the camera setup, save the per-rep results. */
export function Check({ lift }: { lift: string }) {
  const { token } = useSession();
  const ex = useExercise(lift);
  const save = useMutation(api.analyses.save);
  const video = useRef<HTMLVideoElement>(null);
  const [file, setFile] = useState<File>();
  const [url, setUrl] = useState<string>();
  const [progress, setProgress] = useState<{ done: number; total: number; started: number }>();
  const [problems, setProblems] = useState<CameraProblem[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!file) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    setProblems(undefined);
    setError(undefined);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  async function process() {
    setError(undefined);
    setProblems(undefined);
    const started = performance.now();
    try {
      const run = await runPose(video.current!, { clip: file!.name, model: "lite", delegate: "CPU", fps: 15 }, (done, total) =>
        setProgress({ done, total, started }),
      );
      const a = analyze(run, { profile: ex?.profile ?? null, reference: ex?.reference ?? null });
      if (!a.camera.ok) return setProblems(a.camera.problems);
      if (!a.reps.length) return setError("No reps found. Film the whole set from the side, starting before the first rep.");
      const id = await save({ sessionToken: token!, lift, clip: file!.name, side: a.track.side, breakdownRep: a.breakdownRep, reps: a.stored });
      // In memory at once, written to the phone's storage in the background: the result never waits on storage.
      void keepClip(id, file!, run).catch(() => {});
      go(`result/${id}`);
    } catch (e) {
      setError(message(e));
    } finally {
      setProgress(undefined);
    }
  }

  const eta = progress && progress.done > 0
    ? ((performance.now() - progress.started) / progress.done) * (progress.total - progress.done) / 1000
    : undefined;

  return (
    <section className="card">
      <h2>Check {ex?.title ?? "…"}</h2>
      {ex && <p className="muted">{ex.setup}</p>}
      <p className="muted">Pick a video of one set (60 s or less) or film one. It's processed on this phone and the video never leaves it.</p>
      {!installed() && (
        <p className="warn">Forma isn't on your Home Screen, so this video won't be kept for replay later. The results are still saved.</p>
      )}
      <input type="file" accept="video/*" disabled={!!progress} onChange={(e) => setFile(e.target.files?.[0])} />
      {url && (
        <div className="stage">
          <video ref={video} src={url} playsInline muted preload="auto" controls={!progress} />
        </div>
      )}
      {url && !progress && <div className="row"><button onClick={process}>Analyze</button></div>}
      {progress && (
        <div>
          <progress value={progress.done} max={progress.total} />
          <p className="muted">
            Frame {progress.done} of {progress.total}
            {eta !== undefined && ` · about ${Math.ceil(eta)} s left`}
          </p>
        </div>
      )}
      {problems && (
        <div className="problems">
          <p><b>The camera setup needs a change before Forma can judge this set:</b></p>
          <ul>{problems.map((p) => <li key={p.code + p.message}>{p.message}</li>)}</ul>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
