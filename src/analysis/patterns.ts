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

/** words: the fault, then its second-person phrases for a limit and for a change from the baseline rep (see Cue). */
type Words = [fault: string, you: string | undefined, youDrift: string | undefined];
function rule(id: string, label: string, measure: Measure, read: Read, r: MetricDef["rule"], [fault, you, youDrift]: Words, cue: string, filming: string, unit: MetricDef["unit"] = "°"): MetricDef {
  return { id, label, unit, measure, ...read, rule: r, cue: { fault, cue, filming, ...(you && { you }), ...(youDrift && { youDrift }) } };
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
  if (has(/plank|hold|\bhang\b|wall sit|hollow rock|^superman$/)) return null; // timed holds
  if (has(/negative|scapular|isometric/)) return null;
  // One leg: a side view may be tracking the free leg. One arm in a front view: the rules check both arms.
  if (has(/single leg|one leg|pistol|step up|lateral (lunge|squat|leg raise)/)) return null;
  if (has(/single arm|one arm/) && has(/lateral raise|crossover|fly|push ?up/)) return null;
  if (has(/cross body|pinwheel|neck/)) return null; // forearm crosses toward the camera; neck isn't a curl

  if (has(/calf press|calf extension/)) return null; // leg-press-style machine: a different movement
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
