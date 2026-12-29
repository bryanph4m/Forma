import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import { CHECK_S, MIN_SIZE, poseSize } from "./analysis/camera";

export type Model = "lite" | "full";
export type Delegate = "GPU" | "CPU";
export const LANDMARKS = 33;
export const MAX_CLIP_S = 60;
const MAX_SIDE = 640;

/** One clip's pose output. A frame is 33 × [x, y, z, visibility], or null when no person was found. */
export type PoseRun = {
  clip: string;
  fps: number;
  width: number;
  height: number;
  model: Model;
  delegate: Delegate;
  ms: number;
  frames: (number[] | null)[];
  /** Most people at least MIN_SIZE tall seen in the first 2 s (camera check). Missing in older fixtures. */
  people?: number;
};

/** The steps before and during a run, in order. "model" counts downloaded bytes; "frames" counts frames. */
export type Step = "metadata" | "play" | "frame" | "model" | "people" | "frames";
export type Status = { step: Step; done: number; total: number };

/** A run that stopped: where, in a sentence for the user, and whether a tap on Analyze would let iOS start the video. */
export class PoseError extends Error {
  constructor(readonly step: Step, message: string, readonly needsTap = false, readonly detail?: string) {
    super(message);
  }
}

/** Every wait has a limit, so a run never sits at 0% without saying why. Tests shrink these. */
export const LIMITS = { metadataMs: 10_000, playMs: 5_000, frameMs: 5_000, seekMs: 10_000, stallMs: 30_000, initMs: 60_000 };

const WASM_DIR = "/mediapipe/wasm";
const modelUrl = (m: Model) => `/models/pose_landmarker_${m}.task`;

function within<T>(p: Promise<T>, ms: number, fail: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(fail()), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** Resolves on `event`, rejects on the video's error event or after `ms`. Listeners are removed either way. */
function waitFor(video: HTMLVideoElement, event: string, ms: number, fail: (detail?: string) => Error) {
  const stop = new AbortController();
  const p = new Promise<void>((resolve, reject) => {
    video.addEventListener(event, () => resolve(), { once: true, signal: stop.signal });
    video.addEventListener("error", () => reject(fail(`media error ${video.error?.code ?? "?"}: ${video.error?.message ?? ""}`)), { once: true, signal: stop.signal });
  });
  return within(p, ms, () => fail(`no ${event} after ${ms} ms`)).finally(() => stop.abort());
}

/** A load that failed is forgotten, so Try again starts it fresh instead of reusing the failure. */
function cached<T>(map: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
  let p = map.get(key);
  if (!p) {
    p = make();
    map.set(key, p);
    p.catch(() => map.delete(key));
  }
  return p;
}

const files = new Map<string, Promise<Blob>>();
const landmarkers = new Map<string, Promise<PoseLandmarker>>();
let lastTs = 0; // VIDEO mode needs strictly increasing timestamps, across clips too

/** Downloads a file (from the service worker's cache after the first time), giving up after LIMITS.stallMs without a byte. */
async function download(url: string, onBytes: (n: number) => void): Promise<Blob> {
  const abort = new AbortController();
  let timer = setTimeout(() => abort.abort(), LIMITS.stallMs);
  try {
    const res = await fetch(url, { signal: abort.signal });
    if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
    const reader = res.body.getReader();
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(timer);
      timer = setTimeout(() => abort.abort(), LIMITS.stallMs);
      parts.push(value);
      onBytes(value.length);
    }
    return new Blob(parts);
  } finally {
    clearTimeout(timer);
  }
}

/** Bytes of the wasm and both models, for "Getting ready · 40%". Set in vite.config.ts. */
const BYTES: Record<string, number> = __POSE_BYTES__;

async function landmarker(model: Model, delegate: Delegate, onBytes: (n: number) => void, mode: "VIDEO" | "IMAGE" = "VIDEO", numPoses = 1) {
  return cached(landmarkers, [model, delegate, mode, numPoses].join(), async () => {
    const fail = (e: unknown) => new PoseError("model", "Forma couldn't download what it needs to analyze videos. Check your connection, then try again.", false, String(e));
    const [wasm, bytes] = await Promise.all([
      cached(files, "wasm", () => download(`${WASM_DIR}/vision_wasm_internal.wasm`, onBytes)),
      cached(files, model, () => download(modelUrl(model), onBytes)),
    ]).catch((e) => { throw fail(e); });
    // MediaPipe gets the bytes already here: one download, with progress and a stall limit, instead of its own fetches.
    const fileset = { ...(await FilesetResolver.forVisionTasks(WASM_DIR)), wasmBinaryPath: URL.createObjectURL(new Blob([wasm], { type: "application/wasm" })) };
    const create = PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: new Uint8Array(await bytes.arrayBuffer()), delegate },
      runningMode: mode,
      numPoses,
    });
    return within(create, LIMITS.initMs, () => new Error(`model didn't start in ${LIMITS.initMs} ms`))
      .catch((e) => { throw new PoseError("model", "Forma couldn't start its pose model on this phone. Close other apps, then try again.", false, String(e)); })
      .finally(() => URL.revokeObjectURL(fileset.wasmBinaryPath));
  });
}

/**
 * The landmarker is kept between clips, and in VIDEO mode it starts looking where the last clip's lifter was, so a
 * clip's result depended on the one before it. Changing the running mode rebuilds MediaPipe's graph, without the old track.
 */
async function resetTracking(pose: PoseLandmarker) {
  const reset = pose.setOptions({ runningMode: "IMAGE" }).then(() => pose.setOptions({ runningMode: "VIDEO" }));
  await within(reset, LIMITS.initMs, () => new Error(`tracking didn't reset in ${LIMITS.initMs} ms`))
    .catch((e) => { throw new PoseError("model", "Forma couldn't start its pose model on this phone. Close other apps, then try again.", false, String(e)); });
}

const tapNeeded = (step: Step) => (detail?: string) => new PoseError(step, "Your iPhone needs a tap to open this video.", true, detail);

/**
 * Gets iOS to load and paint the clip: play it muted, wait for a real frame, pause. play() is called before any
 * await, so a tap on Analyze still counts as the user's tap, and so iOS starts loading a file it would otherwise
 * leave alone (it may not load a video until it's played, while the old code waited for loading before playing).
 */
async function ready(video: HTMLVideoElement, on: (s: Status) => void) {
  video.muted = true;
  video.playsInline = true;
  const playing = video.play();
  playing.catch(() => {}); // judged below, after the metadata
  if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
    on({ step: "metadata", done: 0, total: 1 });
    await waitFor(video, "loadedmetadata", LIMITS.metadataMs, (detail) =>
      video.error ? new PoseError("metadata", "This video can't be opened on this phone. Try another one, or film the set in Forma.", false, detail) : tapNeeded("metadata")(detail));
  }
  if (video.duration > MAX_CLIP_S) {
    video.pause();
    throw new PoseError("metadata", `This clip is ${Math.round(video.duration)} s. Trim it to ${MAX_CLIP_S} s or less.`);
  }

  on({ step: "play", done: 0, total: 1 });
  await within(playing, LIMITS.playMs, () => tapNeeded("play")(`play() didn't settle in ${LIMITS.playMs} ms`)).catch((e: unknown) => {
    if (e instanceof PoseError) throw e;
    const name = (e as DOMException)?.name;
    if (name === "NotSupportedError") throw new PoseError("play", "This video can't be played on this phone. Try another one, or film the set in Forma.", false, String(e));
    throw tapNeeded("play")(String(e)); // NotAllowedError: no tap, or Low Power Mode
  });

  on({ step: "frame", done: 0, total: 1 });
  const painted = "requestVideoFrameCallback" in video
    ? within(new Promise<void>((r) => video.requestVideoFrameCallback(() => r())), LIMITS.frameMs, () => tapNeeded("frame")(`no frame in ${LIMITS.frameMs} ms`))
    : waitFor(video, "timeupdate", LIMITS.frameMs, tapNeeded("frame"));
  await painted.finally(() => video.pause());
}

/** True when the video element shows one flat colour: iOS didn't paint it (or the lens was covered). */
function blank(video: HTMLVideoElement) {
  const c = document.createElement("canvas");
  c.width = c.height = 16;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(video, 0, 0, 16, 16);
  const d = ctx.getImageData(0, 0, 16, 16).data;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < d.length; i += 4) {
    const y = d[i] + d[i + 1] + d[i + 2];
    lo = Math.min(lo, y);
    hi = Math.max(hi, y);
  }
  return d[3] === 0 || hi - lo < 12;
}

function seek(video: HTMLVideoElement, t: number, step: Step) {
  if (Math.abs(video.currentTime - t) < 1e-4) return Promise.resolve();
  const done = waitFor(video, "seeked", LIMITS.seekMs, (detail) =>
    new PoseError(step, "This phone stopped reading the video partway through. Try again, or film a shorter set.", false, `seek to ${t.toFixed(2)} s: ${detail}`));
  video.currentTime = t;
  return done;
}

/**
 * Seeks the video element frame by frame (no dropped frames) and runs pose on what it
 * displays, so coordinates follow the same rotation the user sees. Call it straight from a tap
 * where there is one: the first thing it does is play the video, which iOS allows only then.
 */
export async function runPose(
  video: HTMLVideoElement,
  opts: { clip: string; model: Model; delegate: Delegate; fps: number },
  on: (s: Status) => void,
): Promise<PoseRun> {
  await ready(video, on);
  if (blank(video)) {
    await seek(video, video.duration / 2, "frame");
    if (blank(video)) throw new PoseError("frame", "This video looks blank on this phone. Try again, or film the set in Forma.", false, "flat frames at the start and middle");
  }

  const total = BYTES.wasm + BYTES[opts.model];
  let loaded = 0;
  const onBytes = (n: number) => on({ step: "model", done: (loaded += n), total });
  on({ step: "model", done: 0, total });
  const pose = await landmarker(opts.model, opts.delegate, onBytes);
  await resetTracking(pose);
  // Camera check: count lifter-sized people on a few frames of the first 2 s (the main pass tracks only one).
  const multi = await landmarker(opts.model, opts.delegate, onBytes, "IMAGE", 2);

  const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const aspect = canvas.width / canvas.height;

  const started = performance.now(); // after model loading, but counting the camera-check frames
  on({ step: "people", done: 0, total: 1 });
  let people = 0;
  for (let t = 0; t < Math.min(CHECK_S, video.duration); t += CHECK_S / 4) {
    await seek(video, t, "people");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const found = multi.detect(canvas).landmarks.filter((lm) => poseSize(lm, aspect) >= MIN_SIZE).length;
    people = Math.max(people, found);
  }

  const frameCount = Math.floor(video.duration * opts.fps);
  const frames: PoseRun["frames"] = [];
  on({ step: "frames", done: 0, total: frameCount });
  for (let i = 0; i < frameCount; i++) {
    await seek(video, i / opts.fps, "frames");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    lastTs += Math.round(1000 / opts.fps);
    const lm = pose.detectForVideo(canvas, lastTs).landmarks[0];
    frames.push(lm ? lm.flatMap((p) => [p.x, p.y, p.z, p.visibility ?? 0].map((n) => +n.toFixed(4))) : null);
    on({ step: "frames", done: i + 1, total: frameCount });
  }
  await seek(video, 0, "frames").catch(() => {});
  return { ...opts, width: canvas.width, height: canvas.height, ms: Math.round(performance.now() - started), frames, people };
}
