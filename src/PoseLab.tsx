import { Header } from "./ui";
import { DrawingUtils, PoseLandmarker } from "@mediapipe/tasks-vision";
import { useEffect, useMemo, useRef, useState } from "react";
import { analyze as runAnalysis } from "./analysis/analyze";
import { coverage, landmarkDiff } from "./analysis/compare";
import { formatMetric as fmt } from "./analysis/cues";
import { PROFILES } from "./analysis/profiles";
import type { Lift } from "./analysis/segment";
import { runPose, type Delegate, type Model, type PoseRun, type Step } from "./pose";
import { message } from "./session";

/** Testing readout: camera check, reps, and squat rep results, without saving anything. */
function analyze(run: PoseRun, lift: Lift) {
  const a = runAnalysis(run, { profile: PROFILES[lift], reference: null });
  return { reps: a.reps, camera: a.camera, squat: a.stored ? { reps: a.stored, breakdownRep: a.breakdownRep } : null };
}

// Phase 1 gate tool: run pose on a picked clip, time it, eyeball the skeleton,
// compare GPU with CPU, and save the landmarks as a test fixture.

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function PoseLab() {
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [file, setFile] = useState<File>();
  const [url, setUrl] = useState<string>();
  const [model, setModel] = useState<Model>("lite");
  // CPU: 2.2× faster than GPU on iPhone 12 and the reference the spec falls back to (see CLAUDE.md, Gate 1).
  const [delegate, setDelegate] = useState<Delegate>("CPU");
  const [fps, setFps] = useState(15);
  const [lift, setLift] = useState<Lift>("squat");
  const [progress, setProgress] = useState<{ done: number; total: number; started: number; step: Step }>();
  const [run, setRun] = useState<PoseRun>();
  const [diff, setDiff] = useState<ReturnType<typeof landmarkDiff> | "none">();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!file) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    setRun(undefined);
    setDiff(undefined);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  // Draw the nearest sampled frame's skeleton over whatever the video shows.
  useEffect(() => {
    const v = video.current, c = overlay.current;
    if (!run || !v || !c) return;
    const ctx = c.getContext("2d")!;
    const draw = new DrawingUtils(ctx);
    let handle = 0;
    const paint = () => {
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      const f = run.frames[Math.min(run.frames.length - 1, Math.round(v.currentTime * run.fps))];
      if (f) {
        const lm = Array.from({ length: f.length / 4 }, (_, i) => ({ x: f[i * 4], y: f[i * 4 + 1], z: f[i * 4 + 2], visibility: f[i * 4 + 3] }));
        draw.drawConnectors(lm, PoseLandmarker.POSE_CONNECTIONS, { color: "#7cf", lineWidth: 3 });
        draw.drawLandmarks(lm, { color: "#fff", radius: 3 });
      }
    };
    const loop = () => {
      paint();
      handle = v.requestVideoFrameCallback(loop);
    };
    handle = v.requestVideoFrameCallback(loop);
    v.addEventListener("seeked", paint);
    paint();
    return () => {
      v.cancelVideoFrameCallback(handle);
      v.removeEventListener("seeked", paint);
    };
  }, [run]);

  async function process(d: Delegate) {
    let started = performance.now();
    return runPose(video.current!, { clip: file!.name, model, delegate: d, fps }, (s) => {
      if (s.step === "frames" && s.done === 0) started = performance.now();
      setProgress({ done: s.done, total: s.total, started, step: s.step });
    });
  }

  async function go(fn: () => Promise<void>) {
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setProgress(undefined);
    }
  }

  const busy = !!progress;
  const eta = progress?.step === "frames" && progress.done > 0
    ? ((performance.now() - progress.started) / progress.done) * (progress.total - progress.done) / 1000
    : undefined;
  const clipS = run ? run.frames.length / run.fps : 0;
  const cov = run && coverage(run.frames);
  const result = useMemo(() => (run ? analyze(run, lift) : undefined), [run, lift]);

  return (
    <>
    <Header title="Pose lab" back="" />
    <main className="screen">
      <p className="muted">Pick a side-view clip of 60 s or less. Processing stays on this phone.</p>
      <input type="file" accept="video/*" disabled={busy} onChange={(e) => setFile(e.target.files?.[0])} />

      <div className="controls">
        <label>Model <select value={model} disabled={busy} onChange={(e) => setModel(e.target.value as Model)}>
          <option value="lite">lite</option><option value="full">full</option>
        </select></label>
        <label>Delegate <select value={delegate} disabled={busy} onChange={(e) => setDelegate(e.target.value as Delegate)}>
          <option>GPU</option><option>CPU</option>
        </select></label>
        <label>FPS <select value={fps} disabled={busy} onChange={(e) => setFps(+e.target.value)}>
          <option value={15}>15</option><option value={30}>30</option>
        </select></label>
        <label>Lift <select value={lift} onChange={(e) => setLift(e.target.value as Lift)}>
          <option value="squat">squat</option><option value="bench">bench</option><option value="deadlift">deadlift</option>
        </select></label>
      </div>

      {url && (
        <div className="stage">
          <video ref={video} src={url} playsInline muted controls={!busy} preload="auto" />
          <canvas ref={overlay} />
        </div>
      )}

      {url && (
        <div className="controls">
          <button disabled={busy} onClick={() => go(async () => { setDiff(undefined); setRun(await process(delegate)); })}>
            Run pose
          </button>
          <button className="secondary" disabled={busy || !run} title="Runs the clip again on the other delegate"
            onClick={() => go(async () => {
              const other = await process(run!.delegate === "GPU" ? "CPU" : "GPU");
              setDiff(landmarkDiff(run!.frames, other.frames, run!.width, run!.height) ?? "none");
            })}>
            Compare GPU vs CPU
          </button>
        </div>
      )}

      {progress && (
        <div>
          <progress value={progress.done} max={progress.total} />
          <p className="muted">
            {progress.step === "frames" ? `Frame ${progress.done} of ${progress.total}` : progress.step === "model" ? `Loading model (${(progress.done / 1e6).toFixed(1)} MB)` : `Step: ${progress.step}`}
            {eta !== undefined && ` · about ${Math.ceil(eta)} s left`}
          </p>
        </div>
      )}

      {run && cov && (
        <dl className="stack">
          <dt>Time</dt>
          <dd>
            {(run.ms / 1000).toFixed(1)} s for a {clipS.toFixed(1)} s clip ({(run.ms / 1000 / clipS).toFixed(2)}× clip length;
            gate: 30 s clip in ≤ 60 s, so ≤ 2×) {run.ms / 1000 / clipS <= 2 ? "✅" : "❌"}
          </dd>
          <dt>Pose found</dt>
          <dd>{pct(cov.detected)} of {run.frames.length} frames · longest gap {cov.longestGap} frames</dd>
          <dt>Settings</dt>
          <dd>{run.model}, {run.delegate}, {run.fps} fps, {run.width}×{run.height}</dd>
          {result && (
            <>
              <dt>Camera</dt>
              <dd>
                {result.camera.ok ? "Setup looks good ✅" : result.camera.problems.map((p) => <div key={p.code}>❌ {p.message}</div>)}
                {run.people !== undefined && <div className="muted">People in frame: {run.people}</div>}
              </dd>
              <dt>Reps</dt>
              <dd>
                {result.reps.length} found
                {result.reps.length > 0 && <> · concentric {result.reps.map((r) => r.concentricS.toFixed(2)).join(", ")} s</>}
              </dd>
              {result.squat && (
                <>
                  <dt>Form</dt>
                  <dd>
                    {result.squat.reps.map((r, i) => (
                      <div key={i}>
                        Rep {i + 1}: {r.status === "pass" ? "✅ pass" : r.status === "fail" ? "❌" : "❔ can't assess"}
                        {r.findings.map((f) => ` ${f.metric} ${fmt(PROFILES[lift], f.metric, f.value)} (${f.reason === "limit" ? "limit" : "vs rep " + (f.baselineRep! + 1)} ${fmt(PROFILES[lift], f.metric, f.bound)})`).join(";")}
                        {i === result.squat!.breakdownRep && " ← breakdown"}
                      </div>
                    ))}
                    <div className="muted">{PROFILES[lift].cantSee}</div>
                  </dd>
                </>
              )}
            </>
          )}
          {diff && (
            <>
              <dt>GPU vs CPU</dt>
              <dd>
                {diff === "none" ? "no shared visible landmarks" : <>
                  mean {pct(diff.mean)}, p95 {pct(diff.p95)}, max {pct(diff.max)} of frame height
                  (target under 1%) {diff.p95 < 0.01 ? "✅" : "❌ force CPU"}
                </>}
              </dd>
            </>
          )}
        </dl>
      )}

      {run && (
        <button className="secondary" onClick={() => download(run)}>Save landmarks (JSON fixture)</button>
      )}
      {error && <p className="error">{error}</p>}
    </main>
    </>
  );
}

function download(run: PoseRun) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(run)], { type: "application/json" }));
  a.download = `${run.clip.replace(/\.[^.]+$/, "")}.${run.model}.${run.delegate}.${run.fps}fps.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
