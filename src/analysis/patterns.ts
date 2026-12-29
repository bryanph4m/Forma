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

type Read = Pick<MetricDef, "at" | "over" | "reduce" | "relative" | "abs">;
const atTurn: Read = { at: "turn" }, atStart: Read = { at: "start" }, atEnd: Read = { at: "end" };
const repRange: Read = { over: "rep", reduce: "range" }, repMin: Read = { over: "rep", reduce: "min" };

/** words: the fault, then its second-person phrases for a limit and for a change from the baseline rep (see Cue). */
type Words = [fault: string, you: string | undefined, youDrift: string | undefined];
function rule(id: string, label: string, measure: Measure, read: Read, r: MetricDef["rule"], [fault, you, youDrift]: Words, cue: string, filming: string, unit: MetricDef["unit"] = "°"): MetricDef {
  return { id, label, unit, measure, ...read, rule: r, cue: { fault, cue, filming, ...(you && { you }), ...(youDrift && { youDrift }) } };
}
const riseMax = (from: "rep"): Read => ({ over: from, relative: true, reduce: "max" });
const dropMin: Read = { over: "rep", relative: true, reduce: "min" };
const moveMax: Read = { over: "rep", relative: true, abs: true, reduce: "max" };
const repMax: Read = { over: "rep", reduce: "max" };
const ANKLE = ang("knee", "ankle", "toe");
const LYING = "Film from the side at floor level, your whole body in frame.";
const MACHINE = "Film from the side at seat height, your whole body in frame and clear of the machine's frame.";
const HANGING = "Film from the side with the bar and your whole body in frame.";
const WRIST_SPAN: Measure = { kind: "spanRatio", a: ["L.wrist", "R.wrist"], b: ["L.shoulder", "R.shoulder"] }; // wrist gap ÷ shoulder width

const SIDE_SETUP = "Film from the side, whole body in frame, camera at about hip height.";
const FRONT_SETUP = "Film from the front, whole body in frame, camera at about chest height.";
const SIDE_CANT_SEE = "This side view can't see movement toward or away from the camera, such as knees caving in or one side working harder.";
const FRONT_CANT_SEE = "This front view can't see movement toward or away from the camera, such as leaning forward or the path of the weight.";

function pattern(id: string, name: string, view: View, signal: Signal, metrics: MetricDef[], o: { setup?: string; cantSee?: string } = {}): Pattern {
  const needs = [...new Set<PointRef>([...(signal.span ?? signal.angle ?? [signal.point]), ...metrics.flatMap((m) => measurePoints(m.measure))])];
  return {
    id, name, view, metrics, needs, hevyTitle: "",
    signal: { ...signal, adaptive: true },
    setup: o.setup ?? (view === "side" ? SIDE_SETUP : FRONT_SETUP),
    cantSee: o.cantSee ?? (view === "side" ? SIDE_CANT_SEE : FRONT_CANT_SEE),
  };
}

const sideOn = "Film exactly side-on so the joint angles read true.";

/** A timed hold: a pattern whose one "rep" is the hold (see holdReps). */
function hold(id: string, name: string, view: View, what: string, enter: NonNullable<Profile["hold"]>["enter"], metrics: MetricDef[], o: { setup?: string; cantSee?: string } = {}): Pattern {
  return { ...pattern(id, name, view, { point: "hip", axis: "y", startsAt: "top" }, metrics, o), hold: { what, enter } };
}

export const PATTERNS: Pattern[] = [
  pattern("squat", "squat", "side", { point: "hip", axis: "y", startsAt: "top" }, [
    { id: "depth", label: "Depth (thigh vs horizontal)", unit: "°", measure: { kind: "elevation", from: "knee", to: "hip" }, at: "turn",
      rule: { max: 5, drift: 8 }, cue: { fault: "Stopped short of parallel", you: "you stop short of parallel", youDrift: "you squat less deep", cue: "Sit down until your hips are level with your knees.", filming: "Film at hip height; a high camera makes depth look shallower." } },
    rule("torso", "Torso lean at the bottom", TORSO, atTurn, { max: 55, drift: 10 }, ["Leaned forward a lot", "you lean far forward at the bottom", "you lean further forward at the bottom"], "Keep your chest up and brace before each rep.", sideOn),
    rule("standUp", "Knee angle at the top", KNEE, atEnd, { min: 155, drift: -10 }, ["Didn't stand all the way up", "you don't stand all the way up", "you finish less upright"], "Finish each rep standing tall with straight knees.", sideOn),
  ]),
  pattern("hingeTop", "hip hinge", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("hinge", "Torso tilt at the bottom", TORSO, atTurn, { min: 45, drift: -12 }, ["Hinged less than a full range", "you don't hinge far enough forward", "you hinge less far"], "Push your hips back until your torso tilts well forward.", sideOn),
    rule("knees", "Knee angle at the bottom", KNEE, atTurn, { min: 130, drift: -15 }, ["Turned into a squat", "you bend your knees into a squat", "you bend your knees more"], "Keep your knees softly bent and move from the hips.", sideOn),
    rule("lockout", "Hip angle at the top", HIP, atEnd, { min: 160, drift: -10 }, ["Didn't finish at the hips", "you don't finish tall at the hips", "you finish less tall at the hips"], "Squeeze your glutes to stand fully tall.", sideOn),
  ]),
  pattern("hingeFloor", "deadlift", "side", { point: "hip", axis: "y", startsAt: "bottom" }, [
    rule("lockoutHip", "Hip angle at lockout", HIP, atTurn, { min: 165, drift: -8 }, ["Soft lockout at the hips", "you don't fully lock out your hips", "your hips lock out less"], "Finish tall with your hips fully through.", sideOn),
    rule("lockoutKnee", "Knee angle at lockout", KNEE, atTurn, { min: 165, drift: -8 }, ["Soft lockout at the knees", "you don't fully straighten your knees at the top", "your knees straighten less at the top"], "Straighten your knees fully at the top.", sideOn),
    { id: "hipsShootUp", label: "Torso tilt gained before the knees", unit: "°", measure: TORSO, over: { untilAbove: ["wrist", "knee"] }, relative: true, reduce: "max",
      rule: { drift: 8 }, cue: { fault: "Hips rose before the chest", youDrift: "your hips rise ahead of your chest more", cue: "Push the floor away so hips and chest rise together.", filming: sideOn } },
  ]),
  pattern("lunge", "lunge", "side", { point: "hip", axis: "y", startsAt: "top" }, [
    rule("depth", "Knee angle at the bottom", KNEE, atTurn, { max: 110, drift: 15 }, ["Didn't lower far enough", "you don't lower far enough", "you stay higher at the bottom"], "Lower until your front thigh is about level.", sideOn),
    rule("torso", "Torso lean at the bottom", TORSO, atTurn, { max: 30, drift: 10 }, ["Leaned forward", "you lean forward as you lower", "you lean further forward"], "Keep your torso upright as you lower.", sideOn),
  ]),
  pattern("hipThrust", "hip thrust", "side", { point: "hip", axis: "y", startsAt: "bottom" }, [
    rule("lockout", "Hip angle at the top", HIP, atTurn, { min: 160, drift: -10 }, ["Didn't reach full hip extension", "you don't reach full hip extension", "your hips finish lower"], "Drive your hips up until your body is straight from shoulders to knees.", sideOn),
  ]),
  pattern("horizontalPress", "press", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("depth", "Elbow angle at the bottom", ELBOW, atTurn, { max: 100, drift: 15 }, ["Didn't lower far enough", "you don't lower far enough", "your elbows bend less at the bottom"], "Lower until your elbows bend to about a right angle or deeper.", "Film level with your shoulder so the elbow shows."),
    rule("lockout", "Elbow angle at the top", ELBOW, atEnd, { min: 155, drift: -10 }, ["Soft lockout", "you don't fully straighten your arms at the top", "your arms straighten less at the top"], "Straighten your arms fully at the top.", "Keep your arm clear of the rack and plates."),
  ]),
  pattern("pressSeated", "seated press", "side", { point: "wrist", axis: "x", startsAt: "top" }, [
    rule("depth", "Elbow angle at the start", ELBOW, atTurn, { max: 100, drift: 15 }, ["Short range of motion", "you don't let the handles come back far enough", "you let the handles come back less"], "Let the handles come back until your elbows bend to about a right angle.", sideOn),
    rule("lockout", "Elbow angle at full press", ELBOW, atEnd, { min: 155, drift: -10 }, ["Soft lockout", "you don't fully straighten your arms", "your arms straighten less"], "Press until your arms are straight.", sideOn),
  ]),
  pattern("pushUp", "push-up", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("depth", "Elbow angle at the bottom", ELBOW, atTurn, { max: 100, drift: 15 }, ["Didn't lower far enough", "you don't lower far enough", "you stay higher at the bottom"], "Lower until your chest is near the floor.", sideOn),
    rule("lockout", "Elbow angle at the top", ELBOW, atEnd, { min: 155, drift: -10 }, ["Soft lockout", "you don't fully straighten your arms at the top", "your arms straighten less at the top"], "Push until your arms are straight.", sideOn),
    rule("bodyLine", "Lowest hip angle", HIP, repMin, { min: 155, drift: -10 }, ["Hips sagged or piked", "your hips sag or pike", "your body line bends more"], "Brace so your body stays in one straight line.", "Keep your whole body, feet included, in frame."),
  ]),
  pattern("verticalPress", "overhead press", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("lockout", "Elbow angle overhead", ELBOW, atTurn, { min: 155, drift: -10 }, ["Didn't lock out overhead", "you don't lock out overhead", "your arms straighten less overhead"], "Press until your arms are straight overhead.", sideOn),
    rule("layback", "Most backward torso lean", TORSO, repMin, { min: -15, drift: -10 }, ["Leaned back to press", "you lean back to press", "you lean back further"], "Brace your abs and squeeze your glutes so you stay upright.", sideOn),
  ]),
  pattern("rowBent", "bent-over row", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("pull", "Elbow angle at the top", ELBOW, atTurn, { max: 100, drift: 15 }, ["Short pull", "you cut the pull short", "you pull less far"], "Pull until your elbows pass your torso.", sideOn),
    rule("torsoSwing", "Torso movement during the rep", TORSO, repRange, { max: 20, drift: 10 }, ["Body swung to move the weight", "you swing your body to move the weight", "your body swings more"], "Hold your torso still and pull with your back.", sideOn),
  ]),
  pattern("rowSeated", "seated row", "side", { point: "wrist", axis: "x", startsAt: "top" }, [
    rule("pull", "Elbow angle at full pull", ELBOW, atTurn, { max: 100, drift: 15 }, ["Short pull", "you don't pull the handle all the way in", "you pull less far"], "Pull the handle all the way to your torso.", sideOn),
    rule("torsoSwing", "Torso movement during the rep", TORSO, repRange, { max: 20, drift: 10 }, ["Rocked back to move the weight", "you rock back to move the weight", "you rock more"], "Keep your torso still and pull with your arms and back.", sideOn),
  ]),
  pattern("pulldown", "lat pulldown", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("pull", "Elbow angle at the bottom", ELBOW, atTurn, { max: 100, drift: 15 }, ["Short pull", "you don't pull the bar down far enough", "you pull less far"], "Pull the bar down to your upper chest.", sideOn),
    rule("torsoSwing", "Torso movement during the rep", TORSO, repRange, { max: 25, drift: 10 }, ["Leaned back to move the weight", "you lean back to move the weight", "you lean back more"], "Stay tall and pull with your back, not your bodyweight.", sideOn),
  ]),
  pattern("straightArmPulldown", "straight-arm pulldown", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("straightArms", "Most bent elbow angle", ELBOW, repMin, { min: 140, drift: -10 }, ["Bent the elbows", "you bend your elbows", "you bend your elbows more"], "Keep your arms nearly straight and move from the shoulders.", sideOn),
  ]),
  pattern("pullUp", "pull-up", "side", { point: "shoulder", axis: "y", startsAt: "bottom" }, [
    rule("top", "Elbow angle at the top", ELBOW, atTurn, { max: 90, drift: 15 }, ["Didn't pull high enough", "you don't pull high enough", "you stop lower"], "Pull until your chin clears the bar.", sideOn),
    rule("hang", "Elbow angle at the bottom", ELBOW, atStart, { min: 150, drift: -10 }, ["Didn't start from a full hang", "you don't start from a full hang", "your arms start less straight"], "Lower until your arms are straight before the next rep.", sideOn),
  ]),
  pattern("curl", "curl", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("top", "Elbow angle at the top", ELBOW, atTurn, { max: 75, drift: 15 }, ["Didn't curl all the way up", "you don't curl all the way up", "you stop lower at the top"], "Curl until your forearm is close to your upper arm.", sideOn),
    rule("bottom", "Elbow angle at the bottom", ELBOW, atStart, { min: 140, drift: -10 }, ["Didn't lower all the way", "you don't lower all the way", "your arms stay more bent at the bottom"], "Lower until your arm is nearly straight.", sideOn),
    rule("elbowDrift", "Upper-arm movement", SHOULDER, repRange, { max: 30, drift: 10 }, ["Elbows swung forward", "your elbows swing forward", "your elbows swing more"], "Pin your elbows at your sides.", sideOn),
    rule("swing", "Torso movement during the rep", TORSO, repRange, { max: 12, drift: 8 }, ["Swung the body", "you swing your body", "your body swings more"], "Stand still and let only your forearms move.", sideOn),
  ]),
  pattern("curlSupported", "supported curl", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("top", "Elbow angle at the top", ELBOW, atTurn, { max: 75, drift: 15 }, ["Didn't curl all the way up", "you don't curl all the way up", "you stop lower at the top"], "Curl until your forearm is close to your upper arm.", sideOn),
    rule("bottom", "Elbow angle at the bottom", ELBOW, atStart, { min: 140, drift: -10 }, ["Didn't lower all the way", "you don't lower all the way", "your arms stay more bent at the bottom"], "Lower until your arm is nearly straight.", sideOn),
  ]),
  pattern("curlSuspension", "suspension curl", "side", { point: "wrist", angle: ["shoulder", "elbow", "wrist"], axis: "y", startsAt: "top" }, [
    rule("top", "Elbow angle at the top", ELBOW, atTurn, { max: 75, drift: 15 }, ["Didn't curl all the way up", "you don't curl all the way up", "you stop lower at the top"], "Curl until your hands are close to your forehead.", sideOn),
    rule("bottom", "Elbow angle at the bottom", ELBOW, atStart, { min: 140, drift: -10 }, ["Didn't lower all the way", "you don't lower all the way", "your arms stay more bent at the bottom"], "Lower until your arms are nearly straight.", sideOn),
    rule("elbowDrift", "Upper-arm movement", SHOULDER, repRange, { max: 30, drift: 10 }, ["Elbows dropped", "your elbows drop as you curl", "your elbows move more"], "Keep your elbows up at shoulder height.", sideOn),
    rule("bodyLine", "Lowest hip angle", HIP, repMin, { min: 150, drift: -10 }, ["Hips sagged or piked", "your hips sag or pike", "your body line bends more"], "Brace so your body stays in one straight line.", "Keep your whole body and the straps in frame."),
  ]),
  pattern("tricepsPushdown", "triceps pushdown", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("lockout", "Elbow angle at the bottom", ELBOW, atTurn, { min: 155, drift: -10 }, ["Didn't straighten the arms", "you don't fully straighten your arms", "your arms straighten less"], "Push down until your elbows lock out.", sideOn),
    rule("elbowDrift", "Upper-arm movement", SHOULDER, repRange, { max: 25, drift: 10 }, ["Elbows moved", "your elbows move", "your elbows move more"], "Keep your elbows pinned at your sides.", sideOn),
  ]),
  pattern("tricepsOverhead", "triceps extension", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("depth", "Elbow angle at the bottom", ELBOW, atTurn, { max: 95, drift: 15 }, ["Short range of motion", "you don't lower far enough", "your elbows bend less at the bottom"], "Lower until your elbows bend well past a right angle.", sideOn),
    rule("lockout", "Elbow angle at the top", ELBOW, atEnd, { min: 150, drift: -10 }, ["Didn't straighten the arms", "you don't fully straighten your arms", "your arms straighten less"], "Extend until your arms are straight.", sideOn),
  ]),
  pattern("lateralRaise", "lateral raise", "front", { point: "L.wrist", axis: "y", startsAt: "bottom" }, [
    rule("heightL", "Left arm height", ang("L.elbow", "L.shoulder", "L.hip"), atTurn, { min: 70, drift: -15 }, ["Left arm didn't reach shoulder height", "your left arm doesn't reach shoulder height", "your left arm stops lower"], "Raise until your arms are about level with your shoulders.", "Face the camera square on."),
    rule("heightR", "Right arm height", ang("R.elbow", "R.shoulder", "R.hip"), atTurn, { min: 70, drift: -15 }, ["Right arm didn't reach shoulder height", "your right arm doesn't reach shoulder height", "your right arm stops lower"], "Raise until your arms are about level with your shoulders.", "Face the camera square on."),
    rule("sway", "Side-to-side torso movement", { kind: "lean", from: "midHip", to: "midShoulder" }, repRange, { max: 12, drift: 8 }, ["Swayed to lift the weight", "you sway to lift the weight", "you sway more"], "Stand still and lift with your shoulders.", "Face the camera square on."),
  ]),
  pattern("frontRaise", "front raise", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("height", "Arm height at the top", SHOULDER, atTurn, { min: 75, drift: -15 }, ["Didn't raise to shoulder height", "you don't raise to shoulder height", "your arms stop lower"], "Raise until your arms are about level with your shoulders.", sideOn),
    rule("swing", "Torso movement during the rep", TORSO, repRange, { max: 12, drift: 8 }, ["Swung the body", "you swing your body", "your body swings more"], "Stand still and lift with your shoulders.", sideOn),
  ]),
  pattern("legExtension", "leg extension", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    rule("lockout", "Knee angle at the top", KNEE, atTurn, { min: 155, drift: -10 }, ["Didn't fully straighten", "you don't fully straighten your knees", "your knees straighten less"], "Extend until your knees are straight.", sideOn),
  ]),
  pattern("legCurlLying", "lying leg curl", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    rule("curl", "Knee angle at full curl", KNEE, atTurn, { max: 90, drift: 15 }, ["Short curl", "you cut the curl short", "you curl less far"], "Curl until your knees bend past a right angle.", sideOn),
  ]),
  pattern("legCurlSeated", "seated leg curl", "side", { point: "ankle", axis: "y", startsAt: "top" }, [
    rule("curl", "Knee angle at full curl", KNEE, atTurn, { max: 90, drift: 15 }, ["Short curl", "you cut the curl short", "you curl less far"], "Curl until your knees bend past a right angle.", sideOn),
  ]),
  pattern("dip", "dip", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("depth", "Elbow angle at the bottom", ELBOW, atTurn, { max: 100, drift: 15 }, ["Didn't lower far enough", "you don't lower far enough", "you stay higher at the bottom"], "Lower until your elbows bend to about a right angle.", sideOn),
    rule("lockout", "Elbow angle at the top", ELBOW, atEnd, { min: 155, drift: -10 }, ["Soft lockout", "you don't fully straighten your arms at the top", "your arms straighten less at the top"], "Press until your arms are straight.", sideOn),
  ]),
  pattern("legRaise", "leg raise", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    rule("height", "Hip angle at the top", HIP, atTurn, { max: 110, drift: 15 }, ["Didn't raise the legs high enough", "you don't raise your legs high enough", "your legs stop lower"], "Raise your legs until they're at least level with your hips.", sideOn),
    rule("straightLegs", "Most bent knee angle", KNEE, repMin, { min: 140, drift: -10 }, ["Bent the knees", "you bend your knees", "you bend your knees more"], "Keep your legs nearly straight.", sideOn),
  ]),
  pattern("kneeRaise", "knee raise", "side", { point: "knee", axis: "y", startsAt: "bottom" }, [
    rule("height", "Hip angle at the top", HIP, atTurn, { max: 100, drift: 15 }, ["Didn't raise the knees high enough", "you don't raise your knees high enough", "your knees stop lower"], "Bring your knees up to at least hip height.", sideOn),
  ]),
  pattern("calfRaise", "standing calf raise", "side", { point: "heel", axis: "y", startsAt: "bottom" }, [
    rule("height", "Heel rise", { kind: "y", point: "heel", scale: "shin" }, riseMax("rep"), { min: 0.1, drift: -0.05 }, ["Didn't rise onto the toes", "you don't rise onto your toes", "your heels rise less"], "Push up as high as you can onto the balls of your feet.", "Keep both feet fully in frame at ankle height.", "shins"),
    rule("knees", "Most bent knee angle", KNEE, repMin, { min: 155, drift: -10 }, ["Bent the knees", "you bend your knees", "you bend your knees more"], "Keep your knees straight and let only your ankles move.", sideOn),
  ]),
  pattern("calfRaiseSeated", "seated calf raise", "side", { point: "heel", axis: "y", startsAt: "bottom" }, [
    rule("height", "Heel rise", { kind: "y", point: "heel", scale: "shin" }, riseMax("rep"), { min: 0.1, drift: -0.05 }, ["Didn't rise onto the toes", "you don't rise onto your toes", "your heels rise less"], "Push up as high as you can onto the balls of your feet.", "Keep both feet fully in frame at ankle height.", "shins"),
  ]),
  pattern("shrug", "shrug", "side", { point: "shoulder", axis: "y", startsAt: "bottom" }, [
    rule("height", "Shoulder rise", { kind: "y", point: "shoulder", scale: "torso" }, riseMax("rep"), { min: 0.05, drift: -0.03 }, ["Barely shrugged", "you barely shrug", "your shoulders rise less"], "Lift your shoulders straight up toward your ears.", "Film at shoulder height so the rise shows clearly.", "torsos"),
    rule("arms", "Most bent elbow angle", ELBOW, repMin, { min: 150, drift: -10 }, ["Bent the arms", "you bend your arms", "you bend your arms more"], "Keep your arms straight; only your shoulders move.", sideOn),
    rule("rock", "Torso movement during the rep", TORSO, repRange, { max: 10, drift: 8 }, ["Rocked the body", "you rock your body", "you rock more"], "Stand still and lift with your shoulders.", sideOn),
  ]),
  pattern("flyLying", "dumbbell fly", "front", { point: "L.wrist", span: ["L.wrist", "R.wrist"], axis: "x", startsAt: "bottom" }, [
    rule("open", "Wrist spread at the bottom", WRIST_SPAN, atTurn, { min: 1.8, drift: -0.3 }, ["Didn't open the arms wide", "you don't open your arms wide", "you open your arms less wide"], "Lower the weights out wide until you feel a stretch across your chest.", "Film from your feet, so both arms move across the picture.", "×"),
    rule("close", "Wrist spread at the top", WRIST_SPAN, atEnd, { max: 1.3, drift: 0.3 }, ["Didn't bring the weights together", "you don't bring the weights together", "you finish with the weights further apart"], "Bring the weights together over your chest.", "Film from your feet, so both arms move across the picture.", "×"),
    rule("elbowsL", "Left elbow movement", ang("L.shoulder", "L.elbow", "L.wrist"), repRange, { max: 35, drift: 10 }, ["Bent and straightened the left arm", "you bend and straighten your left arm", "your left elbow moves more"], "Keep a fixed, slight bend in your elbows; it's a hug, not a press.", "Keep both arms in frame."),
    rule("elbowsR", "Right elbow movement", ang("R.shoulder", "R.elbow", "R.wrist"), repRange, { max: 35, drift: 10 }, ["Bent and straightened the right arm", "you bend and straighten your right arm", "your right elbow moves more"], "Keep a fixed, slight bend in your elbows; it's a hug, not a press.", "Keep both arms in frame."),
  ]),
  pattern("flyStanding", "chest fly", "front", { point: "L.wrist", span: ["L.wrist", "R.wrist"], axis: "x", startsAt: "top" }, [
    rule("close", "Wrist spread at full squeeze", WRIST_SPAN, atTurn, { max: 1.3, drift: 0.3 }, ["Didn't bring the hands together", "you don't bring your hands together", "you finish with your hands further apart"], "Bring your hands together in front of your chest.", "Face the camera square on, whole upper body in frame.", "×"),
    rule("open", "Wrist spread at the start", WRIST_SPAN, atStart, { min: 1.8, drift: -0.3 }, ["Didn't open the arms fully", "you don't open your arms fully", "you open your arms less wide"], "Let your arms open wide between reps.", "Face the camera square on, whole upper body in frame.", "×"),
    rule("elbowsL", "Left elbow movement", ang("L.shoulder", "L.elbow", "L.wrist"), repRange, { max: 35, drift: 10 }, ["Bent and straightened the left arm", "you bend and straighten your left arm", "your left elbow moves more"], "Keep a fixed, slight bend in your elbows.", "Keep both arms in frame."),
    rule("elbowsR", "Right elbow movement", ang("R.shoulder", "R.elbow", "R.wrist"), repRange, { max: 35, drift: 10 }, ["Bent and straightened the right arm", "you bend and straighten your right arm", "your right elbow moves more"], "Keep a fixed, slight bend in your elbows.", "Keep both arms in frame."),
  ]),
  pattern("reverseFly", "reverse fly", "front", { point: "L.wrist", span: ["L.wrist", "R.wrist"], axis: "x", startsAt: "bottom" }, [
    rule("open", "Wrist spread at full pull", WRIST_SPAN, atTurn, { min: 2.0, drift: -0.3 }, ["Didn't pull the arms wide", "you don't pull your arms wide", "you pull your arms less wide"], "Pull your arms out wide until they're in line with your shoulders.", "Film from straight in front or behind, both arms in frame.", "×"),
    rule("elbowsL", "Left elbow movement", ang("L.shoulder", "L.elbow", "L.wrist"), repRange, { max: 35, drift: 10 }, ["Bent and straightened the left arm", "you bend and straighten your left arm", "your left elbow moves more"], "Keep your elbows softly bent and move from the shoulders.", "Keep both arms in frame."),
    rule("elbowsR", "Right elbow movement", ang("R.shoulder", "R.elbow", "R.wrist"), repRange, { max: 35, drift: 10 }, ["Bent and straightened the right arm", "you bend and straighten your right arm", "your right elbow moves more"], "Keep your elbows softly bent and move from the shoulders.", "Keep both arms in frame."),
  ]),

  // ---------- Group B (Dec 22): new patterns, lenient drafts for Bryan's review ----------
  pattern("legPress", "leg press", "side", { point: "ankle", angle: ["hip", "knee", "ankle"], axis: "y", startsAt: "top" }, [
    rule("depth", "Knee angle at the bottom", KNEE, atTurn, { max: 100, drift: 15 }, ["Didn't lower far enough", "you don't lower the sled far enough", "your knees bend less at the bottom"], "Lower until your knees bend to about a right angle.", MACHINE),
    rule("lockout", "Knee angle at the top", KNEE, atEnd, { min: 150, drift: -10 }, ["Didn't press all the way", "you don't press all the way out", "your legs straighten less at the top"], "Press until your legs are nearly straight.", MACHINE),
  ], { setup: MACHINE, cantSee: "This side view can't see your knees caving in, or your lower back peeling off the pad." }),
  pattern("calfPress", "calf press", "side", { point: "toe", axis: "y", startsAt: "bottom" }, [
    rule("range", "Ankle movement", ANKLE, repRange, { min: 20, drift: -8 }, ["Short range at the ankle", "you barely move your ankles", "your ankles move less"], "Let your heels sink, then push all the way onto the balls of your feet.", "Keep your feet and ankles in frame, clear of the footplate."),
    rule("knees", "Most bent knee angle", KNEE, repMin, { min: 150, drift: -10 }, ["Bent the knees", "you bend your knees", "you bend your knees more"], "Keep your knees straight and let only your ankles move.", MACHINE),
  ], { setup: MACHINE, cantSee: "This side view can't see your feet rolling in or out." }),
  pattern("facePull", "face pull", "side", { point: "wrist", axis: "x", startsAt: "top" }, [
    rule("pull", "Elbow angle at full pull", ELBOW, atTurn, { max: 100, drift: 15 }, ["Short pull", "you don't pull the rope all the way to your face", "you pull less far"], "Pull the rope all the way to your face.", sideOn),
    rule("elbowsHigh", "Upper-arm height at full pull", SHOULDER, atTurn, { min: 60, drift: -15 }, ["Elbows dropped", "your elbows drop below your shoulders", "your elbows end lower"], "Keep your elbows high, about level with your shoulders.", "Film at shoulder height so your elbows show."),
    rule("torsoSwing", "Torso movement during the rep", TORSO, repRange, { max: 20, drift: 10 }, ["Leaned back to pull", "you lean back to pull", "you lean back more"], "Stand still and pull with your shoulders.", sideOn),
  ], { cantSee: "This side view can't see how wide your elbows go or whether your hands turn out." }),
  pattern("uprightRow", "upright row", "front", { point: "L.wrist", axis: "y", startsAt: "bottom" }, [
    rule("heightL", "Left elbow height", ang("L.elbow", "L.shoulder", "L.hip"), atTurn, { min: 70, drift: -15 }, ["Left elbow stayed low", "your left elbow doesn't reach shoulder height", "your left elbow stops lower"], "Lead with your elbows up to shoulder height.", "Face the camera square on."),
    rule("heightR", "Right elbow height", ang("R.elbow", "R.shoulder", "R.hip"), atTurn, { min: 70, drift: -15 }, ["Right elbow stayed low", "your right elbow doesn't reach shoulder height", "your right elbow stops lower"], "Lead with your elbows up to shoulder height.", "Face the camera square on."),
    rule("sway", "Side-to-side torso movement", { kind: "lean", from: "midHip", to: "midShoulder" }, repRange, { max: 12, drift: 8 }, ["Swayed to lift the weight", "you sway to lift the weight", "you sway more"], "Stand still and lift with your shoulders.", "Face the camera square on."),
  ], { cantSee: "This front view can't see the bar drifting away from your body." }),
  pattern("crunch", "crunch", "side", { point: "shoulder", axis: "y", startsAt: "bottom" }, [
    rule("lift", "Shoulder lift", { kind: "y", point: "shoulder", scale: "torso" }, riseMax("rep"), { min: 0.15, drift: -0.08 }, ["Barely lifted the shoulders", "you barely lift your shoulders", "your shoulders lift less"], "Curl up until your shoulder blades clear the floor.", LYING, "torsos"),
    rule("hipsDown", "Hip lift", { kind: "y", point: "hip", scale: "torso" }, riseMax("rep"), { max: 0.15 }, ["Hips came up", "your hips lift off the floor", undefined], "Keep your lower back and hips on the floor.", LYING, "torsos"),
  ], { setup: LYING, cantSee: "This side view can't see your spine curling, only how far your shoulders lift." }),
  pattern("sitUp", "sit-up", "side", { point: "shoulder", axis: "y", startsAt: "bottom" }, [
    rule("top", "Torso angle at the top", { kind: "elevation", from: "hip", to: "shoulder" }, atTurn, { min: 60, drift: -12 }, ["Didn't sit all the way up", "you don't sit all the way up", "you sit up less far"], "Sit all the way up until your torso is nearly upright.", LYING),
    rule("feet", "Foot lift", { kind: "y", point: "ankle", scale: "shin" }, riseMax("rep"), { max: 0.3 }, ["Feet came up", "your feet lift off the floor", undefined], "Keep your feet on the floor; use your abs, not momentum.", LYING, "shins"),
  ], { setup: LYING, cantSee: "This side view can't see you pulling on your neck." }),
  pattern("vUp", "V-up", "side", { point: "shoulder", axis: "y", startsAt: "bottom" }, [
    rule("fold", "Hip angle at the top", HIP, atTurn, { max: 75, drift: 15 }, ["Didn't fold far enough", "you don't fold far enough", "you fold less far"], "Bring your hands and feet together over your hips.", LYING),
    rule("straightLegs", "Most bent knee angle", KNEE, repMin, { min: 140, drift: -10 }, ["Bent the knees", "you bend your knees", "you bend your knees more"], "Keep your legs nearly straight.", LYING),
  ], { setup: LYING }),
  pattern("reverseCrunch", "reverse crunch", "side", { point: "hip", axis: "y", startsAt: "bottom" }, [
    rule("lift", "Hip lift", { kind: "y", point: "hip", scale: "torso" }, riseMax("rep"), { min: 0.1, drift: -0.05 }, ["Hips stayed down", "your hips don't lift off the floor", "your hips lift less"], "Curl your hips up off the floor, knees toward your chest.", LYING, "torsos"),
    rule("fold", "Hip angle at the top", HIP, atTurn, { max: 75, drift: 15 }, ["Knees stopped short", "your knees don't come in to your chest", "your knees come in less"], "Bring your knees in toward your chest.", LYING),
  ], { setup: LYING, cantSee: "This side view can't see your spine curling, only your hips." }),
  pattern("crunchKneeling", "kneeling crunch", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("curl", "Shoulder drop", { kind: "y", point: "shoulder", scale: "torso" }, dropMin, { max: -0.15, drift: 0.08 }, ["Barely curled down", "you barely curl down", "you curl down less"], "Curl your chest down toward your hips.", sideOn, "torsos"),
    rule("hipsStill", "Hip movement", { kind: "x", point: "hip", scale: "torso" }, moveMax, { max: 0.25, drift: 0.12 }, ["Sat back with the hips", "you sit back with your hips", "your hips move more"], "Keep your hips still and curl with your abs.", sideOn, "torsos"),
  ], { cantSee: "This side view can't tell your spine curling from bending at the hips, so it watches your hips stay still." }),
  pattern("backExtension", "back extension", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("depth", "Hip angle at the bottom", HIP, atTurn, { max: 120, drift: 15 }, ["Didn't lower far enough", "you don't lower far enough", "you lower less far"], "Lower your chest until your hips bend well past a right angle.", sideOn),
    rule("lockout", "Hip angle at the top", HIP, atEnd, { min: 160, drift: -10 }, ["Didn't come up straight", "you don't come up to a straight line", "you finish lower"], "Rise until your body is in one straight line.", sideOn),
  ], { cantSee: "This side view can't see you arching past straight at the top, or your back rounding." }),
  pattern("backExtensionMachine", "seated back extension", "side", { point: "shoulder", axis: "y", startsAt: "bottom" }, [
    rule("extend", "Torso lean at the top", TORSO, atTurn, { max: 10, drift: 8 }, ["Didn't sit all the way up", "you don't extend all the way back", "you stop further forward"], "Push back until your torso is upright.", MACHINE),
  ], { setup: MACHINE, cantSee: "This side view can't see your back rounding." }),
  pattern("reverseHyper", "reverse hyperextension", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    rule("height", "Hip angle at the top", HIP, atTurn, { min: 160, drift: -10 }, ["Legs stopped low", "your legs don't rise to in line with your body", "your legs stop lower"], "Raise your legs until they're in line with your torso.", sideOn),
    rule("knees", "Most bent knee angle", KNEE, repMin, { min: 120, drift: -15 }, ["Bent the knees", "you bend your knees", "you bend your knees more"], "Keep your legs long.", sideOn),
  ], { cantSee: "This side view can't see you arching past straight at the top." }),
  pattern("hamstringLower", "Nordic curl", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("hipsStraight", "Lowest hip angle", HIP, repMin, { min: 145, drift: -10 }, ["Bent at the hips", "you bend at the hips", "you bend at the hips more"], "Keep a straight line from knees to shoulders as you lower.", sideOn),
    rule("depth", "Knee angle at the bottom", KNEE, atTurn, { min: 130, drift: -15 }, ["Didn't lower far enough", "you don't lower far enough", "you lower less far"], "Lower as far as you can control.", sideOn),
  ]),
  pattern("hipAbduction", "hip abduction", "front", { point: "L.knee", span: ["L.knee", "R.knee"], axis: "x", startsAt: "bottom" }, [
    rule("open", "Knee spread at full open", { kind: "spanRatio", a: ["L.knee", "R.knee"], b: ["L.hip", "R.hip"] }, atTurn, { min: 1.8, drift: -0.3 }, ["Didn't open wide", "you don't push your knees wide", "your knees open less"], "Push your knees out as wide as you can.", "Face the camera square on, knees in frame.", "×"),
    rule("sway", "Side-to-side torso movement", { kind: "lean", from: "midHip", to: "midShoulder" }, repRange, { max: 10, drift: 8 }, ["Rocked the body", "you rock your body", "you rock more"], "Sit still and move only your legs.", "Face the camera square on."),
  ], { setup: "Film from the front at seat height, knees and hips in frame.", cantSee: "This front view can't see you leaning back into the seat." }),
  pattern("hipAdduction", "hip adduction", "front", { point: "L.knee", span: ["L.knee", "R.knee"], axis: "x", startsAt: "top" }, [
    rule("close", "Knee spread at full squeeze", { kind: "spanRatio", a: ["L.knee", "R.knee"], b: ["L.hip", "R.hip"] }, atTurn, { max: 1.5, drift: 0.3 }, ["Didn't close fully", "you don't bring your knees together", "your knees stay further apart"], "Squeeze your knees together.", "Face the camera square on, knees in frame.", "×"),
    rule("sway", "Side-to-side torso movement", { kind: "lean", from: "midHip", to: "midShoulder" }, repRange, { max: 10, drift: 8 }, ["Rocked the body", "you rock your body", "you rock more"], "Sit still and move only your legs.", "Face the camera square on."),
  ], { setup: "Film from the front at seat height, knees and hips in frame.", cantSee: "This front view can't see you leaning back into the seat." }),
  pattern("pullover", "pullover", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("stretch", "Arm angle at full stretch", SHOULDER, atTurn, { min: 140, drift: -15 }, ["Short stretch", "you don't take the weight far enough back", "you take the weight back less far"], "Lower the weight back until your arms are in line with your body.", "Film from the side at bench height, arms in frame overhead."),
    rule("elbows", "Elbow movement", ELBOW, repRange, { max: 30, drift: 10 }, ["Bent and straightened the arms", "you bend and straighten your arms", "your elbows move more"], "Keep a fixed, slight bend in your elbows.", sideOn),
  ], { setup: "Film from the side at bench height, your whole body and the weight in frame." }),
  pattern("pulloverMachine", "machine pullover", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("pull", "Arm angle at the bottom", SHOULDER, atTurn, { max: 60, drift: 15 }, ["Short pull", "you don't pull all the way down", "you pull less far"], "Pull until your arms reach your sides.", MACHINE),
    rule("torsoSwing", "Torso movement during the rep", TORSO, repRange, { max: 15, drift: 8 }, ["Rocked forward", "you rock your torso", "you rock more"], "Keep your back against the pad.", MACHINE),
  ], { setup: MACHINE }),
  pattern("invertedRow", "inverted row", "side", { point: "shoulder", axis: "y", startsAt: "bottom" }, [
    rule("pull", "Elbow angle at the top", ELBOW, atTurn, { max: 100, drift: 15 }, ["Short pull", "you don't pull your chest to the bar", "you pull less high"], "Pull your chest all the way to the bar.", HANGING),
    rule("bodyLine", "Lowest hip angle", HIP, repMin, { min: 150, drift: -10 }, ["Hips sagged", "your hips sag", "your hips sag more"], "Brace so your body stays in one straight line.", HANGING),
  ], { setup: HANGING }),
  pattern("toesToBar", "toes to bar", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    rule("height", "Hip angle at the top", HIP, atTurn, { max: 60, drift: 15 }, ["Feet stopped short of the bar", "your feet don't reach the bar", "your feet stop lower"], "Bring your toes all the way up to the bar.", HANGING),
    rule("swing", "Torso movement during the rep", TORSO, repRange, { max: 30, drift: 10 }, ["Swung to get up", "you swing to get your feet up", "you swing more"], "Control the swing and lift with your abs.", HANGING),
  ], { setup: HANGING }),
  pattern("sideBend", "side bend", "front", { point: "midShoulder", axis: "y", startsAt: "top" }, [
    { id: "tilt", label: "Sideways tilt at the bottom", unit: "°", measure: { kind: "lean", from: "midHip", to: "midShoulder" }, at: "turn", abs: true, rule: { min: 15, drift: -8 },
      cue: { fault: "Short range", you: "you barely bend to the side", youDrift: "you bend less far", cue: "Bend straight to the side as far as you can.", filming: "Face the camera square on." } },
    rule("hipsStill", "Sideways hip movement", { kind: "x", point: "midHip", scale: "torso" }, moveMax, { max: 0.2, drift: 0.1 }, ["Hips shifted", "your hips shift to the side", "your hips shift more"], "Keep your hips still and bend at the waist.", "Face the camera square on.", "torsos"),
  ], { cantSee: "This front view can't see you leaning forward or back as you bend." }),
  pattern("dipMachine", "dip machine", "side", { point: "wrist", axis: "y", startsAt: "top" }, [
    rule("lockout", "Elbow angle at the bottom", ELBOW, atTurn, { min: 150, drift: -10 }, ["Didn't straighten the arms", "you don't fully straighten your arms", "your arms straighten less"], "Press down until your elbows lock out.", MACHINE),
  ], { setup: MACHINE }),
  pattern("overheadCurl", "overhead curl", "front", { point: "L.wrist", span: ["L.wrist", "R.wrist"], axis: "x", startsAt: "top" }, [
    rule("curlL", "Left elbow angle at full curl", ang("L.shoulder", "L.elbow", "L.wrist"), atTurn, { max: 80, drift: 15 }, ["Left arm didn't curl in", "your left arm doesn't curl all the way in", "your left arm curls less"], "Curl until your hands come in by your head.", "Face the camera square on, both arms in frame."),
    rule("curlR", "Right elbow angle at full curl", ang("R.shoulder", "R.elbow", "R.wrist"), atTurn, { max: 80, drift: 15 }, ["Right arm didn't curl in", "your right arm doesn't curl all the way in", "your right arm curls less"], "Curl until your hands come in by your head.", "Face the camera square on, both arms in frame."),
    rule("elbowsUpL", "Left upper-arm height", ang("L.elbow", "L.shoulder", "L.hip"), repMin, { min: 60, drift: -15 }, ["Left elbow dropped", "your left elbow drops", "your left elbow drops more"], "Keep your upper arms up and still.", "Face the camera square on."),
  ], { setup: "Film from the front, arms and torso in frame.", cantSee: "This front view can't see your elbows drifting forward or back." }),
  pattern("dragCurl", "drag curl", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("top", "Elbow angle at the top", ELBOW, atTurn, { max: 80, drift: 15 }, ["Didn't curl all the way up", "you don't curl all the way up", "you stop lower at the top"], "Drag the bar up your body as high as it goes.", sideOn),
    rule("bottom", "Elbow angle at the bottom", ELBOW, atStart, { min: 140, drift: -10 }, ["Didn't lower all the way", "you don't lower all the way", "your arms stay more bent at the bottom"], "Lower until your arms are nearly straight.", sideOn),
    rule("swing", "Torso movement during the rep", TORSO, repRange, { max: 12, drift: 8 }, ["Swung the body", "you swing your body", "your body swings more"], "Stand still and let only your arms move.", sideOn),
  ]),
  pattern("pikePushUp", "pike push-up", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("depth", "Elbow angle at the bottom", ELBOW, atTurn, { max: 100, drift: 15 }, ["Didn't lower far enough", "you don't lower far enough", "you stay higher at the bottom"], "Lower until your head nearly touches the floor.", "Keep your whole body, feet included, in frame."),
    rule("lockout", "Elbow angle at the top", ELBOW, atEnd, { min: 150, drift: -10 }, ["Soft lockout", "you don't fully straighten your arms at the top", "your arms straighten less at the top"], "Push until your arms are straight.", sideOn),
  ]),
  pattern("abWheel", "ab wheel", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("reach", "Arm angle at full rollout", SHOULDER, atTurn, { min: 130, drift: -15 }, ["Short rollout", "you don't roll out far enough", "you roll out less far"], "Roll out until your arms are nearly in line with your body.", LYING),
    rule("hips", "Hip angle at full rollout", HIP, atTurn, { min: 140, drift: -10 }, ["Hips stayed bent", "you keep your hips bent instead of reaching long", "your hips bend more"], "Open your hips as you roll out, keeping your abs braced.", LYING),
  ], { setup: LYING, cantSee: "This side view can't see your lower back arching, which matters most here." }),
  pattern("yRaise", "Y raise", "front", { point: "L.wrist", axis: "y", startsAt: "bottom" }, [
    rule("heightL", "Left arm height", ang("L.elbow", "L.shoulder", "L.hip"), atTurn, { min: 120, drift: -15 }, ["Left arm stopped low", "your left arm doesn't reach the Y", "your left arm stops lower"], "Raise your arms up and out into a Y.", "Face the camera square on."),
    rule("heightR", "Right arm height", ang("R.elbow", "R.shoulder", "R.hip"), atTurn, { min: 120, drift: -15 }, ["Right arm stopped low", "your right arm doesn't reach the Y", "your right arm stops lower"], "Raise your arms up and out into a Y.", "Face the camera square on."),
    rule("sway", "Side-to-side torso movement", { kind: "lean", from: "midHip", to: "midShoulder" }, repRange, { max: 12, drift: 8 }, ["Swayed to lift", "you sway to lift the weight", "you sway more"], "Stand still and lift with your shoulders.", "Face the camera square on."),
  ]),
  pattern("overheadRaise", "overhead raise", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("height", "Arm angle at the top", SHOULDER, atTurn, { min: 140, drift: -15 }, ["Didn't raise overhead", "you don't raise the weight overhead", "your arms stop lower"], "Raise the weight until your arms point overhead.", "Film far enough back that the weight stays in frame overhead."),
    rule("swing", "Torso movement during the rep", TORSO, repRange, { max: 12, drift: 8 }, ["Swung the body", "you swing your body", "your body swings more"], "Stand still and lift with your shoulders.", sideOn),
  ]),
  pattern("frontPress", "plate press", "side", { point: "wrist", axis: "x", startsAt: "bottom" }, [
    rule("lockout", "Elbow angle at full press", ELBOW, atTurn, { min: 150, drift: -10 }, ["Didn't straighten the arms", "you don't straighten your arms", "your arms straighten less"], "Press until your arms are straight out in front.", sideOn),
    rule("height", "Arm height at full press", SHOULDER, atTurn, { min: 60, drift: -15 }, ["Pressed too low", "you press too low", "you press lower"], "Press straight out at chest height.", sideOn),
    rule("swing", "Torso movement during the rep", TORSO, repRange, { max: 12, drift: 8 }, ["Leaned back", "you lean back as you press", "you lean back more"], "Stand tall and brace.", sideOn),
  ]),
  pattern("sissySquat", "sissy squat", "side", { point: "hip", axis: "y", startsAt: "top" }, [
    rule("depth", "Knee angle at the bottom", KNEE, atTurn, { max: 100, drift: 15 }, ["Didn't lower far enough", "you don't lower far enough", "you stay higher at the bottom"], "Lower until your knees bend past a right angle.", sideOn),
    rule("hipsOpen", "Lowest hip angle", HIP, repMin, { min: 140, drift: -10 }, ["Bent at the hips", "you bend at the hips", "you bend at the hips more"], "Keep a straight line from knees to shoulders.", sideOn),
  ]),
  pattern("frogPump", "frog pump", "side", { point: "hip", axis: "y", startsAt: "bottom" }, [
    rule("height", "Hip height at the top", { kind: "elevation", from: "shoulder", to: "hip" }, atTurn, { min: 15, drift: -6 }, ["Hips stopped low", "your hips don't rise high enough", "your hips rise less"], "Drive your hips up until they're in line with your shoulders and knees.", LYING),
  ], { setup: LYING, cantSee: "This side view can't see your knees, which point to the sides, so it judges only how high your hips rise." }),
  pattern("jackknife", "suspension jackknife", "side", { point: "hip", axis: "y", startsAt: "bottom" }, [
    rule("tuck", "Hip angle at full tuck", HIP, atTurn, { max: 100, drift: 15 }, ["Short tuck", "you don't pull your knees in far enough", "your knees come in less"], "Pull your knees all the way in under your chest.", LYING),
    rule("bodyLine", "Hip angle at the start", HIP, atStart, { min: 150, drift: -10 }, ["Hips sagged", "your hips sag between reps", "your hips sag more"], "Return to a straight plank between reps.", LYING),
  ], { setup: LYING }),
  pattern("scapPull", "scapular pull-up", "side", { point: "hip", axis: "y", startsAt: "bottom" }, [
    rule("arms", "Most bent elbow angle", ELBOW, repMin, { min: 150, drift: -10 }, ["Bent the arms", "you bend your elbows", "you bend your elbows more"], "Keep your arms straight; only your shoulder blades move.", HANGING),
    rule("rise", "Body rise", { kind: "y", point: "hip", scale: "torso" }, riseMax("rep"), { min: 0.08, drift: -0.05 }, ["Barely moved", "you barely lift your body", "your body rises less"], "Pull your shoulder blades down to lift your body.", HANGING, "torsos"),
  ], { setup: HANGING }),
  pattern("plankPushUp", "plank up-down", "side", { point: "shoulder", axis: "y", startsAt: "bottom" }, [
    rule("bodyLine", "Lowest hip angle", HIP, repMin, { min: 150, drift: -10 }, ["Hips sagged or piked", "your hips sag or pike", "your body line bends more"], "Brace so your body stays in one straight line.", LYING),
    rule("lockout", "Elbow angle at the top", ELBOW, atTurn, { min: 150, drift: -10 }, ["Soft lockout", "you don't straighten your arms at the top", "your arms straighten less"], "Push all the way up onto straight arms.", LYING),
  ], { setup: LYING, cantSee: "This side view can't see your hips twisting as you switch arms." }),
  pattern("dragonFlag", "dragon flag", "side", { point: "ankle", axis: "y", startsAt: "top" }, [
    rule("bodyLine", "Lowest hip angle", HIP, repMin, { min: 150, drift: -10 }, ["Bent at the hips", "you bend at the hips", "you bend at the hips more"], "Keep your body in one straight line from shoulders to feet.", LYING),
    rule("depth", "Body angle at the bottom", { kind: "elevation", from: "shoulder", to: "ankle" }, atTurn, { max: 30, drift: 10 }, ["Didn't lower far enough", "you don't lower far enough", "you lower less far"], "Lower until your body is close to the bench.", LYING),
  ], { setup: LYING }),
  pattern("frontLeverRaise", "front lever raise", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    rule("bodyLine", "Lowest hip angle", HIP, repMin, { min: 150, drift: -10 }, ["Bent at the hips", "you bend at the hips", "you bend at the hips more"], "Keep your body straight as you raise it.", HANGING),
    rule("height", "Body angle at the top", { kind: "elevation", from: "shoulder", to: "ankle" }, atTurn, { min: -20, drift: -10 }, ["Body stopped below level", "you don't raise your body to level", "your body stops lower"], "Raise your body until it's level with the floor.", HANGING),
  ], { setup: HANGING }),
  pattern("tatePress", "Tate press", "front", { point: "L.wrist", axis: "y", startsAt: "top" }, [
    rule("depthL", "Left elbow angle at the bottom", ang("L.shoulder", "L.elbow", "L.wrist"), atTurn, { max: 100, drift: 15 }, ["Left arm didn't lower", "your left elbow doesn't bend far enough", "your left elbow bends less"], "Lower the dumbbells to your chest by bending your elbows out.", "Film from your feet, both arms in frame."),
    rule("depthR", "Right elbow angle at the bottom", ang("R.shoulder", "R.elbow", "R.wrist"), atTurn, { max: 100, drift: 15 }, ["Right arm didn't lower", "your right elbow doesn't bend far enough", "your right elbow bends less"], "Lower the dumbbells to your chest by bending your elbows out.", "Film from your feet, both arms in frame."),
    rule("lockoutL", "Left elbow angle at the top", ang("L.shoulder", "L.elbow", "L.wrist"), atEnd, { min: 150, drift: -10 }, ["Left arm didn't straighten", "your left arm doesn't straighten at the top", "your left arm straightens less"], "Press until your arms are straight.", "Film from your feet, both arms in frame."),
  ], { setup: "Film from your feet, at bench height, both arms in frame.", cantSee: "This view can't see how far the dumbbells travel toward your head." }),

  // ---------- Group C (Dec 22): one arm or one leg (the engine follows the working side), bent-over from the front,
  // two-phase reps, lowering-only reps ----------
  pattern("singleArmLateralRaise", "one-arm lateral raise", "front", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("height", "Arm height at the top", ang("elbow", "shoulder", "hip"), atTurn, { min: 70, drift: -15 }, ["Didn't reach shoulder height", "your arm doesn't reach shoulder height", "your arm stops lower"], "Raise until your arm is about level with your shoulder.", "Face the camera square on."),
    rule("sway", "Side-to-side torso movement", { kind: "lean", from: "midHip", to: "midShoulder" }, repRange, { max: 12, drift: 8 }, ["Leaned to lift", "you lean away to lift the weight", "you lean more"], "Stand tall and lift with your shoulder.", "Face the camera square on."),
  ]),
  pattern("singleArmCrossover", "one-arm cable crossover", "front", { point: "wrist", span: ["wrist", "midShoulder"], axis: "x", startsAt: "top" }, [
    rule("close", "Hand at full squeeze", { kind: "spanRatio", a: ["wrist", "midShoulder"], b: ["L.shoulder", "R.shoulder"] }, atTurn, { max: 0.5, drift: 0.2 }, ["Didn't bring the hand across", "you don't bring your hand across to the middle", "your hand stops further out"], "Bring your hand across to the middle of your chest.", "Face the camera square on, the working arm in frame."),
    rule("elbows", "Elbow movement", ang("shoulder", "elbow", "wrist"), repRange, { max: 35, drift: 10 }, ["Bent and straightened the arm", "you bend and straighten your arm", "your elbow moves more"], "Keep a fixed, slight bend in your elbow.", "Keep the working arm in frame."),
  ]),
  pattern("singleArmReverseFly", "one-arm reverse fly", "front", { point: "wrist", span: ["wrist", "midShoulder"], axis: "x", startsAt: "bottom" }, [
    rule("open", "Hand at full pull", { kind: "spanRatio", a: ["wrist", "midShoulder"], b: ["L.shoulder", "R.shoulder"] }, atTurn, { min: 1.2, drift: -0.2 }, ["Didn't pull wide", "you don't pull your arm out wide", "your arm stops less wide"], "Pull your arm out until it's in line with your shoulders.", "Face the camera square on, the working arm in frame."),
    rule("elbows", "Elbow movement", ang("shoulder", "elbow", "wrist"), repRange, { max: 35, drift: 10 }, ["Bent and straightened the arm", "you bend and straighten your arm", "your elbow moves more"], "Keep your elbow softly bent and move from the shoulder.", "Keep the working arm in frame."),
  ]),
  pattern("tricepsKickback", "triceps kickback", "side", { point: "wrist", axis: "y", startsAt: "bottom" }, [
    rule("lockout", "Elbow angle at the top", ELBOW, atTurn, { min: 150, drift: -10 }, ["Didn't straighten the arm", "you don't fully straighten your arm", "your arm straightens less"], "Extend until your arm is straight back.", "Film from the working arm's side."),
    rule("upperArmStill", "Upper-arm movement", SHOULDER, repRange, { max: 25, drift: 10 }, ["Upper arm swung", "your upper arm swings", "your upper arm swings more"], "Pin your upper arm to your side; only your forearm moves.", "Film from the working arm's side."),
  ], { setup: "Film from the side, your working arm toward the camera, whole body in frame." }),
  pattern("kickbackFloor", "donkey kickback", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    rule("extend", "Hip angle at the top", HIP, atTurn, { min: 150, drift: -10 }, ["Didn't kick all the way back", "you don't drive your leg back to in line with your body", "your leg stops lower"], "Drive your heel back and up until your thigh is in line with your body.", "Film from the working leg's side, at floor level."),
  ], { setup: "Film from the side at floor level, your working leg toward the camera.", cantSee: "This side view can't see your lower back arching or your hips rotating." }),
  pattern("kickbackStanding", "standing kickback", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    { id: "back", label: "Knee behind hip at the top", unit: "shins", measure: { kind: "offsetX", a: "knee", b: "hip", scale: "shin" }, at: "turn", rule: { max: -0.25, drift: 0.12 },
      cue: { fault: "Short kick", you: "you don't drive your leg back far enough", youDrift: "your leg goes back less far", cue: "Drive your leg back behind you, squeezing your glute.", filming: "Film from the working leg's side." } },
    rule("torsoStill", "Torso movement during the rep", TORSO, repRange, { max: 15, drift: 8 }, ["Leaned to swing the leg", "you lean forward to swing your leg", "you lean more"], "Keep your torso still; only your leg moves.", sideOn),
  ], { setup: "Film from the side, your working leg toward the camera, whole body in frame.", cantSee: "This side view can't see your lower back arching or your hips rotating." }),
  pattern("calfRaiseSingle", "one-leg calf raise", "side", { point: "hip", axis: "y", startsAt: "bottom" }, [
    rule("height", "Body rise", { kind: "y", point: "hip", scale: "shin" }, riseMax("rep"), { min: 0.1, drift: -0.05 }, ["Didn't rise onto the toes", "you don't rise onto your toes", "you rise less high"], "Push up as high as you can onto the ball of your foot.", "Keep both feet fully in frame at ankle height.", "shins"),
  ], { cantSee: "This side view can't see your ankle rolling in or out." }),
  pattern("stepUp", "step-up", "side", { point: "hip", axis: "y", startsAt: "bottom" }, [
    rule("height", "Step height", { kind: "y", point: "hip", scale: "shin" }, riseMax("rep"), { min: 0.5, drift: -0.15 }, ["Didn't step all the way up", "you don't step all the way up", "you step up less high"], "Stand all the way up on the box.", "Keep the box and your whole body in frame."),
    rule("upright", "Torso lean at the top", TORSO, atTurn, { max: 25, drift: 10 }, ["Leaned forward at the top", "you lean forward at the top", "you lean further forward at the top"], "Finish standing tall on the box.", sideOn),
  ], { cantSee: "This side view can't see your knee caving in, or how much you push off the back foot." }),
  { ...pattern("pistol", "pistol squat", "side", { point: "hip", axis: "y", startsAt: "top" }, [
    { id: "depth", label: "Depth (thigh vs horizontal)", unit: "°", measure: { kind: "elevation", from: "knee", to: "hip" }, at: "turn", rule: { max: 10, drift: 8 },
      cue: { fault: "Stopped short of parallel", you: "you stop short of parallel", youDrift: "you squat less deep", cue: "Sit down on your standing leg until your hip is level with your knee.", filming: "Film from the standing leg's side." } },
  ], { cantSee: "This side view can't see your standing knee caving in." }), pickSide: { by: "ankle", pick: "still" } },
  pattern("hipAbductionStanding", "standing hip abduction", "front", { point: "ankle", span: ["ankle", "midHip"], axis: "x", startsAt: "bottom" }, [
    rule("open", "Foot out at the top", { kind: "spanRatio", a: ["ankle", "midHip"], b: ["L.hip", "R.hip"] }, atTurn, { min: 1.3, drift: -0.25 }, ["Didn't lift the leg out", "you don't lift your leg out far enough", "your leg goes out less"], "Lift your leg out to the side, toes pointing forward.", "Face the camera square on, both feet in frame."),
    rule("sway", "Side-to-side torso movement", { kind: "lean", from: "midHip", to: "midShoulder" }, repRange, { max: 12, drift: 8 }, ["Leaned to lift", "you lean over to lift your leg", "you lean more"], "Stand tall; move only your leg.", "Face the camera square on."),
  ], { cantSee: "This front view can't see your hips rotating or the leg drifting forward." }),
  pattern("hipAdductionStanding", "standing hip adduction", "front", { point: "ankle", span: ["ankle", "midHip"], axis: "x", startsAt: "top" }, [
    rule("close", "Foot at the middle", { kind: "spanRatio", a: ["ankle", "midHip"], b: ["L.hip", "R.hip"] }, atTurn, { max: 0.6, drift: 0.2 }, ["Didn't bring the leg in", "you don't bring your leg in to the middle", "your leg comes in less"], "Bring your leg in across the middle.", "Face the camera square on, both feet in frame."),
    rule("sway", "Side-to-side torso movement", { kind: "lean", from: "midHip", to: "midShoulder" }, repRange, { max: 12, drift: 8 }, ["Leaned to pull", "you lean over to pull your leg in", "you lean more"], "Stand tall; move only your leg.", "Face the camera square on."),
  ], { cantSee: "This front view can't see your hips rotating." }),
  pattern("clamshell", "clamshell", "front", { point: "knee", axis: "y", startsAt: "bottom" }, [
    rule("open", "Knee lift", { kind: "y", point: "knee", scale: "shin" }, riseMax("rep"), { min: 0.3, drift: -0.12 }, ["Didn't open far", "you don't open your knee far enough", "your knee opens less"], "Open your top knee as far as you can without rolling back.", "Film from in front of you at floor level."),
  ], { setup: "Film from in front of you at floor level, lying on your side, both knees in frame.", cantSee: "This view can't see your hips rolling back, the most common fault." }),
  pattern("legCurlStanding", "standing leg curl", "side", { point: "ankle", axis: "y", startsAt: "bottom" }, [
    rule("curl", "Knee angle at full curl", KNEE, atTurn, { max: 90, drift: 15 }, ["Short curl", "you cut the curl short", "you curl less far"], "Curl until your knee bends past a right angle.", "Film from the working leg's side."),
    rule("thighStill", "Thigh movement", HIP, repRange, { max: 20, drift: 10 }, ["Thigh swung", "your thigh swings forward", "your thigh swings more"], "Keep your thigh still and move only your lower leg.", sideOn),
  ]),
  { ...pattern("hipThrustSingle", "one-leg hip thrust", "side", { point: "hip", axis: "y", startsAt: "bottom" }, [
    rule("lockout", "Hip angle at the top", HIP, atTurn, { min: 160, drift: -10 }, ["Didn't reach full hip extension", "you don't reach full hip extension", "your hips finish lower"], "Drive your hips up until your body is straight from shoulders to knee.", "Film from the planted leg's side."),
  ], { cantSee: "This side view can't see your hips tilting to one side." }), pickSide: { by: "ankle", pick: "still" } },
  { ...pattern("hingeTopSingle", "one-leg Romanian deadlift", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    rule("hinge", "Torso tilt at the bottom", TORSO, atTurn, { min: 45, drift: -12 }, ["Hinged less than a full range", "you don't hinge far enough", "you hinge less far"], "Push your hips back until your torso tilts well forward.", "Film from the standing leg's side."),
    rule("lockout", "Hip angle at the top", HIP, atEnd, { min: 160, drift: -10 }, ["Didn't finish at the hips", "you don't finish tall at the hips", "you finish less tall at the hips"], "Squeeze your glutes to stand fully tall.", sideOn),
  ], { cantSee: "This side view can't see your hips opening up or rotating." }), pickSide: { by: "ankle", pick: "still" } },
  pattern("reverseFlyBent", "bent-over reverse fly", "front", { point: "L.wrist", span: ["L.wrist", "R.wrist"], axis: "x", startsAt: "bottom" }, [
    rule("open", "Wrist spread at full pull", WRIST_SPAN, atTurn, { min: 2.0, drift: -0.3 }, ["Didn't pull the arms wide", "you don't pull your arms wide", "you pull your arms less wide"], "Pull your arms out wide until they're in line with your shoulders.", "Film from straight in front at head height, both arms in frame."),
    rule("elbowsL", "Left elbow movement", ang("L.shoulder", "L.elbow", "L.wrist"), repRange, { max: 35, drift: 10 }, ["Bent and straightened the left arm", "you bend and straighten your left arm", "your left elbow moves more"], "Keep your elbows softly bent and move from the shoulders.", "Keep both arms in frame."),
    rule("elbowsR", "Right elbow movement", ang("R.shoulder", "R.elbow", "R.wrist"), repRange, { max: 35, drift: 10 }, ["Bent and straightened the right arm", "you bend and straighten your right arm", "your right elbow moves more"], "Keep your elbows softly bent and move from the shoulders.", "Keep both arms in frame."),
  ], { setup: "Film from straight in front at head height, bent over toward the camera, both arms in frame.", cantSee: "This front view can't see your back rounding or your torso rising as you pull." }),
  pattern("thruster", "thruster", "side", { point: "hip", axis: "y", startsAt: "top" }, [
    rule("depth", "Depth (thigh vs horizontal)", { kind: "elevation", from: "knee", to: "hip" }, atTurn, { max: 10, drift: 8 }, ["Stopped short of parallel", "you stop short of parallel", "you squat less deep"], "Squat until your hips are level with your knees.", "Film at hip height, the weight in frame overhead."),
    rule("lockout", "Elbow angle overhead", ELBOW, { over: "ascentPlus", reduce: "max" }, { min: 155, drift: -10 }, ["Didn't lock out overhead", "you don't lock out overhead", "your arms straighten less overhead"], "Drive straight from the squat into a full lockout overhead.", "Film far enough back that the weight stays in frame overhead."),
  ], { cantSee: "This side view can't see your knees caving in, or the weight drifting to one side." }),
  pattern("squatRow", "squat row", "side", { point: "hip", axis: "y", startsAt: "top" }, [
    rule("depth", "Depth (thigh vs horizontal)", { kind: "elevation", from: "knee", to: "hip" }, atTurn, { max: 10, drift: 8 }, ["Stopped short of parallel", "you stop short of parallel", "you squat less deep"], "Squat until your hips are level with your knees.", sideOn),
    rule("row", "Elbow angle at full row", ELBOW, { over: "ascentPlus", reduce: "min" }, { max: 100, drift: 15 }, ["Short row", "you don't finish the row", "you row less far"], "Stand and pull the handle all the way to your torso.", sideOn),
  ]),
  pattern("negativePullUp", "negative pull-up", "side", { point: "shoulder", axis: "y", startsAt: "top" }, [
    { id: "control", label: "Time spent lowering", unit: "s", measure: { kind: "duration" }, over: "descent", rule: { min: 2, drift: -1 },
      cue: { fault: "Dropped too fast", you: "you drop too fast", youDrift: "you lower faster", cue: "Lower slowly, taking at least a few seconds on the way down.", filming: HANGING } },
    rule("hang", "Elbow angle at the bottom", ELBOW, atTurn, { min: 150, drift: -10 }, ["Didn't lower to a full hang", "you don't lower to a full hang", "your arms stay more bent at the bottom"], "Lower all the way to straight arms.", HANGING),
  ], { setup: HANGING }),

  // ---------- Group D (Dec 22): timed holds. One "rep" is the hold; its turn is where form broke (holdReps). ----------
  hold("plank", "plank", "side", "a straight plank", [{ measure: { kind: "elevation", from: "ankle", to: "shoulder" }, min: -30, max: 45 }], [
    rule("bodyLine", "Body line (shoulder, hip, ankle)", ang("shoulder", "hip", "ankle"), atTurn, { min: 160 }, ["Hips sagged or piked", "your hips sag or pike", undefined], "Brace your abs and squeeze your glutes so your body stays in one straight line.", LYING),
  ], { setup: LYING }),
  hold("sidePlank", "side plank", "front", "a straight side plank", [{ measure: { kind: "elevation", from: "L.ankle", to: "midShoulder" }, min: -10, max: 60 }], [
    rule("bodyLine", "Body line (shoulders, hips, ankle)", ang("midShoulder", "midHip", "L.ankle"), atTurn, { min: 160 }, ["Hips dropped", "your hips drop toward the floor", undefined], "Push your hips up so your body stays in one straight line.", "Film from in front of you at floor level."),
  ], { setup: "Film from in front of you at floor level, your whole body in frame.", cantSee: "This view can't see your hips rolling forward or back." }),
  hold("reversePlank", "reverse plank", "side", "a straight reverse plank", [{ measure: { kind: "elevation", from: "ankle", to: "shoulder" }, min: -10, max: 50 }], [
    rule("bodyLine", "Body line (shoulder, hip, ankle)", ang("shoulder", "hip", "ankle"), atTurn, { min: 160 }, ["Hips sagged", "your hips sag", undefined], "Drive your hips up so your body stays in one straight line.", LYING),
  ], { setup: LYING }),
  hold("wallSit", "wall sit", "side", "a wall sit", [{ measure: KNEE, max: 135 }], [
    rule("depth", "Thigh angle (vs horizontal)", { kind: "elevation", from: "knee", to: "hip" }, atTurn, { max: 20 }, ["Slid up the wall", "you slide up the wall", undefined], "Keep your thighs about level with the floor.", sideOn),
    rule("upright", "Torso lean", TORSO, atTurn, { max: 20 }, ["Leaned off the wall", "you lean forward off the wall", undefined], "Keep your back flat against the wall.", sideOn),
  ]),
  hold("deadHang", "dead hang", "side", "a dead hang", [{ measure: { kind: "elevation", from: "shoulder", to: "wrist" }, min: 50 }], [
    rule("arms", "Elbow angle", ELBOW, atTurn, { min: 150 }, ["Bent the arms", "you bend your elbows", undefined], "Hang with your arms fully straight.", HANGING),
  ], { setup: HANGING }),
  hold("lSit", "L-sit", "side", "an L-sit", [{ measure: HIP, max: 130 }, { measure: { kind: "elevation", from: "hip", to: "ankle" }, min: -45 }], [
    rule("legsUp", "Leg angle (vs horizontal)", { kind: "elevation", from: "hip", to: "ankle" }, atTurn, { min: -15 }, ["Legs dropped", "your legs drop below level", undefined], "Keep your legs straight out, about level with the floor.", sideOn),
    rule("knees", "Knee angle", KNEE, atTurn, { min: 150 }, ["Bent the knees", "you bend your knees", undefined], "Lock your knees straight.", sideOn),
  ]),
  hold("frontLever", "front lever", "side", "a front lever", [{ measure: { kind: "elevation", from: "shoulder", to: "ankle" }, min: -50 }, { measure: { kind: "elevation", from: "shoulder", to: "wrist" }, min: 20 }], [
    rule("level", "Body angle (vs horizontal)", { kind: "elevation", from: "shoulder", to: "ankle" }, atTurn, { min: -15 }, ["Body dropped", "your body drops below level", undefined], "Keep your body level with the floor.", HANGING),
    rule("bodyLine", "Hip angle", HIP, atTurn, { min: 155 }, ["Bent at the hips", "you bend at the hips", undefined], "Keep a straight line from shoulders to feet.", HANGING),
  ], { setup: HANGING }),
  hold("handstand", "handstand", "side", "a handstand", [{ measure: { kind: "elevation", from: "shoulder", to: "ankle" }, min: 45 }], [
    rule("vertical", "Body angle (vs horizontal)", { kind: "elevation", from: "shoulder", to: "ankle" }, atTurn, { min: 70 }, ["Leaned off vertical", "you lean off vertical", undefined], "Stack your hips and feet over your hands.", "Film from the side, your whole body in frame."),
    rule("bodyLine", "Body line (shoulder, hip, ankle)", ang("shoulder", "hip", "ankle"), atTurn, { min: 155 }, ["Arched or piked", "you arch or pike", undefined], "Squeeze your glutes and keep one straight line.", sideOn),
  ]),
  hold("hollowRock", "hollow hold", "side", "a hollow position", [{ measure: { kind: "elevation", from: "ankle", to: "shoulder" }, min: -40, max: 40 }], [
    rule("shouldersUp", "Shoulder lift (vs horizontal)", { kind: "elevation", from: "hip", to: "shoulder" }, atTurn, { min: 8 }, ["Shoulders dropped", "your shoulders drop to the floor", undefined], "Keep your shoulders and legs off the floor, lower back pressed down.", LYING),
    rule("legsUp", "Leg lift (vs horizontal)", { kind: "elevation", from: "hip", to: "ankle" }, atTurn, { min: 5 }, ["Legs dropped", "your legs drop to the floor", undefined], "Keep your legs up off the floor.", LYING),
  ], { setup: LYING, cantSee: "This side view can't see your lower back lifting off the floor." }),
  hold("superman", "superman", "side", "a superman", [{ measure: { kind: "elevation", from: "ankle", to: "shoulder" }, min: -35, max: 35 }], [
    rule("chestUp", "Chest lift (vs horizontal)", { kind: "elevation", from: "hip", to: "shoulder" }, atTurn, { min: 8 }, ["Chest dropped", "your chest drops", undefined], "Lift your chest and arms off the floor.", LYING),
    rule("legsUp", "Leg lift (vs horizontal)", { kind: "elevation", from: "hip", to: "ankle" }, atTurn, { min: 3 }, ["Legs dropped", "your legs drop", undefined], "Lift your legs off the floor.", LYING),
  ], { setup: LYING }),
];

const byId = new Map(PATTERNS.map((p) => [p.id, p]));
export const patternById = (id: string) => byId.get(id);

/**
 * Group E: Hevy exercises Forma can't judge by counting reps on a phone camera, with the one-line reason
 * the app shows. Matched before any pattern. Reviewed with Bryan, Dec 22.
 */
const CANT: [RegExp, string][] = [
  [/^(aerobics|air bike|battle ropes|bear crawl|boxing|climbing|cycling|elliptical trainer|hiit|high knees|high knee skips|hiking|jump rope|lateral band walks|mountain climber|recumbent bike|rowing machine|running|skating|ski erg|skiing|sled pull|sled push|snowboarding|spinning|sprints|stair machine.*|swimming|treadmill|walking)$/,
    "Cardio and sports have no reps for Forma to count and judge."],
  [/farmer|carry/, "In a carry you walk out of the camera's view."],
  [/stretch|^(yoga|pilates|warm up|downward dog)$/, "Stretches and classes have no reps to judge."],
  [/jump(?!.*shrug)|burpee|ball slam|wall ball|throw/, "Jumps and throws are too fast for 15 frames a second, and you leave the ground."],
  [/\bclean\b|snatch|jerk|press under|high pull|muscle up|kipping|jump shrug/, "Olympic and ballistic lifts are too fast, with several phases in one rep."],
  [/russian twist|cable twist|landmine 180|torso rotation|pallof|bicycle crunch|elbow to knee|renegade row|shoulder taps/,
    "The main fault is twisting, which one camera angle can't measure."],
  [/around the world|halo|turkish get up|^spiderman$/, "Circling and get-up moves have no single range of motion to judge."],
  [/ab scissors|flutter kicks|heel taps|oblique crunch/, "Small alternating moves have no clear full rep to judge."],
  [/wrist/, "The movement is in the hand, and Forma tracks only the wrist joint."],
  [/^21s/, "Partial reps are the point of this one, so full-range rules don't apply."],
];

/** Why Forma can't check this Hevy exercise at all (group E), or null. */
export function cantCheck(title: string): string | null {
  const s = title.toLowerCase();
  return CANT.find(([re]) => re.test(s))?.[1] ?? null;
}

/**
 * Which pattern fits a Hevy exercise, from its title. null = no built-in rules: group E (see cantCheck),
 * timed holds, one-leg and one-arm front-view moves, and anything these rules don't recognize.
 * Order matters: specific rules first. Never widen a match just to cover more: a wrong judgment is
 * worse than none.
 */
export function classify(title: string): string | null {
  const s = title.toLowerCase();
  const has = (re: RegExp) => re.test(s);
  if (cantCheck(title)) return null;
  if (has(/plank (push ?up|up.?down)/)) return "plankPushUp";
  if (has(/scapular pull/)) return "scapPull";
  // Group D (Dec 22): timed holds
  if (has(/^plank$/)) return "plank";
  if (has(/side plank/)) return "sidePlank";
  if (has(/reverse plank/)) return "reversePlank";
  if (has(/wall sit/)) return "wallSit";
  if (has(/dead hang/)) return "deadHang";
  if (has(/l-sit/)) return "lSit";
  if (has(/front lever hold/)) return "frontLever";
  if (has(/handstand hold/)) return "handstand";
  if (has(/hollow (rock|hold)/)) return "hollowRock";
  if (has(/^superman$/)) return "superman";
  if (has(/plank|hold|\bhang\b/)) return null; // other holds Forma doesn't know
  if (has(/isometric/)) return null;
  // Group C (Dec 22): one leg or one arm, followed on the working side (chooseSide); two-phase and lowering-only reps.
  if (has(/negative pull ?up/)) return "negativePullUp";
  if (has(/pistol/)) return "pistol";
  if (has(/step up/)) return "stepUp";
  if (has(/single leg/) && has(/calf/)) return "calfRaiseSingle";
  if (has(/single leg/) && has(/glute bridge|hip thrust/)) return "hipThrustSingle";
  if (has(/single leg romanian|single leg rdl/)) return "hingeTopSingle";
  if (has(/single leg extension/)) return "legExtension";
  if (has(/single leg press/)) return "legPress";
  if (has(/standing leg curl/)) return "legCurlStanding";
  if (has(/hip abduction \(cable\)|^lateral leg raises?$/)) return "hipAbductionStanding"; // Hevy's "Lateral Leg Raises" demo is a standing sideways leg lift
  if (has(/hip adduction \(cable\)/)) return "hipAdductionStanding";
  if (has(/clamshell/)) return "clamshell";
  if (has(/single arm lateral raise/)) return "singleArmLateralRaise";
  if (has(/single arm cable crossover/)) return "singleArmCrossover";
  if (has(/reverse fly single arm/)) return "singleArmReverseFly";
  if (has(/triceps? kickback/)) return "tricepsKickback";
  if (has(/glute kickback on floor|standing cable glute kickback/)) return "kickbackFloor"; // Hevy's "standing cable" one is a donkey kickback on all fours
  if (has(/glute kickback|rear kick/)) return "kickbackStanding";
  if (has(/rear delt reverse fly \(dumbbell\)|chest supported reverse fly/)) return "reverseFlyBent";
  if (has(/thruster|squat and press/)) return "thruster";
  if (has(/squat row/)) return "squatRow";
  // Not yet: sides alternate every rep, or the working side can't be told.
  if (has(/single leg|one leg|lateral (lunge|squat)|bird dog|dead bug|fire hydrant|chest supported y raise/)) return null;
  if (has(/single arm|one arm/) && has(/lateral raise|crossover|fly|push ?up/)) return null;
  if (has(/cross body|pinwheel|neck/)) return null; // forearm crosses toward the camera; neck isn't a curl

  // Group B (Dec 22)
  if (has(/leg press/)) return "legPress";
  if (has(/calf press|calf extension/)) return "calfPress";
  if (has(/face pull/)) return "facePull";
  if (has(/upright row/)) return "uprightRow";
  if (has(/cable crunch|crunch \(machine\)/)) return "crunchKneeling";
  if (has(/reverse crunch/)) return "reverseCrunch";
  if (has(/crunch|^toe touch$/)) return "crunch";
  if (has(/jackknife sit up|^v up$/)) return "vUp";
  if (has(/sit up/)) return "sitUp";
  if (has(/jack knife/)) return "jackknife";
  if (has(/reverse hyper/)) return "reverseHyper";
  if (has(/back extension/)) return has(/machine/) ? "backExtensionMachine" : "backExtension";
  if (has(/nordic|glute ham raise/)) return "hamstringLower";
  if (has(/hip abduction/)) return has(/machine/) ? "hipAbduction" : null; // the cable version is one leg at a time
  if (has(/hip adduction/)) return has(/machine/) ? "hipAdduction" : null;
  if (has(/pullover/)) return has(/machine/) ? "pulloverMachine" : "pullover";
  if (has(/toes to bar/)) return "toesToBar";
  if (has(/side bend/)) return "sideBend";
  if (has(/dip machine|seated triceps press/)) return "dipMachine"; // Hevy's "Seated Triceps Press" is a plate-loaded dip machine
  if (has(/overhead curl/)) return "overheadCurl";
  if (has(/drag curl/)) return "dragCurl";
  if (has(/pike push ?up/)) return "pikePushUp";
  if (has(/ab wheel/)) return "abWheel";
  if (has(/standing y raise/)) return "yRaise";
  if (has(/overhead plate raise/)) return "overheadRaise";
  if (has(/plate press|svend press/)) return "frontPress";
  if (has(/sissy squat/)) return "sissySquat";
  if (has(/frog pump/)) return "frogPump";
  if (has(/dragon ?fl(ag|y)/)) return "dragonFlag"; // Hevy's "Dragonfly" demo is the dragon flag
  if (has(/front lever raise/)) return "frontLeverRaise";
  if (has(/wide-elbow triceps press|tate press/)) return "tatePress"; // elbows flare sideways: filmed from the feet
  if (has(/inverted row/) || (has(/low row/) && has(/suspension/))) return "invertedRow";

  if (has(/seated calf raise/)) return "calfRaiseSeated";
  if (has(/calf raise/)) return "calfRaise";
  if (has(/shrug/)) return "shrug";
  if (has(/pull ?aparts?/)) return "reverseFly"; // a standing reverse fly with a band
  if (has(/reverse fly/)) return has(/machine|cable/) && !has(/single arm/) ? "reverseFly" : null; // bent-over dumbbell: torso position fits no view
  if (has(/chest fly|flys?|crossover|pec deck|butterfly/) && !has(/dragonfly/))
    return has(/dumbbell/) ? "flyLying" : "flyStanding";

  if (has(/lateral raise|side raise/)) return "lateralRaise";
  if (has(/front raise/)) return "frontRaise";
  if (has(/leg extension/)) return "legExtension";
  if (has(/lying leg curl/)) return "legCurlLying";
  if (has(/leg curl/) && !has(/standing/)) return "legCurlSeated"; // standing curls start from the other end, one leg at a time
  if (has(/preacher|spider|concentration/) && has(/curl/)) return "curlSupported";
  if (has(/curl/) && has(/suspension/)) return "curlSuspension"; // the hands stay up at the straps and the body moves
  if (has(/curl/) && !has(/wrist|nordic|leg|drag|overhead/)) return "curl"; // drag curls move the elbows back on purpose; overhead curls face the side view end-on
  if (has(/push ?down|press ?down/)) return "tricepsPushdown";
  if (has(/skull|triceps? extension|overhead extension|french press|jm press/)) return "tricepsOverhead";
  if (has(/straight arm (lat )?pulldown/)) return "straightArmPulldown";
  if (has(/pull ?up|chin ?up/)) return "pullUp";
  if (has(/pulldown|pull down|vertical traction/)) return "pulldown";
  if (has(/inverted row|suspension/) && has(/\brows?\b/)) return null; // the hands hold still; the body moves
  if (has(/\brows?\b/) && has(/seated|cable|machine|iso-lateral|low row/) && !has(/bent over|upright/)) return "rowSeated";
  if (has(/\brows?\b/) && !has(/upright|squat row|renegade/)) return "rowBent"; // includes chest-supported rows: the torso stays on the pad
  if (has(/push ?up/) && !has(/pike/)) return "pushUp"; // a pike push-up keeps the hips bent on purpose
  if (has(/chest press/) && has(/machine|seated|band/)) return "pressSeated"; // standing band press: hands move across, like the machine
  if (has(/bench press|floor press|chest press|dumbbell press|incline press|decline press|squeeze press|hex press/) && !has(/shoulder/)) return "horizontalPress";
  if (has(/overhead press|shoulder press|military press|arnold|push press|landmine press/)) return "verticalPress";
  if (has(/\bdips?\b/) && !has(/hip|machine/)) return "dip"; // dip machine: the shoulders stay on the seat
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
    return rule(m.id, m.label, measure, read, r, [m.fault, m.you || undefined, m.youDrift || undefined], m.cue, m.filming, unit);
  });
  const signal: Signal = { point: d.signal.point as PointRef, axis: d.signal.axis, startsAt: d.signal.startsAt, ...(d.signal.span && { span: d.signal.span as [PointRef, PointRef] }) };
  return pattern("ai", d.name, d.view, signal, metrics);
}
