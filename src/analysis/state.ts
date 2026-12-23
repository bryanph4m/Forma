import { isLift } from "../../convex/shared";
import { VALIDATED } from "./analyze";
import { cantCheck, patternFor } from "./patterns";

/**
 * What judges an exercise:
 * - expert: hand-built rules (squat, bench, deadlift)
 * - yours: the user's own reference clip (required for custom exercises, optional override for built-ins)
 * - forma: a reference Forma filmed for this built-in exercise
 * - pattern: Forma's rule-based movement pattern for this built-in exercise
 * - ai: rules Claude drafted (approved by Forma for a built-in, or the user's own draft)
 * - null: nothing yet (a custom exercise without a reference, or a built-in Forma can't judge)
 */
export type Source = "expert" | "yours" | "forma" | "pattern" | "ai" | null;

/**
 * The one state every exercise shows, in search and on its page:
 * ready (validated on real clips), beta (has rules, not validated yet), record (the user films their own
 * good form first) or cant (Forma can't check it, with the reason).
 */
export type State = { kind: "ready" | "beta" | "record" | "cant"; reason?: string };

export function stateFor(o: { key: string; title: string; custom?: boolean; source: Source }): State {
  if (isLift(o.key)) return { kind: VALIDATED[o.key] ? "ready" : "beta" };
  if (o.source) return { kind: "beta" }; // no pattern or reference is validated on real clips yet
  const why = o.custom ? null : cantCheck(o.title);
  return why ? { kind: "cant", reason: why } : { kind: "record" };
}

/** For a Hevy title in search, before it's added (Forma's filmed references and approved drafts aren't known yet). */
export const stateOfTitle = (title: string, custom = false): State =>
  stateFor({ key: "t:search", title, custom, source: !custom && patternFor(title) ? "pattern" : null });
