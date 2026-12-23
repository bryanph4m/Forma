import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("./clips", () => ({ removeClip: vi.fn(async () => {}) }));
// useRemovals is a thin hook over useSyncExternalStore: read the store directly, without a renderer.
vi.mock("react", () => ({ useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get() }));
const { removeClip } = await import("./clips");
const { removeLater, undo, undoAll, removedText, useRemovals, UNDO_MS } = await import("./remove");
const hidden = () => [...useRemovals().hidden];
const toasts = () => useRemovals().undoable.map((r) => r.key);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  undoAll();
  vi.clearAllMocks();
  vi.useRealTimers();
});

test("nothing is deleted before 5 seconds, then the server deletes and the videos go", async () => {
  const commit = vi.fn(async () => ["a1", "a2"]);
  removeLater({ key: "t:curl", title: "Bicep Curl", checks: 2 }, commit);
  expect(hidden()).toEqual(["t:curl"]);
  expect(toasts()).toEqual(["t:curl"]);
  await vi.advanceTimersByTimeAsync(UNDO_MS - 1);
  expect(commit).not.toHaveBeenCalled();
  expect(removeClip).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(commit).toHaveBeenCalledOnce();
  expect(vi.mocked(removeClip).mock.calls.map((c) => c[0])).toEqual(["a1", "a2"]);
  expect(hidden()).toEqual([]);
});

test("while the server deletes, the row stays hidden and Undo is gone", async () => {
  let finish!: (ids: string[]) => void;
  removeLater({ key: "t:row", title: "Row", checks: 0 }, () => new Promise((r) => (finish = r)));
  await vi.advanceTimersByTimeAsync(UNDO_MS);
  expect(hidden()).toEqual(["t:row"]);
  expect(toasts()).toEqual([]);
  undo("t:row"); // too late
  finish([]);
  await vi.advanceTimersByTimeAsync(0);
  expect(hidden()).toEqual([]);
});

test("Undo within 5 seconds keeps the exercise", async () => {
  const commit = vi.fn(async () => []);
  removeLater({ key: "squat", title: "Squat (Barbell)", checks: 0 }, commit);
  await vi.advanceTimersByTimeAsync(4000);
  undo("squat");
  expect(hidden()).toEqual([]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(commit).not.toHaveBeenCalled();
});

test("closing the app or sending it to the background keeps the exercise", async () => {
  const commit = vi.fn(async () => []);
  removeLater({ key: "bench", title: "Bench Press (Barbell)", checks: 3 }, commit);
  undoAll(); // what visibilitychange → hidden does
  await vi.advanceTimersByTimeAsync(10_000);
  expect(commit).not.toHaveBeenCalled();
});

test("two removals each wait their own 5 seconds; undoing one keeps only that one", async () => {
  const a = vi.fn(async () => []), b = vi.fn(async () => []);
  removeLater({ key: "t:a", title: "A", checks: 0 }, a);
  await vi.advanceTimersByTimeAsync(2000);
  removeLater({ key: "t:b", title: "B", checks: 0 }, b);
  undo("t:b");
  await vi.advanceTimersByTimeAsync(3000);
  expect(a).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(b).not.toHaveBeenCalled();
});

test("a failed delete deletes no videos and brings the row back", async () => {
  removeLater({ key: "t:x", title: "X", checks: 1 }, async () => { throw new Error("offline"); });
  await vi.advanceTimersByTimeAsync(UNDO_MS);
  expect(removeClip).not.toHaveBeenCalled();
  expect(hidden()).toEqual([]);
});

test("the message counts the checks", () => {
  expect(removedText({ key: "t:c", title: "Bicep Curl", checks: 0 })).toBe("Bicep Curl removed");
  expect(removedText({ key: "t:c", title: "Bicep Curl", checks: 1 })).toBe("Bicep Curl and 1 check removed");
  expect(removedText({ key: "t:c", title: "Bicep Curl", checks: 6 })).toBe("Bicep Curl and 6 checks removed");
});

