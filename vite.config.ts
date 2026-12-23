import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Build stamp in the footer, so a phone test can confirm which version is running.
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC") },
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
        // Pose model and wasm are too big to precache; cache them on first use.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /^\/(models|mediapipe)\//.test(url.pathname),
            handler: "CacheFirst",
            options: { cacheName: "pose-assets" },
          },
        ],
      },
    }),
  ],
  test: { include: ["src/**/*.test.ts", "convex/**/*.test.ts"] },
});
