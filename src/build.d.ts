/** Build time, set in vite.config.ts. */
declare const __BUILD__: string;
/** Sizes of the pose wasm and models, for download progress. */
declare const __POSE_BYTES__: Record<string, number>;
/** Name of the service worker cache for the pose files; changes with their content. */
declare const __POSE_CACHE__: string;
/** Guide videos in public/guides: slug → content hash. */
declare const __GUIDES__: Record<string, string>;
