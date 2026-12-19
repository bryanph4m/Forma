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

let fileset: ReturnType<typeof FilesetResolver.forVisionTasks> | undefined;
const landmarkers = new Map<string, Promise<PoseLandmarker>>();
let lastTs = 0; // VIDEO mode needs strictly increasing timestamps, across clips too

function landmarker(model: Model, delegate: Delegate, mode: "VIDEO" | "IMAGE" = "VIDEO", numPoses = 1) {
  const key = [model, delegate, mode, numPoses].join();
  if (!landmarkers.has(key)) {
    fileset ??= FilesetResolver.forVisionTasks("/mediapipe/wasm");
    landmarkers.set(
      key,
      fileset.then((fs) =>
        PoseLandmarker.createFromOptions(fs, {
          baseOptions: { modelAssetPath: `/models/pose_landmarker_${model}.task`, delegate },
          runningMode: mode,
          numPoses,
        }),
      ),
    );
  }
  return landmarkers.get(key)!;
}

function seek(video: HTMLVideoElement, t: number) {
  if (Math.abs(video.currentTime - t) < 1e-4) return Promise.resolve();
  return new Promise<void>((resolve) => {
    video.addEventListener("seeked", () => resolve(), { once: true });
    video.currentTime = t;
  });
}

/**
 * Seeks the video element frame by frame (no dropped frames) and runs pose on what it
 * displays, so coordinates follow the same rotation the user sees.
 */
export async function runPose(
  video: HTMLVideoElement,
  opts: { clip: string; model: Model; delegate: Delegate; fps: number },
  onProgress: (done: number, total: number) => void,
): Promise<PoseRun> {
  if (video.readyState < HTMLMediaElement.HAVE_METADATA)
    await new Promise((r) => video.addEventListener("loadedmetadata", r, { once: true }));
  if (video.duration > MAX_CLIP_S) throw new Error(`Clip is ${Math.round(video.duration)} s. Trim it to ${MAX_CLIP_S} s or less.`);

  // iOS Safari won't paint seeked frames until the video has played once.
  await video.play().catch(() => {});
  video.pause();

  const pose = await landmarker(opts.model, opts.delegate);
  const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const aspect = canvas.width / canvas.height;

  // Camera check: count lifter-sized people on a few frames of the first 2 s (the main pass tracks only one).
  const multi = await landmarker(opts.model, opts.delegate, "IMAGE", 2);
  const started = performance.now(); // after model loading, but counting the camera-check frames
  let people = 0;
  for (let t = 0; t < Math.min(CHECK_S, video.duration); t += CHECK_S / 4) {
    await seek(video, t);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const found = multi.detect(canvas).landmarks.filter((lm) => poseSize(lm, aspect) >= MIN_SIZE).length;
    people = Math.max(people, found);
  }

  const total = Math.floor(video.duration * opts.fps);
  const frames: PoseRun["frames"] = [];
  for (let i = 0; i < total; i++) {
    await seek(video, i / opts.fps);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    lastTs += Math.round(1000 / opts.fps);
    const lm = pose.detectForVideo(canvas, lastTs).landmarks[0];
    frames.push(lm ? lm.flatMap((p) => [p.x, p.y, p.z, p.visibility ?? 0].map((n) => +n.toFixed(4))) : null);
    onProgress(i + 1, total);
  }
  await seek(video, 0);
  return { ...opts, width: canvas.width, height: canvas.height, ms: Math.round(performance.now() - started), frames, people };
}
