import type { Measure, MetricDef, PointRef, Profile, Signal } from "./profile";
import type { Draft } from "../../convex/aiRules";
import { measurePoints } from "./profile";
import type { View } from "./track";

// Built-in references for Hevy's official exercises: one rule-based profile per movement pattern.
// Each checks a few lenient, named things (full range of motion, parts that should stay still)
// and drift from rep 1. Hand-written full ideal curves failed a real squat by 30-40 degrees
// (Dec 20), so patterns judge with wide, robust rules instead; references Bryan films replace them
// exercise by exercise. Thresholds are Claude's drafts for Bryan's review; none is validated on
// real clips yet except as noted.

export type Pattern = Profile & { name: string };

const ang = (a: PointRef, b: PointRef, c: PointRef): Measure => ({ kind: "angle", a, b, c });
const ELBOW = ang("shoulder", "elbow", "wrist");
const KNEE = ang("hip", "knee", "ankle");
const HIP = ang("shoulder", "hip", "knee");
const SHOULDER = ang("elbow", "shoulder", "hip"); // ~15 arm at the side, 90 forward, 170 overhead
const TORSO: Measure = { kind: "lean", from: "hip", to: "shoulder" }; // + leaning toward the way you face

type Read = Pick<MetricDef, "at" | "over" | "reduce" | "relative">;
const atTurn: Read = { at: "turn" }, atStart: Read = { at: "start" }, atEnd: Read = { at: "end" };
const repRange: Read = { over: "rep", reduce: "range" }, repMin: Read = { over: "rep", reduce: "min" };

function rule(id: string, label: string, measure: Measure, read: Read, r: MetricDef["rule"], fault: string, cue: string, filming: string, unit: MetricDef["unit"] = "°"): MetricDef {
  return { id, label, unit, measure, ...read, rule: r, cue: { fault, cue, filming } };
}
const riseMax = (from: "rep"): Read => ({ over: from, relative: true, reduce: "max" });
const WRIST_SPAN: Measure = { kind: "spanRatio", a: ["L.wrist", "R.wrist"], b: ["L.shoulder", "R.shoulder"] }; // wrist gap ÷ shoulder width

const SIDE_SETUP = "Film from the side, whole body in frame, camera at about hip height.";
const FRONT_SETUP = "Film from the front, whole body in frame, camera at about chest height.";
const SIDE_CANT_SEE = "This side view can't see movement toward or away from the camera, such as knees caving in or one side working harder.";
const FRONT_CANT_SEE = "This front view can't see movement toward or away from the camera, such as leaning forward or the path of the weight.";

function pattern(id: string, name: string, view: View, signal: Signal, metrics: MetricDef[]): Pattern {
  const needs = [...new Set<PointRef>([...(signal.span ?? [signal.point]), ...metrics.flatMap((m) => measurePoints(m.measure))])];
  return {
    id, name, view, metrics, needs, hevyTitle: "",
    signal: { ...signal, adaptive: true },
    setup: view === "side" ? SIDE_SETUP : FRONT_SETUP,
    cantSee: view === "side" ? SIDE_CANT_SEE : FRONT_CANT_SEE,
  };
}

const sideOn = "Film exactly side-on so the joint angles read true.";

export const PATTERNS: Pattern[] = [
  pattern("squat", "squat", "side", { point: "hip", axis: "y", startsAt: "top" }, [
    { id: "depth", label: "Depth (thigh vs horizontal)", unit: "°", measure: { kind: "elevation", from: "knee", to: "hip" }, at: "turn",
      rule: { max: 5, drift: 8 }, cue: { fault: "Stopped short of parallel", cue: "Sit down until your hips are level with your knees.", filming: "Film at hip height; a high camera makes depth look shallower." } },
    rule("torso", "Torso lean at the bottom", TORSO, atTurn, { max: 55, drift: 10 }, "Leaned forward a lot", "Keep your chest up and brace before each rep.", sideOn),
    rule("standUp", "Knee angle at the top", KNEE, atEnd, { min: 155, drift: -10 }, "Didn't stand all the way up", "Finish each rep standing tall with straight knees.", sideOn),
  ]),
  pattern("hingeTop", "hip hinge", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("hinge", "Torso tilt at the bottom", TORSO, atTurn, { min: 45, drift: -12 }, "Hinged less than a full range", "Push your hips back until your torso tilts well forward.", sideOn),
    rule("knees", "Knee angle at the bottom", KNEE, atTurn, { min: 130, drift: -15 }, "Turned into a squat", "Keep your knees softly bent and move from the hips.", sideOn),
    rule("lockout", "Hip angle at the top", HIP, atEnd, { min: 160, drift: -10 }, "Didn't finish at the hips", "Squeeze your glutes to stand fully tall.", sideOn),
  ]),
  pattern("hingeFloor", "deadlift", "side", { point: "hip", axis: "y", startsAt: "bottom" }, [
    rule("lockoutHip", "Hip angle at lockout", HIP, atTurn, { min: 165, drift: -8 }, "Soft lockout at the hips", "Finish tall with your hips fully through.", sideOn),
    rule("lockoutKnee", "Knee angle at lockout", KNEE, atTurn, { min: 165, drift: -8 }, "Soft lockout at the knees", "Straighten your knees fully at the top.", sideOn),
    { id: "hipsShootUp", label: "Torso tilt gained before the knees", unit: "°", measure: TORSO, over: { untilAbove: ["wrist", "knee"] }, relative: true, reduce: "max",
      rule: { drift: 8 }, cue: { fault: "Hips rose before the chest", cue: "Push the floor away so hips and chest rise together.", filming: sideOn } },
  ]),
  pattern("lunge", "lunge", "side", { point: "hip", axis: "y", startsAt: "top" }, [
    rule("depth", "Knee angle at the bottom", KNEE, atTurn, { max: 110, drift: 15 }, "Didn't lower far enough", "Lower until your front thigh is about level.", sideOn),
    rule("torso", "Torso lean at the bottom", TORSO, atTurn, { max: 30, drift: 10 }, "Leaned forward", "Keep your torso upright as you lower.", sideOn),
  ]),
  pattern("hipThrust", "hip thrust", "side", { point: "hip", axis: "y", startsAt: "bottom" }, [
    rule("lockout", "Hip angle at the top", HIP, atTurn, { min: 160, drift: -10 }, "Didn't reach full hip extension", "Drive your hips up until your body is straight from shoulders to knees.", sideOn),
  ]),
  pattern("horizontalPress", "press", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("depth", "Elbow angle at the bottom", ELBOW, atTurn, { max: 100, drift: 15 }, "Didn't lower far enough", "Lower until your elbows bend to about a right angle or deeper.", "Film level with your shoulder so the elbow shows."),
    rule("lockout", "Elbow angle at the top", ELBOW, atEnd, { min: 155, drift: -10 }, "Soft lockout", "Straighten your arms fully at the top.", "Keep your arm clear of the rack and plates."),
  ]),
  pattern("pressSeated", "seated press", "side", { point: "wrist", axis: "x", startsAt: "top" }, [
    rule("depth", "Elbow angle at the start", ELBOW, atTurn, { max: 100, drift: 15 }, "Short range of motion", "Let the handles come back until your elbows bend to about a right angle.", sideOn),
    rule("lockout", "Elbow angle at full press", ELBOW, atEnd, { min: 155, drift: -10 }, "Soft lockout", "Press until your arms are straight.", sideOn),
  ]),
  pattern("pushUp", "push-up", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("depth", "Elbow angle at the bottom", ELBOW, atTurn, { max: 100, drift: 15 }, "Didn't lower far enough", "Lower until your chest is near the floor.", sideOn),
    rule("lockout", "Elbow angle at the top", ELBOW, atEnd, { min: 155, drift: -10 }, "Soft lockout", "Push until your arms are straight.", sideOn),
    rule("bodyLine", "Lowest hip angle", HIP, repMin, { min: 155, drift: -10 }, "Hips sagged or piked", "Brace so your body stays in one straight line.", "Keep your whole body, feet included, in frame."),
  ]),
  pattern("verticalPress", "overhead press", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("lockout", "Elbow angle overhead", ELBOW, atTurn, { min: 155, drift: -10 }, "Didn't lock out overhead", "Press until your arms are straight overhead.", sideOn),
    rule("layback", "Most backward torso lean", TORSO, repMin, { min: -15, drift: -10 }, "Leaned back to press", "Brace your abs and squeeze your glutes so you stay upright.", sideOn),
  ]),
  pattern("rowBent", "bent-over row", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("pull", "Elbow angle at the top", ELBOW, atTurn, { max: 100, drift: 15 }, "Short pull", "Pull until your elbows pass your torso.", sideOn),
    rule("torsoSwing", "Torso movement during the rep", TORSO, repRange, { max: 20, drift: 10 }, "Body swung to move the weight", "Hold your torso still and pull with your back.", sideOn),
  ]),
  pattern("rowSeated", "seated row", "side", { point: "wrist", axis: "x", startsAt: "top" }, [
    rule("pull", "Elbow angle at full pull", ELBOW, atTurn, { max: 100, drift: 15 }, "Short pull", "Pull the handle all the way to your torso.", sideOn),
    rule("torsoSwing", "Torso movement during the rep", TORSO, repRange, { max: 20, drift: 10 }, "Rocked back to move the weight", "Keep your torso still and pull with your arms and back.", sideOn),
  ]),
  pattern("pulldown", "lat pulldown", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("pull", "Elbow angle at the bottom", ELBOW, atTurn, { max: 100, drift: 15 }, "Short pull", "Pull the bar down to your upper chest.", sideOn),
    rule("torsoSwing", "Torso movement during the rep", TORSO, repRange, { max: 25, drift: 10 }, "Leaned back to move the weight", "Stay tall and pull with your back, not your bodyweight.", sideOn),
  ]),
  pattern("straightArmPulldown", "straight-arm pulldown", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("straightArms", "Most bent elbow angle", ELBOW, repMin, { min: 140, drift: -10 }, "Bent the elbows", "Keep your arms nearly straight and move from the shoulders.", sideOn),
  ]),
  pattern("pullUp", "pull-up", "side", { point: "shoulder", axis: "y", startsAt: "bottom" }, [
    rule("top", "Elbow angle at the top", ELBOW, atTurn, { max: 90, drift: 15 }, "Didn't pull high enough", "Pull until your chin clears the bar.", sideOn),
    rule("hang", "Elbow angle at the bottom", ELBOW, atStart, { min: 150, drift: -10 }, "Didn't start from a full hang", "Lower until your arms are straight before the next rep.", sideOn),
  ]),
  pattern("curl", "curl", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("top", "Elbow angle at the top", ELBOW, atTurn, { max: 75, drift: 15 }, "Didn't curl all the way up", "Curl until your forearm is close to your upper arm.", sideOn),
    rule("bottom", "Elbow angle at the bottom", ELBOW, atStart, { min: 140, drift: -10 }, "Didn't lower all the way", "Lower until your arm is nearly straight.", sideOn),
    rule("elbowDrift", "Upper-arm movement", SHOULDER, repRange, { max: 30, drift: 10 }, "Elbows swung forward", "Pin your elbows at your sides.", sideOn),
    rule("swing", "Torso movement during the rep", TORSO, repRange, { max: 12, drift: 8 }, "Swung the body", "Stand still and let only your forearms move.", sideOn),
  ]),
  pattern("curlSupported", "supported curl", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("top", "Elbow angle at the top", ELBOW, atTurn, { max: 75, drift: 15 }, "Didn't curl all the way up", "Curl until your forearm is close to your upper arm.", sideOn),
    rule("bottom", "Elbow angle at the bottom", ELBOW, atStart, { min: 140, drift: -10 }, "Didn't lower all the way", "Lower until your arm is nearly straight.", sideOn),
  ]),
  pattern("tricepsPushdown", "triceps pushdown", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("lockout", "Elbow angle at the bottom", ELBOW, atTurn, { min: 155, drift: -10 }, "Didn't straighten the arms", "Push down until your elbows lock out.", sideOn),
    rule("elbowDrift", "Upper-arm movement", SHOULDER, repRange, { max: 25, drift: 10 }, "Elbows moved", "Keep your elbows pinned at your sides.", sideOn),
  ]),
  pattern("tricepsOverhead", "triceps extension", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("depth", "Elbow angle at the bottom", ELBOW, atTurn, { max: 95, drift: 15 }, "Short range of motion", "Lower until your elbows bend well past a right angle.", sideOn),
    rule("lockout", "Elbow angle at the top", ELBOW, atEnd, { min: 150, drift: -10 }, "Didn't straighten the arms", "Extend until your arms are straight.", sideOn),
  ]),
  pattern("lateralRaise", "lateral raise", "front", { point: "L.wrist", axis: "y", startsAt: "bottom" }, [
    rule("heightL", "Left arm height", ang("L.elbow", "L.shoulder", "L.hip"), atTurn, { min: 70, drift: -15 }, "Left arm didn't reach shoulder height", "Raise until your arms are about level with your shoulders.", "Face the camera square on."),
    rule("heightR", "Right arm height", ang("R.elbow", "R.shoulder", "R.hip"), atTurn, { min: 70, drift: -15 }, "Right arm didn't reach shoulder height", "Raise until your arms are about level with your shoulders.", "Face the camera square on."),
    rule("sway", "Side-to-side torso movement", { kind: "lean", from: "midHip", to: "midShoulder" }, repRange, { max: 12, drift: 8 }, "Swayed to lift the weight", "Stand still and lift with your shoulders.", "Face the camera square on."),
  ]),
  pattern("frontRaise", "front raise", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("height", "Arm height at the top", SHOULDER, atTurn, { min: 75, drift: -15 }, "Didn't raise to shoulder height", "Raise until your arms are about level with your shoulders.", sideOn),
    rule("swing", "Torso movement during the rep", TORSO, repRange, { max: 12, drift: 8 }, "Swung the body", "Stand still and lift with your shoulders.", sideOn),
  ]),
  pattern("legExtension", "leg extension", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    rule("lockout", "Knee angle at the top", KNEE, atTurn, { min: 155, drift: -10 }, "Didn't fully straighten", "Extend until your knees are straight.", sideOn),
  ]),
  pattern("legCurlLying", "lying leg curl", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    rule("curl", "Knee angle at full curl", KNEE, atTurn, { max: 90, drift: 15 }, "Short curl", "Curl until your knees bend past a right angle.", sideOn),
  ]),
  pattern("legCurlSeated", "seated leg curl", "side", { point: "ankle", axis: "y", startsAt: "top" }, [
    rule("curl", "Knee angle at full curl", KNEE, atTurn, { max: 90, drift: 15 }, "Short curl", "Curl until your knees bend past a right angle.", sideOn),
  ]),
  pattern("dip", "dip", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("depth", "Elbow angle at the bottom", ELBOW, atTurn, { max: 100, drift: 15 }, "Didn't lower far enough", "Lower until your elbows bend to about a right angle.", sideOn),
    rule("lockout", "Elbow angle at the top", ELBOW, atEnd, { min: 155, drift: -10 }, "Soft lockout", "Press until your arms are straight.", sideOn),
  ]),
  pattern("legRaise", "leg raise", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    rule("height", "Hip angle at the top", HIP, atTurn, { max: 110, drift: 15 }, "Didn't raise the legs high enough", "Raise your legs until they're at least level with your hips.", sideOn),
    rule("straightLegs", "Most bent knee angle", KNEE, repMin, { min: 140, drift: -10 }, "Bent the knees", "Keep your legs nearly straight.", sideOn),
  ]),
  pattern("kneeRaise", "knee raise", "side", { point: "knee", axis: "y", startsAt: "bottom" }, [
    rule("height", "Hip angle at the top", HIP, atTurn, { max: 100, drift: 15 }, "Didn't raise the knees high enough", "Bring your knees up to at least hip height.", sideOn),
  ]),
  pattern("calfRaise", "standing calf raise", "side", { point: "heel", axis: "y", startsAt: "bottom" }, [
    rule("height", "Heel rise", { kind: "y", point: "heel", scale: "shin" }, riseMax("rep"), { min: 0.1, drift: -0.05 }, "Didn't rise onto the toes", "Push up as high as you can onto the balls of your feet.", "Keep both feet fully in frame at ankle height.", "shins"),
    rule("knees", "Most bent knee angle", KNEE, repMin, { min: 155, drift: -10 }, "Bent the knees", "Keep your knees straight and let only your ankles move.", sideOn),
  ]),
  pattern("calfRaiseSeated", "seated calf raise", "side", { point: "heel", axis: "y", startsAt: "bottom" }, [
    rule("height", "Heel rise", { kind: "y", point: "heel", scale: "shin" }, riseMax("rep"), { min: 0.1, drift: -0.05 }, "Didn't rise onto the toes", "Push up as high as you can onto the balls of your feet.", "Keep both feet fully in frame at ankle height.", "shins"),
  ]),
  pattern("shrug", "shrug", "side", { point: "shoulder", axis: "y", startsAt: "bottom" }, [
    rule("height", "Shoulder rise", { kind: "y", point: "shoulder", scale: "torso" }, riseMax("rep"), { min: 0.05, drift: -0.03 }, "Barely shrugged", "Lift your shoulders straight up toward your ears.", "Film at shoulder height so the rise shows clearly.", "torsos"),
    rule("arms", "Most bent elbow angle", ELBOW, repMin, { min: 150, drift: -10 }, "Bent the arms", "Keep your arms straight; only your shoulders move.", sideOn),
    rule("rock", "Torso movement during the rep", TORSO, repRange, { max: 10, drift: 8 }, "Rocked the body", "Stand still and lift with your shoulders.", sideOn),
  ]),
  pattern("flyLying", "dumbbell fly", "front", { point: "L.wrist", span: ["L.wrist", "R.wrist"], axis: "x", startsAt: "bottom" }, [
    rule("open", "Wrist spread at the bottom", WRIST_SPAN, atTurn, { min: 1.8, drift: -0.3 }, "Didn't open the arms wide", "Lower the weights out wide until you feel a stretch across your chest.", "Film from your feet, so both arms move across the picture.", "×"),
    rule("close", "Wrist spread at the top", WRIST_SPAN, atEnd, { max: 1.3, drift: 0.3 }, "Didn't bring the weights together", "Bring the weights together over your chest.", "Film from your feet, so both arms move across the picture.", "×"),
    rule("elbowsL", "Left elbow movement", ang("L.shoulder", "L.elbow", "L.wrist"), repRange, { max: 35, drift: 10 }, "Bent and straightened the left arm", "Keep a fixed, slight bend in your elbows; it's a hug, not a press.", "Keep both arms in frame."),
    rule("elbowsR", "Right elbow movement", ang("R.shoulder", "R.elbow", "R.wrist"), repRange, { max: 35, drift: 10 }, "Bent and straightened the right arm", "Keep a fixed, slight bend in your elbows; it's a hug, not a press.", "Keep both arms in frame."),
  ]),
  pattern("flyStanding", "chest fly", "front", { point: "L.wrist", span: ["L.wrist", "R.wrist"], axis: "x", startsAt: "top" }, [
    rule("close", "Wrist spread at full squeeze", WRIST_SPAN, atTurn, { max: 1.3, drift: 0.3 }, "Didn't bring the hands together", "Bring your hands together in front of your chest.", "Face the camera square on, whole upper body in frame.", "×"),
    rule("open", "Wrist spread at the start", WRIST_SPAN, atStart, { min: 1.8, drift: -0.3 }, "Didn't open the arms fully", "Let your arms open wide between reps.", "Face the camera square on, whole upper body in frame.", "×"),
    rule("elbowsL", "Left elbow movement", ang("L.shoulder", "L.elbow", "L.wrist"), repRange, { max: 35, drift: 10 }, "Bent and straightened the left arm", "Keep a fixed, slight bend in your elbows.", "Keep both arms in frame."),
    rule("elbowsR", "Right elbow movement", ang("R.shoulder", "R.elbow", "R.wrist"), repRange, { max: 35, drift: 10 }, "Bent and straightened the right arm", "Keep a fixed, slight bend in your elbows.", "Keep both arms in frame."),
  ]),
  pattern("reverseFly", "reverse fly", "front", { point: "L.wrist", span: ["L.wrist", "R.wrist"], axis: "x", startsAt: "bottom" }, [
    rule("open", "Wrist spread at full pull", WRIST_SPAN, atTurn, { min: 2.0, drift: -0.3 }, "Didn't pull the arms wide", "Pull your arms out wide until they're in line with your shoulders.", "Film from straight in front or behind, both arms in frame.", "×"),
    rule("elbowsL", "Left elbow movement", ang("L.shoulder", "L.elbow", "L.wrist"), repRange, { max: 35, drift: 10 }, "Bent and straightened the left arm", "Keep your elbows softly bent and move from the shoulders.", "Keep both arms in frame."),
    rule("elbowsR", "Right elbow movement", ang("R.shoulder", "R.elbow", "R.wrist"), repRange, { max: 35, drift: 10 }, "Bent and straightened the right arm", "Keep your elbows softly bent and move from the shoulders.", "Keep both arms in frame."),
  ]),
];

const byId = new Map(PATTERNS.map((p) => [p.id, p]));
export const patternById = (id: string) => byId.get(id);

/**
 * Which pattern fits a Hevy exercise, from its title. null = Forma has no built-in reference:
 * cardio, holds, stretches, one-arm moves it can't judge, and anything these rules don't
 * recognize. Order matters: specific rules first.
 */
export function classify(title: string): string | null {
  const s = title.toLowerCase();
  const has = (re: RegExp) => re.test(s);
  if (has(/stretch|plank|hold|\bhang\b|walk|run|cycl|bike|elliptical|rowing machine|jump rope|stair|sled|carry|farmer|swim|jog|\bski/)) return null;
  if (has(/negative|scapular|kipping|isometric|jump|throw|clean|snatch|jerk|burpee/)) return null;
  if (has(/single arm|one arm/) && has(/lateral raise|crossover|fly/)) return null; // one arm moves: the front-view rules check both
  if (has(/single leg/) && has(/calf/)) return null; // side view can't tell whether the visible leg is the working one

  if (has(/calf press|calf extension/)) return null; // leg-press-style machine: a different movement
  if (has(/seated calf raise/)) return "calfRaiseSeated";
  if (has(/calf raise/)) return "calfRaise";
  if (has(/shrug/)) return "shrug";
  if (has(/reverse fly/)) return has(/machine|cable/) && !has(/single arm/) ? "reverseFly" : null; // bent-over dumbbell: torso position fits no view
  if (has(/chest fly|flys?|crossover|pec deck|butterfly/) && !has(/dragonfly/))
    return has(/dumbbell/) ? "flyLying" : "flyStanding";

  if (has(/lateral raise|side raise/)) return "lateralRaise";
  if (has(/front raise/)) return "frontRaise";
  if (has(/leg extension/)) return "legExtension";
  if (has(/lying leg curl/)) return "legCurlLying";
  if (has(/leg curl/)) return "legCurlSeated";
  if (has(/preacher|spider|concentration/) && has(/curl/)) return "curlSupported";
  if (has(/curl/) && !has(/wrist|nordic|leg/)) return "curl";
  if (has(/push ?down|press ?down/)) return "tricepsPushdown";
  if (has(/skull|triceps? extension|overhead extension|french press/)) return "tricepsOverhead";
  if (has(/straight arm (lat )?pulldown/)) return "straightArmPulldown";
  if (has(/pull ?up|chin ?up/)) return "pullUp";
  if (has(/pulldown|pull down/)) return "pulldown";
  if (has(/chest supported/)) return null; // inclined torso fits neither row pattern
  if (has(/\brows?\b/) && has(/seated|cable|machine|iso-lateral|low row/)) return "rowSeated";
  if (has(/\brows?\b/) && !has(/upright|squat row|renegade/)) return "rowBent";
  if (has(/push ?up/)) return "pushUp";
  if (has(/chest press/) && has(/machine|seated/)) return "pressSeated";
  if (has(/bench press|floor press|chest press|dumbbell press|incline press|decline press/) && !has(/shoulder/)) return "horizontalPress";
  if (has(/overhead press|shoulder press|military press|arnold|push press|landmine press/)) return "verticalPress";
  if (has(/\bdips?\b/) && !has(/hip/)) return "dip";
  if (has(/hip thrust|glute bridge/)) return "hipThrust";
  if (has(/romanian|stiff leg|straight leg deadlift|good morning|pull through|swing/)) return "hingeTop";
  if (has(/deadlift|rack pull/)) return "hingeFloor";
  if (has(/lunge|split squat/)) return "lunge";
  if (has(/knee raise/)) return "kneeRaise";
  if (has(/leg raise/)) return "legRaise";
  if (has(/squat/) && !has(/pistol|sissy|row|press/)) return "squat";
  return null;
}

/** The pattern profile for a built-in Hevy exercise title, if any. */
export const patternFor = (title: string): Pattern | null => {
  const id = classify(title);
  return id ? byId.get(id) ?? null : null;
};

const UNIT_OF_SCALE = { shin: "shins", upperArm: "upper arms", torso: "torsos" } as const;

/** A Claude-drafted rule set (checked with checkDraft) as a pattern the engine runs. */
export function fromDraft(d: Draft): Pattern {
  const metrics = d.metrics.map((m): MetricDef => {
    const p = m.points as PointRef[];
    const measure: Measure =
      m.measure === "angle" ? ang(p[0], p[1], p[2])
      : m.measure === "lean" || m.measure === "elevation" ? { kind: m.measure, from: p[0], to: p[1] }
      : m.measure === "rise" ? { kind: "y", point: p[0], scale: m.scale! }
      : { kind: "spanRatio", a: [p[0], p[1]], b: [p[2], p[3]] };
    const read: Read =
      m.read === "start" || m.read === "turn" || m.read === "end" ? { at: m.read }
      : m.measure === "rise" ? riseMax("rep")
      : { over: "rep", reduce: m.read === "repMax" ? "max" : m.read === "repMin" ? "min" : "range" };
    const unit = m.measure === "rise" ? UNIT_OF_SCALE[m.scale!] : m.measure === "spanRatio" ? "×" : "°";
    const r = { ...(m.min !== null && { min: m.min }), ...(m.max !== null && { max: m.max }), ...(m.drift !== 0 && { drift: m.drift }) };
    return rule(m.id, m.label, measure, read, r, m.fault, m.cue, m.filming, unit);
  });
  const signal: Signal = { point: d.signal.point as PointRef, axis: d.signal.axis, startsAt: d.signal.startsAt, ...(d.signal.span && { span: d.signal.span as [PointRef, PointRef] }) };
  return pattern("ai", d.name, d.view, signal, metrics);
}
