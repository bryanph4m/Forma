import type { PoseRun } from "./pose";
import { installed } from "./session";

// Videos and their landmarks live only on the phone, in the app's private storage (OPFS),
// keyed by the check's id. They never leave the device.

const DIR = "clips";
type Meta = { name: string; type: string; run: PoseRun };
export type Clip = { video: File; run: PoseRun };

/** This session only: covers Safari before install, and the moments before a write finishes. */
const memory = new Map<string, Clip>();

/** Plan: block saving videos until Forma is on the Home Screen (Safari deletes site storage after 7 days). */
export const canKeep = () => installed() && !!navigator.storage?.getDirectory;

const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true });

async function writeFile(name: string, data: Blob) {
  const handle = await (await dir()).getFileHandle(name, { create: true });
  if ("createWritable" in handle) {
    const w = await handle.createWritable();
    await w.write(data);
    await w.close();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL("./clipWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      worker.terminate();
      if (e.data === "ok") resolve();
      else reject(new Error(e.data));
    };
    worker.postMessage({ dir: DIR, name, data });
  });
}

/** Keeps the video and landmarks. Returns whether they're stored on the phone (false = this session only). */
export async function keepClip(id: string, video: File, run: PoseRun) {
  memory.set(id, { video, run });
  if (!canKeep()) return false;
  const meta: Meta = { name: video.name, type: video.type || "video/quicktime", run };
  await writeFile(`${id}.video`, video);
  await writeFile(`${id}.json`, new Blob([JSON.stringify(meta)], { type: "application/json" }));
  return true;
}

export async function loadClip(id: string): Promise<Clip | null> {
  const m = memory.get(id);
  if (m) return m;
  try {
    const d = await dir();
    const meta: Meta = JSON.parse(await (await (await d.getFileHandle(`${id}.json`)).getFile()).text());
    const raw = await (await d.getFileHandle(`${id}.video`)).getFile();
    return { video: new File([raw], meta.name, { type: meta.type }), run: meta.run };
  } catch {
    return null;
  }
}

export async function removeClip(id: string) {
  memory.delete(id);
  try {
    const d = await dir();
    for (const n of [`${id}.video`, `${id}.json`]) await d.removeEntry(n).catch(() => {});
  } catch { /* no storage: nothing to remove */ }
}

/** Deletes the videos whose check no longer exists, such as those an exercise removed before Dec 23 left behind.
 * `existing` answers which ids still exist, or null when it can't tell (no session); then nothing is deleted.
 * Returns the ids it removed. */
export async function sweepClips(existing: (ids: string[]) => Promise<string[] | null>) {
  let d: FileSystemDirectoryHandle;
  try {
    d = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR);
  } catch {
    return []; // nothing was ever stored
  }
  const ids = new Set<string>();
  for await (const name of d.keys()) {
    const m = /^(.+)\.(video|json)$/.exec(name);
    if (m) ids.add(m[1]);
  }
  if (!ids.size) return [];
  const keep = await existing([...ids]);
  if (!keep) return [];
  const gone = [...ids].filter((id) => !keep.includes(id));
  for (const id of gone) await removeClip(id);
  return gone;
}

/** On disconnect: the checks these videos belong to are gone too. */
export async function clearClips() {
  memory.clear();
  try {
    await (await navigator.storage.getDirectory()).removeEntry(DIR, { recursive: true });
  } catch { /* nothing stored */ }
}

/** Share sheet (Save to Files or Photos), or a download where sharing files isn't supported. */
export async function exportClip(clip: Clip) {
  if (navigator.canShare?.({ files: [clip.video] })) return navigator.share({ files: [clip.video] });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(clip.video);
  a.download = clip.video.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
