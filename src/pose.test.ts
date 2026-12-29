import { beforeEach, describe, expect, it, vi } from "vitest";

// runPose against a stand-in video element, canvas, fetch and MediaPipe: every way iOS has left it stuck at 0%.

const setOptions = vi.hoisted(() => vi.fn(async (_: { runningMode: string }) => {}));
vi.mock("@mediapipe/tasks-vision", () => ({
  FilesetResolver: { forVisionTasks: async (dir: string) => ({ wasmLoaderPath: `${dir}/vision_wasm_internal.js`, wasmBinaryPath: `${dir}/vision_wasm_internal.wasm` }) },
  PoseLandmarker: {
    createFromOptions: vi.fn(async () => ({
      setOptions,
      detect: () => ({ landmarks: [] }),
      detectForVideo: () => ({ landmarks: [Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.9 }))] }),
    })),
  },
}));

type Opts = { metadata?: boolean; play?: "ok" | "refuse" | "never"; seeks?: boolean; blank?: boolean };
class FakeVideo extends EventTarget {
  readyState = 0;
  duration = 2;
  videoWidth = 640;
  videoHeight = 360;
  muted = false;
  playsInline = false;
  error = null;
  t = 0;
  constructor(readonly o: Opts = {}) { super(); }
  play() {
    if (this.o.metadata !== false) setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event("loadedmetadata")); });
    if (this.o.play === "refuse") return Promise.reject(new DOMException("needs a gesture", "NotAllowedError"));
    if (this.o.play === "never") return new Promise<void>(() => {});
    return new Promise<void>((r) => setTimeout(r, 2));
  }
  pause() {}
  requestVideoFrameCallback(cb: () => void) { setTimeout(cb, 1); return 1; }
  get currentTime() { return this.t; }
  set currentTime(t: number) {
    this.t = t;
    if (this.o.seeks !== false) setTimeout(() => this.dispatchEvent(new Event("seeked")));
  }
}

let blankPixels = false;
const pixels = () => {
  const d = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < d.length; i += 4) { d[i] = blankPixels ? 0 : (i * 7) % 256; d[i + 3] = 255; }
  return d;
};
const canvas = () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData: () => ({ data: pixels() }) }) });

let fetchFails = 0;
const fetchMock = vi.fn(async () => {
  if (fetchFails-- > 0) throw new TypeError("network connection was lost");
  return new Response(new Uint8Array(64));
});

async function load() {
  vi.resetModules(); // fresh caches in pose.ts for every test
  const pose = await import("./pose");
  Object.assign(pose.LIMITS, { metadataMs: 40, playMs: 40, frameMs: 40, seekMs: 40, stallMs: 200, initMs: 200 });
  return pose;
}
const OPTS = { clip: "test.mov", model: "lite" as const, delegate: "CPU" as const, fps: 15 };
const run = async (o: Opts = {}) => {
  const pose = await load();
  const steps: string[] = [];
  const p = pose.runPose(new FakeVideo(o) as unknown as HTMLVideoElement, OPTS, (s) => { if (steps.at(-1) !== s.step) steps.push(s.step); });
  return { p, steps, pose };
};
async function failure(p: Promise<unknown>) {
  const e = await p.then(() => null, (e) => e);
  expect(e).not.toBeNull();
  return e as { step: string; needsTap: boolean; message: string };
}

beforeEach(() => {
  blankPixels = false;
  fetchFails = 0;
  vi.stubGlobal("HTMLMediaElement", { HAVE_METADATA: 1 });
  vi.stubGlobal("document", { createElement: canvas });
  vi.stubGlobal("fetch", fetchMock);
});

describe("runPose", () => {
  it("starts every clip without the last clip's track", async () => {
    setOptions.mockClear();
    const pose = await load();
    for (let clip = 0; clip < 2; clip++) await pose.runPose(new FakeVideo() as unknown as HTMLVideoElement, OPTS, () => {});
    expect(setOptions.mock.calls.map(([o]) => o.runningMode)).toEqual(["IMAGE", "VIDEO", "IMAGE", "VIDEO"]);
  });

  it("runs every step in order and returns one result per frame", async () => {
    const { p, steps } = await run();
    const r = await p;
    expect(steps).toEqual(["metadata", "play", "frame", "model", "people", "frames"]);
    expect(r.frames).toHaveLength(30);
    expect(r.frames[0]).toHaveLength(33 * 4);
  });

  it("asks for a tap when the metadata never arrives", async () => {
    const { p } = await run({ metadata: false, play: "never" });
    expect(await failure(p)).toMatchObject({ step: "metadata", needsTap: true });
  });

  it("asks for a tap when play() is refused (no tap, Low Power Mode)", async () => {
    const { p } = await run({ play: "refuse" });
    expect(await failure(p)).toMatchObject({ step: "play", needsTap: true });
  });

  it("asks for a tap when play() never settles", async () => {
    const { p } = await run({ play: "never" });
    expect(await failure(p)).toMatchObject({ step: "play", needsTap: true });
  });

  it("stops with a sentence when a seek never finishes", async () => {
    const { p } = await run({ seeks: false });
    const e = await failure(p);
    expect(e).toMatchObject({ step: "people", needsTap: false });
    expect(e.message).toMatch(/stopped reading the video/);
  });

  it("doesn't run the model on blank frames", async () => {
    blankPixels = true;
    const { p, steps } = await run();
    expect(await failure(p)).toMatchObject({ step: "frame" });
    expect(steps).not.toContain("model");
  });

  it("forgets a model download that failed, so the next try loads it", async () => {
    fetchFails = 1;
    const { pose, p } = await run();
    expect(await failure(p)).toMatchObject({ step: "model", needsTap: false });
    const calls = fetchMock.mock.calls.length;
    const again = await pose.runPose(new FakeVideo() as unknown as HTMLVideoElement, OPTS, () => {});
    expect(again.frames).toHaveLength(30);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(calls); // fetched again, not the cached failure
  });
});
