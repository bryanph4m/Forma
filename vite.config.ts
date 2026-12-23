import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

// The pose wasm and models (public/, copied by postinstall) are cached on the phone under a name that changes with
// their content, so a new MediaPipe or model replaces the cached copy instead of being served the old one forever.
const POSE_FILES = { wasm: "public/mediapipe/wasm/vision_wasm_internal.wasm", lite: "public/models/pose_landmarker_lite.task", full: "public/models/pose_landmarker_full.task" };
const hash = createHash("sha256");
const bytes: Record<string, number> = {};
for (const [k, f] of Object.entries(POSE_FILES)) {
  const b = readFileSync(f);
  bytes[k] = b.length;
  hash.update(b);
}
const POSE_CACHE = `pose-${hash.digest("hex").slice(0, 10)}`;

// Guide videos (guides/blender/guides.py renders them): slug → short content hash, so the app knows which exercises have
// one and asks for /guides/<slug>.mp4?v=<hash>, a new URL whenever a video is re-rendered.
const GUIDES: Record<string, string> = {};
for (const f of existsSync("public/guides") ? readdirSync("public/guides") : []) {
  if (!f.endsWith(".mp4")) continue;
  const slug = f.slice(0, -4);
  const h = createHash("sha256").update(readFileSync(`public/guides/${f}`));
  if (existsSync(`public/guides/${slug}.jpg`)) h.update(readFileSync(`public/guides/${slug}.jpg`));
  GUIDES[slug] = h.digest("hex").slice(0, 8);
}

export default defineConfig({
  define: {
    // Build stamp in Settings, so a phone test can confirm which version is running.
    __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC"),
    __POSE_BYTES__: JSON.stringify(bytes),
    __POSE_CACHE__: JSON.stringify(POSE_CACHE),
    __GUIDES__: JSON.stringify(GUIDES),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "Forma",
        short_name: "Forma",
        description: "Form checks for the sets you log in Hevy. An independent companion for Hevy users.",
        display: "standalone",
        start_url: "/",
        // A manifest can't follow the phone's light or dark setting; the theme-color meta tags in index.html do, and
        // they win while the app runs. These match the light theme, Forma's default (was #000000 from the old dark-only look).
        background_color: "#ffffff",
        theme_color: "#ffffff",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        // Pose model and wasm are too big to precache; cache them on first use. Only complete 200 responses are kept,
        // and main.tsx deletes caches from older versions.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /^\/(models|mediapipe)\//.test(url.pathname),
            handler: "CacheFirst",
            options: { cacheName: POSE_CACHE, cacheableResponse: { statuses: [200] } },
          },
          {
            // Guide videos: the page fetches each one whole when it opens (Guide in ui.tsx); the video element's range
            // requests are then answered from that copy, offline too. Each URL carries its content hash.
            urlPattern: ({ url }) => url.pathname.startsWith("/guides/"),
            handler: "CacheFirst",
            options: { cacheName: "guides", cacheableResponse: { statuses: [200] }, rangeRequests: true, expiration: { maxEntries: 400 } },
          },
        ],
      },
    }),
  ],
  test: { include: ["src/**/*.test.ts", "convex/**/*.test.ts"] },
});
