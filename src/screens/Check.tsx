import { useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { analyze } from "../analysis/analyze";
import { byImportance, type CameraProblem } from "../analysis/camera";
import { keepClip } from "../clips";
import { useExercise } from "../exercise";
import { runPose } from "../pose";
import { go, installed, message, useSession } from "../session";
import { CameraDiagram, Header, More, Progress, Thumb, VideoPick } from "../ui";

/** Film or choose a set, process it on the phone, check the camera setup, save the per-rep results. */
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

  // Start as soon as a video is picked: one less tap.
  useEffect(() => { if (url && ex) void process(); }, [url, !!ex]); // eslint-disable-line react-hooks/exhaustive-deps

  async function process() {
    setError(undefined);
    setProblems(undefined);
    const started = performance.now();
    setProgress({ done: 0, total: 1, started });
    try {
      const run = await runPose(video.current!, { clip: file!.name, model: "lite", delegate: "CPU", fps: 15 }, (done, total) =>
        setProgress({ done, total, started }),
      );
      const a = analyze(run, { profile: ex?.profile ?? null, reference: ex?.reference ?? null });
      if (!a.camera.ok) return setProblems(byImportance(a.camera.problems));
      if (!a.reps.length) return setError(ex?.profile?.hold ? "Forma couldn't find the hold. Film from the side with your whole body in frame, and hold for at least 2 seconds." : "No reps found. Film the whole set, starting before the first rep.");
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

  const view = ex?.profile?.view ?? ex?.reference?.view ?? "side";
  const busy = !!progress;
  return (
    <>
      <Header title="Check form" back="check" />
      <main className="screen">
        {ex && (
          <div className="ex-head">
            <Thumb url={ex.thumbnailUrl} title={ex.title} />
            <b>{ex.title}</b>
          </div>
        )}
        {!url && <CameraDiagram view={view} />}
        {!url && (
          <div>
            <p>Film from the {view}, whole body in frame, one set of 60 s or less.</p>
            {ex && <More label="Camera setup">{ex.setup}</More>}
          </div>
        )}
        {url && (
          <div className="stage">
            <video ref={video} src={url} playsInline muted preload="auto" style={{ maxHeight: "32svh" }} />
          </div>
        )}
        {progress && <Progress {...progress} />}
        {busy && <p className="muted small">Processing on this phone. The video never leaves it.</p>}

        {problems && (
          <div className="problem">
            <b>Change the camera, then film again</b>
            <p>{problems[0].message}</p>
            {problems.length > 1 && <More>{problems.slice(1).map((p) => <p key={p.code + p.message}>{p.message}</p>)}</More>}
          </div>
        )}
        {error && <p className="error">{error}</p>}

        {!busy && <VideoPick onPick={setFile} />}
        {!installed() && !busy && <p className="muted small">Videos are kept for replay only once Forma is on your Home Screen.</p>}
      </main>
    </>
  );
}
