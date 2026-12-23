import { z } from "zod";

// Rules Claude drafts for an exercise Forma has no pattern for. A flat, small subset of the
// profile engine (src/analysis/profile.ts), so the model can't express anything the engine
// can't run. src/analysis/patterns.ts turns a checked draft into a Pattern.

const JOINTS = ["shoulder", "elbow", "wrist", "hip", "knee", "ankle", "heel", "toe"] as const;
export const SIDE_POINTS = [...JOINTS, "midfoot"] as const;
export const FRONT_POINTS = [...JOINTS.flatMap((j) => [`L.${j}`, `R.${j}`]), "midHip", "midShoulder"];
const POINT = z.enum([...SIDE_POINTS, ...FRONT_POINTS] as [string, ...string[]]);

export const draftSchema = z.object({
  supported: z.boolean(),
  reason: z.string(),
  name: z.string(),
  view: z.enum(["side", "front"]),
  signal: z.object({
    point: POINT,
    axis: z.enum(["x", "y"]),
    startsAt: z.enum(["top", "bottom"]),
    span: z.array(POINT).nullable(),
  }),
  metrics: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      measure: z.enum(["angle", "lean", "elevation", "rise", "spanRatio"]),
      points: z.array(POINT),
      scale: z.enum(["shin", "upperArm", "torso"]).nullable(),
      read: z.enum(["start", "turn", "end", "repMax", "repMin", "repRange"]),
      min: z.number().nullable(),
      max: z.number().nullable(),
      drift: z.number(),
      fault: z.string(),
      /** Second person, for a rep past min or max: "you don't lower far enough". "" when there's no limit. */
      you: z.string(),
      /** Second person, for a rep that changed from rep 1, read with "than on rep 1" after it: "you stay higher at the bottom". "" when drift is 0. */
      youDrift: z.string(),
      cue: z.string(),
      filming: z.string(),
    }),
  ),
});
export type Draft = z.infer<typeof draftSchema>;

const POINT_COUNT = { angle: 3, lean: 2, elevation: 2, rise: 1, spanRatio: 4 } as const;
const RANGE = { angle: [0, 180], lean: [-90, 90], elevation: [-90, 90], rise: [0, 1], spanRatio: [0, 5] } as const;

/** What's wrong with a supported draft, as messages. Empty = the engine can run it. */
export function checkDraft(d: Draft): string[] {
  const errs: string[] = [];
  const allowed = new Set<string>(d.view === "side" ? SIDE_POINTS : FRONT_POINTS);
  const pointOk = (p: string, where: string) => allowed.has(p) || errs.push(`${where}: ${p} isn't a ${d.view}-view point`);
  if (!d.name.trim() || d.name.length > 40) errs.push("name must be 1 to 40 characters");
  pointOk(d.signal.point, "signal");
  if (d.signal.span) {
    if (d.view !== "front" || d.signal.span.length !== 2) errs.push("signal.span needs the front view and exactly 2 points");
    d.signal.span.forEach((p) => pointOk(p, "signal.span"));
  }
  if (d.metrics.length < 1 || d.metrics.length > 5) errs.push("1 to 5 metrics");
  const ids = new Set<string>();
  for (const m of d.metrics) {
    const at = `metric ${m.id}`;
    if (!/^[a-zA-Z]\w{0,30}$/.test(m.id) || ids.has(m.id)) errs.push(`${at}: id must be unique letters/digits`);
    ids.add(m.id);
    if (m.points.length !== POINT_COUNT[m.measure]) errs.push(`${at}: ${m.measure} takes ${POINT_COUNT[m.measure]} points`);
    m.points.forEach((p) => pointOk(p, at));
    if (m.measure === "spanRatio" && d.view !== "front") errs.push(`${at}: spanRatio needs the front view`);
    if ((m.measure === "rise") !== (m.read === "repMax")) errs.push(`${at}: rise is read with repMax, and only rise is`);
    if (m.measure === "rise" && !m.scale) errs.push(`${at}: rise needs a scale`);
    if (m.min === null && m.max === null && m.drift === 0) errs.push(`${at}: needs a min, a max or a drift`);
    const [lo, hi] = RANGE[m.measure];
    const span = m.read === "repRange" ? [0, hi - lo] : [lo, hi];
    for (const v of [m.min, m.max]) if (v !== null && (v < span[0] || v > span[1])) errs.push(`${at}: limit ${v} is out of range`);
    if (Math.abs(m.drift) > (hi - lo) / 4) errs.push(`${at}: drift ${m.drift} is too large`);
    if (!m.label.trim() || m.label.length > 60) errs.push(`${at}: label must be 1 to 60 characters`);
    for (const s of [m.fault, m.cue, m.filming]) if (!s.trim() || s.length > 200) errs.push(`${at}: texts must be 1 to 200 characters`);
    // Drafts saved before Dec 22 have no phrases (undefined): the result screen falls back to "Main issue: <fault>".
    const phrase = (s: string | undefined, needed: boolean, name: string) => {
      if (needed && !s?.trim()) errs.push(`${at}: ${name} is needed`);
      if (s && (s.length > 120 || !/^(you|your|the)\b/i.test(s) || /\d/.test(s))) errs.push(`${at}: ${name} starts with "you", "your" or "the", has no numbers, at most 120 characters`);
    };
    phrase(m.you, m.min !== null || m.max !== null, "you");
    phrase(m.youDrift, m.drift !== 0, "youDrift");
  }
  return errs;
}
