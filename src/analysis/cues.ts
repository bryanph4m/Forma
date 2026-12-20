import { isLift } from "../../convex/shared";
import type { Finding } from "./breakdown";
import { deviationText, type Reference } from "./generic";
import type { Cue, MetricDef } from "./profile";
import { PROFILES } from "./profiles";

// Cue lookup (pipeline step 9): each expert fault maps to one cue, one accessory and one filming
// tip, kept with each metric in profiles.ts. Generic exercises describe the deviation from the
// user's reference instead. Wording compares with a demo or reference; never injury talk.

export const metricDef = (key: string, id: string): MetricDef | undefined =>
  isLift(key) ? PROFILES[key].metrics.find((m) => m.id === id) : undefined;
export const cueOf = (key: string, id: string): Cue | undefined => metricDef(key, id)?.cue;

/** Joint angles read as plain degrees; tilts, changes and deviations carry a sign. */
export function formatMetric(key: string, id: string, v: number) {
  if (id.startsWith("dev:")) return `${v > 0 ? "+" : ""}${Math.round(v)}°`;
  const m = metricDef(key, id);
  if (!m) return v.toFixed(2);
  if (m.unit !== "°") return `${v.toFixed(2)} ${m.unit}`;
  const signed = m.measure.kind !== "angle" && v > 0;
  return `${signed ? "+" : ""}${v.toFixed(1)}°`;
}

/**
 * The fault in words. Expert faults that can go either way use the word for their direction.
 * Generic deviations need the reference and the rep's values (for where in the rep it happened).
 */
export function faultText(key: string, f: Finding, generic?: { reference?: Reference | null; values?: Record<string, number | null> }) {
  if (f.metric.startsWith("dev:")) {
    const id = f.metric.slice(4), ref = generic?.reference;
    return ref ? deviationText(ref, id, f.value, generic?.values?.[`at:${id}`] ?? 0.5) : `${id} differs from your reference`;
  }
  const m = metricDef(key, f.metric);
  if (m && f.reason === "limit" && m.faultHigh && m.faultLow) return f.value > f.bound ? m.faultHigh : m.faultLow;
  const base = m?.cue?.fault ?? m?.label ?? f.metric;
  return f.reason === "drift" ? `${base} (changed vs rep ${f.baselineRep! + 1})` : base;
}
