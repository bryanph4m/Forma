import { useMutation } from "convex/react";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import { analyze } from "../analysis/analyze";
import { byImportance, type CameraProblem } from "../analysis/camera";
import { keepClip } from "../clips";
import { useExercise } from "../exercise";
import type { PoseRun } from "../pose";
import { go, installed, useSession } from "../session";
import { Guide, Header, More, Thumb, VideoPick } from "../ui";
import { AnalyzeVideo } from "./Analyze";

/** Film or choose a set, process it on the phone, check the camera setup, save the per-rep results. */
export function Check({ lift }: { lift: string }) {
  const { token } = useSession();
  const ex = useExercise(lift);
  const save = useMutation(api.analyses.save);
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<CameraProblem[]>();
  const [error, setError] = useState<string>();

  const pick = (f: File) => { setProblems(undefined); setError(undefined); setFile(f); };

  async function onRun(run: PoseRun) {
    const a = analyze(run, { profile: ex?.profile ?? null, reference: ex?.reference ?? null });
    if (!a.camera.ok) return setProblems(byImportance(a.camera.problems));
    if (!a.reps.length) return setError(ex?.profile?.hold ? "Forma couldn't find the hold. Film from the side with your whole body in frame, and hold for at least 2 seconds." : "No reps found. Film the whole set, starting before the first rep.");
    const id = await save({ sessionToken: token!, lift, clip: run.clip, side: a.track.side, breakdownRep: a.breakdownRep, reps: a.stored });
    // In memory at once, written to the phone's storage in the background: the result never waits on storage.
    void keepClip(id, file!, run).catch(() => {});
    go(`result/${id}`);
  }

  return (
    <>
      <Header title="Check form" back="check" />
      <main className="screen">
        {ex && (
          <div className="ex-head">
            <Thumb url={ex.thumbnailUrl} title={ex.title} large />
            <div className="stack" style={{ gap: 2 }}>
              <b>{ex.title}</b>
              {!file && <span>{ex.setup}</span>}
            </div>
          </div>
        )}
        {!file && ex && <Guide title={ex.title} />}
        {!file && <p className="muted small">One set, 60 s or less.</p>}
        {file && ex && <AnalyzeVideo file={file} onRun={onRun} onBusy={setBusy} />}

        {problems && (
          <div className="problem">
            <b>Change the camera, then film again</b>
            <p>{problems[0].message}</p>
            {problems.length > 1 && <More>{problems.slice(1).map((p) => <p key={p.code + p.message}>{p.message}</p>)}</More>}
          </div>
        )}
        {error && <p className="error">{error}</p>}

        {!busy && <VideoPick onPick={pick} />}
        {!installed() && !busy && <p className="muted small">Videos are kept for replay only once Forma is on your Home Screen.</p>}
      </main>
    </>
  );
}
