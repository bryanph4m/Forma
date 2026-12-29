import { useEffect, useState } from "react";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { analyze, type Judge } from "../analysis/analyze";
import { patternById } from "../analysis/patterns";
import { summarize } from "../analysis/summary";
import type { ExerciseInfo } from "../exercise";
import type { PoseRun } from "../pose";
import { useSession } from "../session";
import { Header } from "../ui";
import { AnalyzeVideo } from "./Analyze";
import { ResultView } from "./Result";

// #/sample: the real check on a video that ships with Forma, for visitors with no clip and no Hevy account. The result
// lives in memory only: nothing goes to Convex or Hevy.
//
// public/samples/goblet-squat.mp4 is Forma's own goblet squat guide, re-cut: two full reps, then three that turn around
// at frame 34 of 106, before parallel. To rebuild it:
//   ffmpeg -i guides/video/goblet-squat.mp4 -filter_complex "[0:v]split=3[r1][r2][c];
//     [c]select='lte(n,34)+gte(n,72)',setpts=N/30/TB,split=3[r3][r4][r5];
//     [r1][r2][r3][r4][r5]concat=n=5:v=1,format=yuv420p" -r 30 -c:v libx264 -crf 20 -movflags +faststart public/samples/goblet-squat.mp4

const SAMPLE = "/samples/goblet-squat.mp4";
const SQUAT = patternById("squat")!;
const EX: ExerciseInfo = {
  key: "t:sample", title: "Goblet Squat", thumbnailUrl: null, templateId: null, custom: false, source: "pattern",
  profile: SQUAT, reference: null, hasOwn: false, patternName: SQUAT.name, aiApproved: false, setup: SQUAT.setup, cantSee: SQUAT.cantSee, state: { kind: "beta" },
};
const JUDGE: Judge = { profile: SQUAT, reference: null };

export function Sample() {
  const { me } = useSession();
  const [file, setFile] = useState<File>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [run, setRun] = useState<PoseRun>();

  useEffect(() => {
    let gone = false;
    setFailed(false);
    fetch(SAMPLE)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => { if (!gone) setFile(new File([b], "sample-goblet-squat.mp4", { type: "video/mp4" })); })
      .catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, [attempt]);

  if (run && file) return <SampleResult run={run} file={file} connected={!!me} />;
  return (
    <>
      <Header title="Sample check" back="" />
      <main className="screen">
        <p>A goblet squat by Forma's 3D figure. Forma checks it on this device, the same way it checks your own video.</p>
        {file && <AnalyzeVideo file={file} onRun={setRun} onBusy={() => {}} />}
        {!file && !failed && <p className="muted">Loading the sample…</p>}
        {failed && (
          <div className="problem">
            <p>The sample didn't load. Check your connection.</p>
            <button onClick={() => setAttempt(attempt + 1)}>Try again</button>
          </div>
        )}
      </main>
    </>
  );
}

function SampleResult({ run, file, connected }: { run: PoseRun; file: File; connected: boolean }) {
  const [{ again, a, clip }] = useState(() => {
    const again = analyze(run, JUDGE);
    // The stored shape the result screen reads; these ids are never sent anywhere.
    const a: Doc<"analyses"> = {
      _id: "sample" as Id<"analyses">, _creationTime: Date.now(), userId: "sample" as Id<"users">,
      lift: EX.key, clip: run.clip, side: again.track.side, breakdownRep: again.breakdownRep, reps: again.stored,
    };
    return { again, a, clip: { video: file, run } };
  });
  return (
    <ResultView a={a} ex={EX} judge={JUDGE} sum={summarize(a.reps, JUDGE, again.camera.problems)} clip={clip} again={again}
      pinned={() => false} moreHref={null} back="">
      <p className="muted small">This is a sample with a 3D figure. It shows how a check works, not how accurate Forma is on real people. The result isn't saved.</p>
      <a className="button block" href={connected ? "#/check" : "#/"}>{connected ? "Check your own set" : "Connect Hevy to check your own set"}</a>
    </ResultView>
  );
}
