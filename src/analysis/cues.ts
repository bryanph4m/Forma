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
  if (f.reason === "drift") return driftText(m, f);
  if (m && m.faultHigh && m.faultLow) return f.value > f.bound ? m.faultHigh : m.faultLow;
  return m?.cue?.fault ?? m?.label ?? f.metric;
}

/**
 * A rep inside the limit that changed from the baseline rep. Never the limit's fault text: that rep did
 * reach the limit ("you squat less deep than on rep 1", not "stopped short of parallel").
 */
export function driftText(m: MetricDef | undefined, f: Finding) {
  const rep = `rep ${(f.baselineRep ?? 0) + 1}`;
  return m?.cue?.youDrift ? `${m.cue.youDrift} than on ${rep}` : `${(m?.label ?? f.metric).toLowerCase()} changed from ${rep}`;
}
