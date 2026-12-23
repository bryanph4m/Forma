import { useSyncExternalStore } from "react";
import { removeClip } from "./clips";

// Removing an exercise waits UNDO_MS for Undo before anything is deleted. The row is hidden meanwhile. If the app is
// closed or sent to the background first, nothing is deleted. After the server deletes the checks, their videos on
// this phone go too.

export const UNDO_MS = 5000;

export type Removal = { key: string; title: string; checks: number };
type Entry = Removal & { timer?: ReturnType<typeof setTimeout> }; // no timer: deleting now, can't be undone

let entries: Entry[] = [];
const listeners = new Set<() => void>();
const set = (next: Entry[]) => {
  entries = next;
  listeners.forEach((l) => l());
};

/** Hide the exercise now; after UNDO_MS, `commit` deletes it on the server and returns the removed checks' ids. */
export function removeLater(r: Removal, commit: () => Promise<string[] | null | undefined>) {
  if (entries.some((e) => e.key === r.key)) return;
  const timer = setTimeout(async () => {
    set(entries.map((e) => (e.key === r.key ? { ...r } : e)));
    try {
      const ids = (await commit()) ?? [];
      for (const id of ids) await removeClip(id);
    } catch {
      // The server didn't delete it: the row comes back below.
    }
    set(entries.filter((e) => e.key !== r.key)); // gone from the list by now, or back if the delete failed
  }, UNDO_MS);
  set([...entries, { ...r, timer }]);
}

export function undo(key: string) {
  const e = entries.find((x) => x.key === key);
  if (!e?.timer) return;
  clearTimeout(e.timer);
  set(entries.filter((x) => x !== e));
}

/** The app is closing or going to the background: keep everything not yet deleted. */
export function undoAll() {
  entries.filter((e) => e.timer).forEach((e) => undo(e.key));
}
if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") undoAll(); });

const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const snapshot = () => entries;

/** Exercises being removed: hidden from lists. Those with `undoable` still show their toast. */
export function useRemovals() {
  const list = useSyncExternalStore(subscribe, snapshot);
  return { hidden: new Set(list.map((e) => e.key)), undoable: list.filter((e) => e.timer) as Removal[] };
}

export const removedText = (r: Removal) =>
  r.checks ? `${r.title} and ${r.checks} ${r.checks === 1 ? "check" : "checks"} removed` : `${r.title} removed`;
