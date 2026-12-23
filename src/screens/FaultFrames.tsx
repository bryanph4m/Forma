import { PoseLandmarker } from "@mediapipe/tasks-vision";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Judge } from "../analysis/analyze";
import type { Finding } from "../analysis/breakdown";
import { deviation, faultFrame, type Drawing } from "../analysis/deviation";
import { landmarksAt } from "../analysis/replay";
import type { Rep } from "../analysis/segment";
import type { Pt, Track } from "../analysis/track";
import type { PoseRun } from "../pose";

// The result screen's frames: a still from the lifter's own video at the moment form went wrong, with the
// deviation drawn on it. Swipe between faults; tap to play that rep in slow motion with the same overlay.

export type Slide = { rep: number; finding?: Finding; values?: Record<string, number | null> };
type Props = {
  /** null: no video (the dev gallery), drawn on black with a faint skeleton for context. */
  video: File | null;
  run: Pick<PoseRun, "fps" | "frames">;
  track: Track;
  reps: Rep[];
  judge: Judge;
  slides: Slide[];
  index: number;
  onIndex: (i: number) => void;
};

const RED = "#ff453a", GREEN = "#30d158";
const MAX_SIDE = 720;
const SLOW = 0.25;
const NEAR = 3; // samples either side of the fault frame where the target shows during playback

export function FaultFrames({ video, run, track, reps, judge, slides, index, onIndex }: Props) {
  const url = useMemo(() => (video ? URL.createObjectURL(video) : null), [video]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const strip = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState<number | null>(null);

  // What each slide shows: its frame and drawing, worked out once.
  const shown = useMemo(() => slides.map((s) => {
    const r = reps[s.rep];
    if (!r) return { frame: 0, drawing: null, rep: null };
    if (!s.finding) return { frame: r.turn, drawing: null, rep: r };
    const d = deviation(track, r, judge, s.finding, s.values ?? {});
    return { frame: d?.frame ?? faultFrame(track, r, judge, s.finding, s.values ?? {}) ?? r.turn, drawing: d, rep: r };
  }), [slides, reps, track, judge]);

  const stills = useStills(url, shown.map((s) => s.frame / run.fps));

  return (
    <div className="frames">
      <div className="frame-strip" ref={strip} onScroll={(e) => {
        const el = e.currentTarget;
        const i = Math.round(el.scrollLeft / el.clientWidth);
        if (i !== index) { onIndex(i); setPlaying(null); }
      }}>
        {shown.map((s, i) => (
          <div className="frame" key={i}>
            {playing === i && url && s.rep
              ? <SlowRep url={url} run={run} track={track} rep={s.rep} judge={judge} slide={slides[i]} faultAt={s.frame} onDone={() => setPlaying(null)} />
              : (
                <button className="still" disabled={!url || !s.rep} onClick={() => setPlaying(i)}
                  aria-label={`Rep ${slides[i].rep + 1}${s.drawing ? ", your position in red, the target in green" : ""}. ${url ? "Tap to play it in slow motion." : ""}`}>
                  <Still image={stills?.[i] ?? null} run={run} frame={s.frame} drawing={s.drawing} />
                  {url && s.rep && <span className="play" aria-hidden>▶</span>}
                </button>
              )}
          </div>
        ))}
      </div>
      {slides.length > 1 && (
        <div className="dots" role="tablist" aria-label="Faults">
          {slides.map((_, i) => (
            <button key={i} role="tab" aria-selected={i === index} aria-label={`Fault ${i + 1} of ${slides.length}`}
              onClick={() => strip.current?.scrollTo({ left: i * strip.current.clientWidth, behavior: "smooth" })}>
              <span />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Seeks a hidden video to each time and keeps a copy of the picture. undefined while loading. */
function useStills(url: string | null, times: number[]) {
  const [stills, setStills] = useState<(HTMLCanvasElement | null)[]>();
  const key = times.join();
  useEffect(() => {
    if (!url) return setStills(times.map(() => null));
    let cancelled = false;
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = url;
    const seek = (t: number) => new Promise<void>((resolve) => {
      if (Math.abs(v.currentTime - t) < 1e-4) return resolve();
      v.addEventListener("seeked", () => resolve(), { once: true });
      v.currentTime = t;
    });
    (async () => {
      if (v.readyState < 1) await new Promise((r) => v.addEventListener("loadedmetadata", r, { once: true }));
      await v.play().catch(() => {}); // iOS Safari won't paint seeked frames until the video has played once
      v.pause();
      const scale = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight));
      const out: HTMLCanvasElement[] = [];
      for (const t of times) {
        await seek(Math.min(t, v.duration || t));
        const c = document.createElement("canvas");
        c.width = Math.round(v.videoWidth * scale);
        c.height = Math.round(v.videoHeight * scale);
        c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
        out.push(c);
      }
      if (!cancelled) setStills(out);
    })().catch(() => { if (!cancelled) setStills(times.map(() => null)); });
    return () => { cancelled = true; v.removeAttribute("src"); v.load(); };
  }, [url, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return stills;
}

function Still({ image, run, frame, drawing }: { image: HTMLCanvasElement | null; run: Props["run"]; frame: number; drawing: Drawing | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = canvas.current!;
    const ctx = cv.getContext("2d")!;
    if (image) {
      cv.width = image.width;
      cv.height = image.height;
      ctx.drawImage(image, 0, 0);
    } else {
      // No video: a dark frame and a faint skeleton, so the drawing has a body to sit on.
      cv.width = 405;
      cv.height = 720;
      ctx.fillStyle = "#1c1c1e";
      ctx.fillRect(0, 0, cv.width, cv.height);
      const lm = landmarksAt(run.frames, frame);
      if (lm) {
        ctx.strokeStyle = "rgba(255,255,255,0.35)";
        ctx.lineWidth = 3;
        for (const { start, end } of PoseLandmarker.POSE_CONNECTIONS) {
          if (lm[start].visibility < 0.5 || lm[end].visibility < 0.5) continue;
          ctx.beginPath();
          ctx.moveTo(lm[start].x * cv.width, lm[start].y * cv.height);
          ctx.lineTo(lm[end].x * cv.width, lm[end].y * cv.height);
          ctx.stroke();
        }
      }
    }
    if (drawing) paint(ctx, drawing, cv.width, cv.height, true);
  }, [image, run, frame, drawing]);
  return <canvas ref={canvas} />;
}

/** The rep at a quarter speed, looping, with the deviation drawn on every frame. Tap to go back to the still. */
function SlowRep({ url, run, track, rep, judge, slide, faultAt, onDone }: { url: string; run: Props["run"]; track: Track; rep: Rep; judge: Judge; slide: Slide; faultAt: number; onDone: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = video.current!, cv = canvas.current!;
    const ctx = cv.getContext("2d")!;
    const at = (i: number) => (slide.finding ? deviation(track, rep, judge, slide.finding, slide.values ?? {}, i) : null);
    const exact = (i: number) => { const d = at(i); return d && d.frame === i ? d : null; }; // only where the joints were really seen
    const tick = () => {
      if (el.currentTime >= rep.end / run.fps || el.currentTime < rep.start / run.fps - 0.05) el.currentTime = rep.start / run.fps;
      cv.width = el.videoWidth;
      cv.height = el.videoHeight;
      const f = el.currentTime * run.fps, i = Math.floor(f);
      const d0 = exact(i), d1 = exact(i + 1);
      const d = d0 && d1 ? lerp(d0, d1, f - i) : d0;
      if (d) paint(ctx, d, cv.width, cv.height, Math.abs(f - faultAt) <= NEAR);
      handle = el.requestVideoFrameCallback(tick);
    };
    let handle = 0;
    const start = () => {
      el.playbackRate = SLOW;
      el.currentTime = rep.start / run.fps;
      el.play().catch(() => {});
      handle = el.requestVideoFrameCallback(tick);
    };
    if (el.readyState >= 1) start();
    else el.addEventListener("loadedmetadata", start, { once: true });
    return () => el.cancelVideoFrameCallback(handle);
  }, [url, run, track, rep, judge, slide, faultAt]);
  return (
    <button className="still" onClick={onDone} aria-label="Stop the slow-motion replay">
      <span className="stage">
        <video ref={video} src={url} playsInline muted preload="auto" />
        <canvas ref={canvas} />
      </span>
    </button>
  );
}

/** Between two samples: every point moved part of the way (the drawings have the same shape). */
function lerp(a: Drawing, b: Drawing, u: number): Drawing {
  const p = (x: Pt, y: Pt) => ({ x: x.x + (y.x - x.x) * u, y: x.y + (y.y - x.y) * u });
  const lines = (xs: Drawing["you"], ys: Drawing["you"]) => xs.map((l, k) => [p(l[0], ys[k][0]), p(l[1], ys[k][1])] as [Pt, Pt]);
  if (a.you.length !== b.you.length || a.target.length !== b.target.length || a.arrows.length !== b.arrows.length) return a;
  return {
    ...a, you: lines(a.you, b.you), target: lines(a.target, b.target), arrows: lines(a.arrows, b.arrows),
    wedge: a.wedge && b.wedge && [p(a.wedge[0], b.wedge[0]), p(a.wedge[1], b.wedge[1]), p(a.wedge[2], b.wedge[2])],
    youAt: p(a.youAt, b.youAt), targetAt: p(a.targetAt, b.targetAt),
  };
}

/** Red for the lifter, green dashed for the target, a light wedge or arrows between, and labels. No numbers. */
function paint(ctx: CanvasRenderingContext2D, d: Drawing, w: number, h: number, withTarget: boolean) {
  const X = (q: Pt) => [q.x * w, q.y * h] as const;
  const lw = Math.max(3, w / 110);
  ctx.lineCap = "round";
  const line = ([a, b]: [Pt, Pt], color: string, dash: number[] = [], head = false) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(...X(a));
    ctx.lineTo(...X(b));
    ctx.stroke();
    ctx.setLineDash([]);
    if (head) arrowHead(a, b, color);
  };
  const arrowHead = (a: Pt, b: Pt, color: string) => {
    const [x0, y0] = X(a), [x1, y1] = X(b);
    const ang = Math.atan2(y1 - y0, x1 - x0), s = lw * 3;
    if (Math.hypot(x1 - x0, y1 - y0) < s) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - s * Math.cos(ang - 0.45), y1 - s * Math.sin(ang - 0.45));
    ctx.lineTo(x1 - s * Math.cos(ang + 0.45), y1 - s * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fill();
  };

  if (withTarget && d.wedge) {
    const [c, a, b] = d.wedge.map(X);
    const r = 0.6 * Math.hypot(a[0] - c[0], a[1] - c[1]);
    const a0 = Math.atan2(a[1] - c[1], a[0] - c[0]), a1 = Math.atan2(b[1] - c[1], b[0] - c[0]);
    const sweep = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0));
    ctx.fillStyle = "rgba(255,255,255,0.28)";
    ctx.beginPath();
    ctx.moveTo(c[0], c[1]);
    ctx.arc(c[0], c[1], r, a0, a0 + sweep, sweep < 0);
    ctx.closePath();
    ctx.fill();
  }
  if (withTarget) {
    for (const l of d.arrows) line(l, "rgba(255,255,255,0.85)", [lw * 1.5, lw * 1.5], true);
    for (const l of d.target) line(l, GREEN, [lw * 2.2, lw * 1.6]);
  }
  for (const l of d.you) line(l, RED, [], d.kind === "rise");
  if (d.kind === "rotate") {
    const [cx, cy] = X(d.you[0][0]);
    ctx.fillStyle = RED;
    ctx.beginPath();
    ctx.arc(cx, cy, lw * 1.4, 0, 2 * Math.PI);
    ctx.fill();
  }

  // Labels pushed apart along the line between them, so they don't sit on each other.
  const [yx, yy] = X(d.youAt), [tx, ty] = X(d.targetAt);
  let dx = yx - tx, dy = yy - ty;
  const n = Math.hypot(dx, dy) || 1;
  dx /= n; dy /= n;
  const push = Math.max(18, w / 22);
  label("You", yx + dx * push, yy + dy * push, RED, "#fff");
  if (withTarget) label(d.targetLabel, tx - dx * push, ty - dy * push, GREEN, "#000");

  function label(text: string, x: number, y: number, bg: string, fg: string) {
    const size = Math.max(14, Math.round(w / 24));
    ctx.font = `700 ${size}px Figtree, system-ui, sans-serif`;
    const tw = ctx.measureText(text).width, pad = size * 0.4, bw = tw + pad * 2, bh = size * 1.5;
    const bx = Math.min(Math.max(x - bw / 2, 2), w - bw - 2), by = Math.min(Math.max(y - bh / 2, 2), h - bh - 2);
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, bh / 2);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textBaseline = "middle";
    ctx.fillText(text, bx + pad, by + bh / 2);
  }
}
