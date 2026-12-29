import { useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../convex/_generated/api";

const KEY = "forma.session";
const listeners = new Set<() => void>();

/** Dev only (?mock): a made-up session for the mock data, never the real one; ?mock=signed-out has none. */
const MOCK = import.meta.env.DEV && new URLSearchParams(location.search).has("mock");
export const getToken = () => (MOCK ? (new URLSearchParams(location.search).get("mock") === "signed-out" ? null : "mock") : localStorage.getItem(KEY));
export function setToken(t: string | null) {
  if (t) localStorage.setItem(KEY, t);
  else localStorage.removeItem(KEY);
  listeners.forEach((l) => l());
}

/** The device's session token and the connected Hevy account (undefined while loading, null when not connected). */
export function useSession() {
  const [token, set] = useState(getToken);
  useEffect(() => {
    const l = () => set(getToken());
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  const me = useQuery(api.auth.me, token ? { sessionToken: token } : "skip");
  return { token, me: token ? me : null };
}

/** Hash routes, so the iPhone back gesture works in the Home Screen app. */
export function useRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const l = () => setHash(location.hash);
    addEventListener("hashchange", l);
    return () => removeEventListener("hashchange", l);
  }, []);
  return hash.replace(/^#\/?/, "").split("/").filter(Boolean);
}

export const go = (path: string) => (location.hash = `#/${path}`);

export const message = (e: unknown) =>
  (e as { data?: unknown }).data ? String((e as { data: unknown }).data) : e instanceof Error ? e.message : String(e);

/** Running from the Home Screen, where Safari's 7-day storage deletion doesn't apply. */
export const installed = () =>
  matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export const formatDate =(iso: string | number) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
