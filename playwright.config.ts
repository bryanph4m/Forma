import { defineConfig } from "@playwright/test";

// The upload flow in real browsers, against the dev server's made-up data (?mock): pick a file, load it, run pose,
// and end on the camera message or the result screen. WebKit here isn't iOS Safari; it's a second engine, not proof.
export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  use: { baseURL: "http://localhost:5199", viewport: { width: 390, height: 844 }, hasTouch: true },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  webServer: { command: "npm run dev -- --port 5199 --strictPort", url: "http://localhost:5199", reuseExistingServer: true },
});
