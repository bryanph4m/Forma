import type { Finding } from "./breakdown";
import { deviationText, type Reference } from "./generic";
import type { Cue, MetricDef, Profile } from "./profile";

// Cue lookup (pipeline step 9): each rule-based fault (expert profile or movement pattern) maps to
// a cue and a filming tip, and expert faults to an accessory; the text lives with each metric.
// Reference comparisons describe the deviation instead. Never injury talk.

export const metricDef = (profile: Profile | null | undefined, id: string): MetricDef | undefined =>
  profile?.metrics.find((m) => m.id === id);
export const cueOf = (profile: Profile | null | undefined, id: string): Cue | undefined => metricDef(profile, id)?.cue;

/** Joint angles read as plain degrees; tilts, changes and deviations carry a sign. */
export function formatMetric(profile: Profile | null | undefined, id: string, v: number) {
  if (id.startsWith("dev:")) return `${v > 0 ? "+" : ""}${Math.round(v)}°`;
  const m = metricDef(profile, id);
  if (!m) return v.toFixed(2);
  if (m.unit !== "°") return `${v.toFixed(2)} ${m.unit}`;
  const signed = m.measure.kind !== "angle" && v > 0;
  return `${signed ? "+" : ""}${v.toFixed(1)}°`;
}

/**
 * The fault in words. Rule faults that can go either way use the word for their direction.
 * Reference deviations need the reference and the rep's values (for where in the rep it happened).
 */
export function faultText(
  profile: Profile | null | undefined,
  f: Finding,
  generic?: { reference?: Reference | null; values?: Record<string, number | null> },
) {
  if (f.metric.startsWith("dev:")) {
    const id = f.metric.slice(4), ref = generic?.reference;
    return ref ? deviationText(ref, id, f.value, generic?.values?.[`at:${id}`] ?? 0.5) : `${id} differs from your reference`;
  }
  const m = metricDef(profile, f.metric);
  if (m && f.reason === "limit" && m.faultHigh && m.faultLow) return f.value > f.bound ? m.faultHigh : m.faultLow;
  const base = m?.cue?.fault ?? m?.label ?? f.metric;
  return f.reason === "drift" ? `${base} (changed vs rep ${f.baselineRep! + 1})` : base;
}
