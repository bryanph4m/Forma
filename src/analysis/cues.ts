import type { Lift } from "../../convex/shared";
import type { Finding } from "./breakdown";

// Cue library (pipeline step 9): each fault maps to one cue, one accessory exercise and one
// filming tip. Wording compares with Hevy's demo form; never injury talk.
// DRAFT by Claude, Dec 19: Bryan to review. Accessory titles are exact Hevy template titles (checked Dec 19).

export type MetricInfo = { label: string; unit: "°" | "×" | "shins" };
export type Cue = { fault: string; cue: string; accessory: string; filming: string };

export const METRICS: Record<string, MetricInfo> = {
  depth: { label: "Depth (thigh vs horizontal)", unit: "°" },
  torsoLean: { label: "Torso lean", unit: "°" },
  hipsLead: { label: "Hip rise ÷ chest rise", unit: "×" },
  barOverMidfoot: { label: "Bar ahead of midfoot", unit: "shins" },
  heelLift: { label: "Heel lift", unit: "shins" },
};

export const CUES: Record<Lift, Record<string, Cue>> = {
  squat: {
    depth: {
      fault: "Stopped above parallel",
      cue: "Sit down between your heels until your hip crease drops below your knees.",
      accessory: "Box Squat (Barbell)",
      filming: "Film at hip height from exactly side-on. A camera above hip height makes depth look shallower.",
    },
    torsoLean: {
      fault: "Torso lean outside Hevy's demo range",
      cue: "Brace before each rep and keep your chest proud on the way down, so the bar stays over midfoot.",
      accessory: "Front Squat",
      filming: "Put the camera square to your side. An angled camera changes how much lean shows.",
    },
    hipsLead: {
      fault: "Hips rose before the chest",
      cue: "Drive your upper back into the bar out of the bottom, so hips and chest rise together.",
      accessory: "Pause Squat (Barbell)",
      filming: "Keep your whole body in frame through the bottom, so hips and shoulders are both tracked.",
    },
    barOverMidfoot: {
      fault: "Bar drifted in front of midfoot",
      cue: "Keep the bar over the middle of your foot, with weight through the whole foot rather than the toes.",
      accessory: "Goblet Squat",
      filming: "Keep both feet fully in frame. Forma finds midfoot from your heel and toes.",
    },
    heelLift: {
      fault: "Heels lifted",
      cue: "Keep your heels down and push the floor away through your whole foot.",
      accessory: "Goblet Squat",
      filming: "Keep the camera low enough that your feet are clearly in frame.",
    },
  },
  bench: {},
  deadlift: {},
};

const SIGNED = new Set(["depth", "torsoLean"]);

export function formatMetric(metric: string, v: number) {
  const u = METRICS[metric]?.unit ?? "";
  const n = u === "°" ? v.toFixed(1) : v.toFixed(2);
  return u === "°" ? `${SIGNED.has(metric) && v > 0 ? "+" : ""}${n}°` : `${n} ${u}`;
}

/** The fault in words. Torso lean can be off in either direction. */
export function faultText(lift: Lift, f: Finding) {
  if (lift === "squat" && f.metric === "torsoLean" && f.reason === "limit")
    return f.value > f.bound ? "More forward lean than Hevy's demo" : "More upright than Hevy's demo";
  const base = CUES[lift][f.metric]?.fault ?? METRICS[f.metric]?.label ?? f.metric;
  return f.reason === "drift" ? `${base} (changed vs rep ${f.baselineRep! + 1})` : base;
}
