import type { Lift } from "../../convex/shared";
import type { Finding } from "./breakdown";
import type { Cue, MetricDef } from "./profile";
import { PROFILES } from "./profiles";

// Cue lookup (pipeline step 9): each fault maps to one cue, one accessory and one filming tip.
// The text lives with each metric in profiles.ts. Wording compares with Hevy's demo form; never injury talk.

export const metricDef = (lift: Lift, id: string): MetricDef | undefined => PROFILES[lift].metrics.find((m) => m.id === id);
export const cueOf = (lift: Lift, id: string): Cue | undefined => metricDef(lift, id)?.cue;

/** Joint angles read as plain degrees; tilts and changes carry a sign. */
export function formatMetric(lift: Lift, id: string, v: number) {
  const m = metricDef(lift, id);
  if (!m) return v.toFixed(2);
  if (m.unit !== "°") return `${v.toFixed(2)} ${m.unit}`;
  const signed = m.measure.kind !== "angle" && v > 0;
  return `${signed ? "+" : ""}${v.toFixed(1)}°`;
}

/** The fault in words. Faults that can go either way use the word for their direction. */
export function faultText(lift: Lift, f: Finding) {
  const m = metricDef(lift, f.metric);
  if (m && f.reason === "limit" && m.faultHigh && m.faultLow) return f.value > f.bound ? m.faultHigh : m.faultLow;
  const base = m?.cue?.fault ?? m?.label ?? f.metric;
  return f.reason === "drift" ? `${base} (changed vs rep ${f.baselineRep! + 1})` : base;
}
