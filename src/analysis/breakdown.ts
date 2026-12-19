// Pipeline step 8: the breakdown rule, the same for every lift.
// A rep fails if a metric crosses its limit, or drifts past its tolerance compared
// with the baseline rep. The first failing rep is the breakdown rep. Reps under
// MIN_CONFIDENCE are "can't assess", never a pass.

export const MIN_CONFIDENCE = 0.8;

export type Rule = {
  metric: string;
  min?: number; // fail below
  max?: number; // fail above
  /** Allowed change vs the baseline rep: +8 fails on an increase over 8, −10 fails on a drop over 10. */
  drift?: number;
  /** Missed its validation target: hidden and not judged unless asked. */
  experimental?: boolean;
};

export type RepInput = { confidence: number; values: Record<string, number | null> };

export type Finding = {
  metric: string;
  value: number;
  reason: "limit" | "drift";
  bound: number; // the limit, or baseline + drift
  baseline: number | null;
  baselineRep: number | null; // index into reps
};

export type RepStatus = "pass" | "fail" | "cant_assess";
export type RepResult = { status: RepStatus; findings: Finding[] };

export function assess(reps: RepInput[], rules: Rule[], { includeExperimental = false } = {}) {
  const active = rules.filter((r) => includeExperimental || !r.experimental);

  // Baseline per metric: rep 1 when it can be assessed, otherwise the first rep that can.
  // Low-confidence values are never used as a baseline.
  const baselineRep = (metric: string) =>
    reps.findIndex((r) => r.confidence >= MIN_CONFIDENCE && r.values[metric] != null);

  const results: RepResult[] = reps.map((rep) => {
    if (rep.confidence < MIN_CONFIDENCE) return { status: "cant_assess", findings: [] };
    const findings: Finding[] = [];
    let missing = false;
    for (const rule of active) {
      const value = rep.values[rule.metric];
      if (value == null) { missing = true; continue; }
      const b = baselineRep(rule.metric);
      const baseline = b >= 0 ? reps[b].values[rule.metric]! : null;
      const base = { metric: rule.metric, value, baseline, baselineRep: b >= 0 ? b : null };
      if (rule.max !== undefined && value > rule.max) findings.push({ ...base, reason: "limit", bound: rule.max });
      else if (rule.min !== undefined && value < rule.min) findings.push({ ...base, reason: "limit", bound: rule.min });
      else if (rule.drift !== undefined && baseline !== null) {
        const change = value - baseline;
        if (rule.drift >= 0 ? change > rule.drift : change < rule.drift)
          findings.push({ ...base, reason: "drift", bound: baseline + rule.drift });
      }
    }
    // A rep with an unmeasured metric and no failure can't be called a pass.
    return { status: findings.length ? "fail" : missing ? "cant_assess" : "pass", findings };
  });

  const first = results.findIndex((r) => r.status === "fail");
  return { reps: results, breakdownRep: first >= 0 ? first : null };
}
