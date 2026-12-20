// Writes a file into the app's private storage (OPFS) on iOS before Safari 26, where
// createWritable() doesn't exist and sync access handles only work inside a worker.

const post = (m: string) => (self as unknown as { postMessage(m: string): void }).postMessage(m);
const CHUNK = 4 << 20;

/** Worker-only API, missing from the DOM type library this project compiles against. */
type SyncAccess = {
  truncate(size: number): void;
  write(data: Uint8Array, opts: { at: number }): number;
  flush(): void;
  close(): void;
};
type WorkerFileHandle = FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncAccess> };

self.onmessage = async (e: MessageEvent<{ dir: string; name: string; data: Blob }>) => {
  const { dir, name, data } = e.data;
  try {
    const root = await navigator.storage.getDirectory();
    const handle = (await (await root.getDirectoryHandle(dir, { create: true })).getFileHandle(name, { create: true })) as WorkerFileHandle;
    const access = await handle.createSyncAccessHandle();
    access.truncate(0);
    for (let at = 0; at < data.size; at += CHUNK) access.write(new Uint8Array(await data.slice(at, at + CHUNK).arrayBuffer()), { at });
    access.flush();
    access.close();
    post("ok");
  } catch (err) {
    post(String(err));
  }
};
