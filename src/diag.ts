import { PoseError, type Step } from "./pose";
import { installed, message } from "./session";

// Support details kept on the phone: the last analysis's steps (Settings › Last analysis) and, with Diagnostics on
// (Settings), the layout numbers and bright debugging colours. Nothing here leaves the phone unless the user copies it.

const LAST = "forma.lastAnalysis";
const DIAG = "forma.diag";

export type AnalysisLog = {
  build: string;
  at: string;
  clip: string;
  tapped: boolean;
  installed: boolean;
  steps: { step: Step; ms: number }[];
  result?: "ok" | { step: Step | "after"; error: string; detail?: string };
};

export const lastAnalysis = (): AnalysisLog | null => {
  try { return JSON.parse(localStorage.getItem(LAST) ?? "null"); } catch { return null; }
};

/** Starts the log for one attempt. It's saved at every step, so a run that hangs still shows the last step it reached. */
export function startLog(file: File, tapped: boolean) {
  const t0 = performance.now();
  const log: AnalysisLog = {
    build: __BUILD__, at: new Date().toISOString(), clip: `${file.type || "?"}, ${(file.size / 1e6).toFixed(1)} MB`,
    tapped, installed: installed(), steps: [],
  };
  const save = () => { try { localStorage.setItem(LAST, JSON.stringify(log)); } catch { /* storage full: skip */ } };
  save();
  return {
    log,
    step(step: Step) {
      if (log.steps.at(-1)?.step !== step) { log.steps.push({ step, ms: Math.round(performance.now() - t0) }); save(); }
    },
    ok() { log.result = "ok"; save(); },
    fail(e: unknown) {
      log.result = e instanceof PoseError ? { step: e.step, error: e.message, detail: e.detail } : { step: "after", error: message(e) };
      save();
    },
  };
}

export const logLines = (l: AnalysisLog) => [
  `${l.at.slice(0, 19).replace("T", " ")} UTC · build ${l.build}`,
  `${l.clip} · ${l.installed ? "Home Screen app" : "Safari tab"} · ${l.tapped ? "started by a tap" : "started by itself"}`,
  ...l.steps.map((s) => `${(s.ms / 1000).toFixed(1).padStart(5)} s  ${s.step}`),
  !l.result ? "(no result: stopped or still running at the last step)"
    : l.result === "ok" ? "finished"
    : `failed at ${l.result.step}: ${l.result.error}${l.result.detail ? ` (${l.result.detail})` : ""}`,
];

const OLD = "forma.oldLayout";
export const diagOn = () => localStorage.getItem(DIAG) === "1";
/** Diagnostics only: the page's pre-fix minimum height (100svh), to compare the two on the same install. */
export const oldLayoutOn = () => diagOn() && localStorage.getItem(OLD) === "1";
export function setDiag(on: boolean, old = false) {
  if (on) localStorage.setItem(DIAG, "1");
  else localStorage.removeItem(DIAG);
  if (on && old) localStorage.setItem(OLD, "1");
  else localStorage.removeItem(OLD);
  applyDiag();
}
/** Bright colours for html, .app and the tab bar, so a strip on screen shows whose it is. */
export function applyDiag() {
  document.documentElement.toggleAttribute("data-diag", diagOn());
  document.documentElement.toggleAttribute("data-old-layout", oldLayoutOn());
}

/** One line of layout numbers, in CSS px. */
export function layoutLine(route: string) {
  const probe = (css: string) => {
    const el = document.createElement("div");
    el.style.cssText = `position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;${css}`;
    document.body.append(el);
    const h = el.getBoundingClientRect().height;
    el.remove();
    return Math.round(h);
  };
  const bar = document.querySelector(".tabbar")?.getBoundingClientRect();
  const app = document.querySelector(".app")?.getBoundingClientRect();
  const vv = window.visualViewport;
  return [
    `${(performance.now() / 1000).toFixed(1)}s #/${route}`,
    `screen ${screen.height} inner ${innerHeight} vv ${vv ? `${Math.round(vv.height)}@${Math.round(vv.offsetTop)}` : "-"} client ${document.documentElement.clientHeight} scrollH ${document.documentElement.scrollHeight} y ${Math.round(scrollY)}`,
    `vh ${probe("height:100vh")} svh ${probe("height:100svh")} dvh ${probe("height:100dvh")} lvh ${probe("height:100lvh")} safe ${probe("height:env(safe-area-inset-top)")}/${probe("height:env(safe-area-inset-bottom)")}`,
    `bar ${bar ? `${Math.round(bar.top)}–${Math.round(bar.bottom)} (${Math.round(bar.height)})` : "none"} app ${app ? Math.round(app.height) : "-"} ${installed() ? "standalone" : "tab"}${oldLayoutOn() ? " OLD LAYOUT" : ""}`,
  ].join("\n");
}
