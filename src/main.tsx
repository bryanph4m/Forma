import { ConvexProvider, ConvexReactClient } from "convex/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App";
import { startPressFeedback } from "./press";
import "./styles.css";

startPressFeedback();

// Check for a new version whenever the app comes back to the foreground. The installed iOS app
// otherwise keeps running the cached version until a later launch. autoUpdate then reloads into it.
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (!registration) return;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") registration.update().catch(() => {});
    });
  },
});

const start = (convex: ConvexReactClient) =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ConvexProvider client={convex}>
        <App />
      </ConvexProvider>
    </StrictMode>,
  );

// Dev only: ?theme=light|dark overrides the phone's setting; ?mock shows every screen with made-up data.
const params = new URLSearchParams(location.search);
if (import.meta.env.DEV && params.get("theme")) document.documentElement.dataset.theme = params.get("theme")!;
if (import.meta.env.DEV && params.has("mock")) import("./dev/mock").then((m) => start(m.client));
else start(new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string));
