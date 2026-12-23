import { beforeEach, expect, test, vi } from "vitest";

vi.mock("./session", () => ({ installed: () => true }));
const { removeClip, sweepClips } = await import("./clips");

/** The phone's private file storage (OPFS), in memory: just the calls clips.ts makes. */
function fakeStorage(files: string[] | null) {
  const names = new Set(files ?? []);
  const clips = {
    getFileHandle: async (n: string) => { if (!names.has(n)) throw new DOMException("missing", "NotFoundError"); return {}; },
    removeEntry: async (n: string) => { if (!names.delete(n)) throw new DOMException("missing", "NotFoundError"); },
    keys: async function* () { yield* [...names]; },
  };
  const root = {
    getDirectoryHandle: async (n: string, o?: { create?: boolean }) => {
      if (n === "clips" && (files || o?.create)) return clips;
      throw new DOMException("missing", "NotFoundError");
    },
  };
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => root } });
  return names;
}

beforeEach(() => vi.unstubAllGlobals());

test("removeClip deletes a check's video and landmarks, and nothing else", async () => {
  const names = fakeStorage(["a.video", "a.json", "b.video", "b.json"]);
  await removeClip("a");
  expect([...names]).toEqual(["b.video", "b.json"]);
});

test("the sweep deletes videos whose check is gone and keeps the rest", async () => {
  const names = fakeStorage(["kept.video", "kept.json", "gone.video", "gone.json", "half.json"]);
  const existing = vi.fn(async (ids: string[]) => ids.filter((id) => id === "kept"));
  expect((await sweepClips(existing)).sort()).toEqual(["gone", "half"]);
  expect(existing).toHaveBeenCalledWith(["kept", "gone", "half"]);
  expect([...names]).toEqual(["kept.video", "kept.json"]);
});

test("without a session (null) the sweep deletes nothing", async () => {
  const names = fakeStorage(["a.video", "a.json"]);
  expect(await sweepClips(async () => null)).toEqual([]);
  expect([...names]).toEqual(["a.video", "a.json"]);
});

test("with nothing stored the sweep doesn't ask the server", async () => {
  const existing = vi.fn(async () => []);
  fakeStorage(null);
  expect(await sweepClips(existing)).toEqual([]);
  fakeStorage([]);
  expect(await sweepClips(existing)).toEqual([]);
  expect(existing).not.toHaveBeenCalled();
});
