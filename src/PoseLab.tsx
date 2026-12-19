import { DrawingUtils, PoseLandmarker } from "@mediapipe/tasks-vision";
import { useEffect, useMemo, useRef, useState } from "react";
import { assess } from "./analysis/breakdown";
import { cameraCheck } from "./analysis/camera";
import { coverage, landmarkDiff } from "./analysis/compare";
import { SQUAT_CANT_SEE, SQUAT_JOINTS, squatMetrics, SQUAT_RULES } from "./analysis/metrics/squat";
import { countReps, type Lift } from "./analysis/segment";
import { buildTrack } from "./analysis/track";
import { message } from "./App";
import { runPose, type Delegate, type Model, type PoseRun } from "./pose";

/** Testing readout until the Phase 3 result screen: camera check, reps, and squat rep results. */
function analyze(run: PoseRun, lift: Lift) {
  const track = buildTrack(run);
  const reps = countReps(track, lift);
  const camera = cameraCheck(run, lift === "squat" ? SQUAT_JOINTS : undefined);
  const squat = lift === "squat" ? assess(squatMetrics(track, reps), SQUAT_RULES) : null;
  return { reps, camera, squat };
}

const fmt = (metric: string, v: number) => (metric === "depth" || metric === "torsoLean" ? `${v.toFixed(1)}°` : v.toFixed(2));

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
  const [progress, setProgress] = useState<{ done: number; total: number; started: number }>();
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
    const started = performance.now();
    return runPose(video.current!, { clip: file!.name, model, delegate: d, fps }, (done, total) =>
      setProgress({ done, total, started }),
    );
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
  const eta = progress && progress.done > 0
    ? ((performance.now() - progress.started) / progress.done) * (progress.total - progress.done) / 1000
    : undefined;
  const clipS = run ? run.frames.length / run.fps : 0;
  const cov = run && coverage(run.frames);
  const result = useMemo(() => (run ? analyze(run, lift) : undefined), [run, lift]);

  return (
    <section className="card">
      <h2>Pose check</h2>
      <p className="muted">Pick a side-view clip of 60 s or less. Processing stays on this phone.</p>
      <input type="file" accept="video/*" disabled={busy} onChange={(e) => setFile(e.target.files?.[0])} />

      <div className="row">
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
        <div className="row">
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
            Frame {progress.done} of {progress.total}
            {eta !== undefined && ` · about ${Math.ceil(eta)} s left`}
          </p>
        </div>
      )}

      {run && cov && (
        <dl className="stats">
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
                  <dt>Squat</dt>
                  <dd>
                    {result.squat.reps.map((r, i) => (
                      <div key={i}>
                        Rep {i + 1}: {r.status === "pass" ? "✅ pass" : r.status === "fail" ? "❌" : "❔ can't assess"}
                        {r.findings.map((f) => ` ${f.metric} ${fmt(f.metric, f.value)} (${f.reason === "limit" ? "limit" : "vs rep " + (f.baselineRep! + 1)} ${fmt(f.metric, f.bound)})`).join(";")}
                        {i === result.squat!.breakdownRep && " ← breakdown"}
                      </div>
                    ))}
                    <div className="muted">{SQUAT_CANT_SEE}</div>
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
    </section>
  );
}

function download(run: PoseRun) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(run)], { type: "application/json" }));
  a.download = `${run.clip.replace(/\.[^.]+$/, "")}.${run.model}.${run.delegate}.${run.fps}fps.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
