import type { RepInput, Rule } from "../breakdown";
import { elevation, lean } from "../geometry";
import { IDEAL } from "../ideal";
import type { Rep } from "../segment";
import { seenShare, type Joint, type Track } from "../track";

// Squat (Barbell): side view, camera at hip height, 3 to 4 m away.

export const SQUAT_JOINTS: readonly Joint[] = ["shoulder", "wrist", "hip", "knee", "ankle", "heel", "toe"];
export const SQUAT_CANT_SEE = "This side view can't see knee cave, hip shift or lower-back rounding.";

export const SQUAT_RULES: Rule[] = [
  { metric: "depth", max: 0 }, // thigh vs horizontal at the bottom; ≤ 0° = hip level with or below the knee
  { metric: "torsoLean", min: IDEAL.squat.torsoLeanBottom - 10, max: IDEAL.squat.torsoLeanBottom + 10, drift: 8 },
  { metric: "hipsLead", max: 1.3, drift: 0.3 },
  { metric: "barOverMidfoot", max: 0.15, drift: 0.1 },
  { metric: "heelLift", max: 0.05, experimental: true },
];

/** Share of the ascent (by hip height) that "hips lead out of the hole" looks at. */
const HOLE_SHARE = 0.3;

export function squatMetrics(t: Track, reps: Rep[]): RepInput[] {
  const at = (j: Joint, i: number) => t.pts[j][i];
  const shin = t.lengths.shin;

  return reps.map((r) => {
    const hip = at("hip", r.turn), knee = at("knee", r.turn), shoulder = at("shoulder", r.turn);
    const frames = Array.from({ length: r.end - r.start + 1 }, (_, k) => r.start + k);

    // Hips lead: compare hip and shoulder rise until the hip has covered 30% of its way back up.
    // Measured by height, not time, so a pause at the bottom doesn't distort it.
    let hipsLead: number | null = null;
    const hipTop = at("hip", r.end);
    if (hip && shoulder && hipTop) {
      const target = hip.y + HOLE_SHARE * (hipTop.y - hip.y);
      const k = frames.find((i) => i > r.turn && (at("hip", i)?.y ?? -Infinity) >= target);
      const sh = k !== undefined ? at("shoulder", k) : null;
      if (k !== undefined && sh) {
        const shoulderRise = Math.max(sh.y - shoulder.y, 0.05 * shin); // floor keeps a stalled chest finite
        hipsLead = (at("hip", k)!.y - hip.y) / shoulderRise;
      }
    }

    // Bar over midfoot: most forward wrist position vs midfoot during the rep (facing +x, so forward is positive).
    const offsets = frames.flatMap((i) => {
      const w = at("wrist", i), h = at("heel", i), toe = at("toe", i);
      return w && h && toe ? [(w.x - (h.x + toe.x) / 2) / shin] : [];
    });

    // Heel lift: highest heel during the rep vs where it started.
    const heel0 = at("heel", r.start);
    const heelRise = heel0 ? frames.flatMap((i) => { const h = at("heel", i); return h ? [(h.y - heel0.y) / shin] : []; }) : [];

    const values = {
      depth: hip && knee ? elevation(knee, hip) : null,
      torsoLean: hip && shoulder ? lean(hip, shoulder) : null,
      hipsLead,
      barOverMidfoot: offsets.length === frames.length ? Math.max(...offsets) : null,
      heelLift: heelRise.length ? Math.max(...heelRise) : null,
    } satisfies Record<string, number | null>;
    return { confidence: seenShare(t, SQUAT_JOINTS, r.start, r.end), values };
  });
}
