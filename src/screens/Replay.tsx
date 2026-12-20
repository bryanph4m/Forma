import { PoseLandmarker } from "@mediapipe/tasks-vision";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Doc } from "../../convex/_generated/dataModel";
import { analyze } from "../analysis/analyze";
import { formatMetric, metricDef } from "../analysis/cues";
import { angleSet, type Reference } from "../analysis/generic";
import { jointsOf, measurePoints, type PointRef, type Profile } from "../analysis/profile";
import { ghostFrame, landmarksAt, type Landmark } from "../analysis/replay";
import { INDEX } from "../analysis/track";
import { exportClip, type Clip } from "../clips";
import { message } from "../session";

// Result screen video: skeleton over the video, failed joints in red with their value,
// a reference line, rep 1 as a faded ghost, speed, frame step and rep looping.

const VIS = 0.5;
const SKELETON = "#7cf", FAIL = "#ff6b6b", GHOST = "rgba(255,255,255,0.35)", REF = "rgba(255,212,121,0.8)";
const SPEEDS = [0.25, 0.5, 1];

type Props = { lift: string; profile: Profile | null; reference: Reference | null; clip: Clip; stored: Doc<"analyses">["reps"]; sel: number };

export function Replay({ lift, profile, reference, clip, stored, sel }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [speed, setSpeed] = useState(0.5);
  const [loop, setLoop] = useState(true);
  const [ghost, setGhost] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string>();
  const url = useMemo(() => URL.createObjectURL(clip.video), [clip.video]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  const { run } = clip;
  const { track, reps } = useMemo(() => analyze(run, { profile, reference }), [run, profile, reference]); // rep frame ranges, recomputed on the phone

  /** The points behind a failed metric: an expert metric's measure, or a generic angle. */
  const pointsOf = (metric: string): PointRef[] => {
    if (metric.startsWith("dev:")) return angleSet(reference?.view ?? "side").find((a) => a.id === metric.slice(4))?.pts ?? [];
    const m = metricDef(profile, metric);
    return m ? measurePoints(m.measure) : [];
  };
  const rep = reps[sel];
  const idx = INDEX[track.side];

  // Open paused on the selected rep's bottom (the breakdown rep on first open).
  useEffect(() => {
    const el = video.current;
    if (!el || !rep) return;
    const show = () => { el.pause(); el.currentTime = rep.turn / run.fps; };
    if (el.readyState >= 1) show();
    else el.addEventListener("loadedmetadata", show, { once: true });
  }, [rep, run.fps]);

  useEffect(() => { if (video.current) video.current.playbackRate = speed; }, [speed]);

  useEffect(() => {
    const el = video.current, cv = canvas.current;
    if (!el || !cv) return;
    const ctx = cv.getContext("2d")!;
    const failed = stored[sel]?.findings ?? [];

    const paint = () => {
      if (loop && rep && !el.paused && el.currentTime > rep.end / run.fps) el.currentTime = rep.start / run.fps;
      cv.width = el.videoWidth;
      cv.height = el.videoHeight;
      const w = cv.width, h = cv.height, lw = Math.max(2, w / 220);
      const f = el.currentTime * run.fps;
      const lm = landmarksAt(run.frames, f);
      const at = (p: Landmark) => [p.x * w, p.y * h] as const;
      const seen = (p?: Landmark) => !!p && p.visibility >= VIS && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;

      const skeleton = (pts: Landmark[], color: string, width: number) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        for (const { start, end } of PoseLandmarker.POSE_CONNECTIONS) {
          if (!seen(pts[start]) || !seen(pts[end])) continue;
          ctx.beginPath();
          ctx.moveTo(...at(pts[start]));
          ctx.lineTo(...at(pts[end]));
          ctx.stroke();
        }
      };

      // Rep 1 ghost, time-matched to the selected rep.
      if (ghost && rep && reps[0] && sel > 0) {
        const g = landmarksAt(run.frames, ghostFrame(f, rep, reps[0]));
        if (g) skeleton(g, GHOST, lw * 1.5);
      }
      if (!lm) return;

      // Squat reference: a horizontal line at knee height for depth.
      if (lift === "squat" && seen(lm[idx.knee])) {
        ctx.strokeStyle = REF;
        ctx.lineWidth = lw * 0.75;
        ctx.setLineDash([lw * 4, lw * 3]);
        ctx.beginPath();
        ctx.moveTo(0, lm[idx.knee].y * h);
        ctx.lineTo(w, lm[idx.knee].y * h);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      skeleton(lm, SKELETON, lw);

      // Failed metrics on the selected rep, while inside it: joints in red, value beside them.
      if (rep && f >= rep.start && f <= rep.end) {
        ctx.font = `600 ${Math.round(w / 24)}px system-ui`;
        for (const finding of failed) {
          const joints = pointsOf(finding.metric).flatMap((ref) => jointsOf(track, ref))
            .map(([s, j]) => lm[INDEX[s][j]])
            .filter(seen);
          ctx.strokeStyle = ctx.fillStyle = FAIL;
          ctx.lineWidth = lw * 1.6;
          ctx.beginPath();
          joints.forEach((p, i) => (i ? ctx.lineTo(...at(p)) : ctx.moveTo(...at(p))));
          ctx.stroke();
          for (const p of joints) {
            ctx.beginPath();
            ctx.arc(...at(p), lw * 2.5, 0, 2 * Math.PI);
            ctx.fill();
          }
          if (joints[0]) {
            const [x, y] = at(joints[0]);
            const label = formatMetric(profile, finding.metric, finding.value);
            ctx.lineWidth = lw * 1.5;
            ctx.strokeStyle = "rgba(0,0,0,0.7)";
            ctx.strokeText(label, x + lw * 4, y - lw * 3);
            ctx.fillText(label, x + lw * 4, y - lw * 3);
          }
        }
      }
    };

    let handle = 0;
    const tick = () => { paint(); handle = el.requestVideoFrameCallback(tick); };
    handle = el.requestVideoFrameCallback(tick);
    el.addEventListener("seeked", paint);
    el.addEventListener("loadeddata", paint);
    paint();
    return () => {
      el.cancelVideoFrameCallback(handle);
      el.removeEventListener("seeked", paint);
      el.removeEventListener("loadeddata", paint);
    };
  }, [run, reps, rep, sel, stored, ghost, loop, lift, idx, reference, profile]);

  const step = (d: number) => {
    const el = video.current!;
    el.pause();
    el.currentTime = Math.min(el.duration, Math.max(0, el.currentTime + d / run.fps));
  };
  const toggle = () => {
    const el = video.current!;
    if (el.paused) {
      if (loop && rep && (el.currentTime >= rep.end / run.fps - 0.05 || el.currentTime < rep.start / run.fps)) el.currentTime = rep.start / run.fps;
      el.play().catch(() => {});
    } else el.pause();
  };

  return (
    <>
      <div className="stage">
        <video ref={video} src={url} playsInline muted preload="auto"
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
        <canvas ref={canvas} />
      </div>
      <div className="row controls">
        <button onClick={toggle} aria-label={playing ? "Pause" : "Play"}>{playing ? "❚❚" : "▶"}</button>
        <button className="secondary" onClick={() => step(-1)} aria-label="Previous frame">◀ frame</button>
        <button className="secondary" onClick={() => step(1)} aria-label="Next frame">frame ▶</button>
        {SPEEDS.map((s) => (
          <button key={s} className={s === speed ? "" : "secondary"} aria-pressed={s === speed} onClick={() => setSpeed(s)}>{s}×</button>
        ))}
      </div>
      <div className="row controls">
        <label><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> Loop this rep</label>
        <label><input type="checkbox" checked={ghost} disabled={sel === 0} onChange={(e) => setGhost(e.target.checked)} /> Rep 1 ghost</label>
        <button className="secondary" onClick={() => exportClip(clip).catch((e) => {
          if ((e as Error).name !== "AbortError") setError(message(e)); // closing the share sheet isn't an error
        })}>Export video</button>
      </div>
      {error && <p className="error">{error}</p>}
    </>
  );
}
