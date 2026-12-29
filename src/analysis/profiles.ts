import type { Lift } from "../../convex/shared";
import { IDEAL } from "./ideal";
import type { Profile } from "./profile";

// Expert profiles: metric tables from the plan, as config. Cue text and accessories are
// Claude's draft for Bryan's review; accessory titles are exact Hevy templates (checked Dec 20).
// Limits marked "mannequin" in the plan use drift only until the mannequin value is measured
// (plan risk table: drift vs rep 1 still finds breakdowns without an exact ideal).

export const SQUAT: Profile = {
  id: "squat",
  hevyTitle: "Squat (Barbell)",
  view: "side",
  signal: { point: "hip", axis: "y", startsAt: "top" },
  needs: ["shoulder", "wrist", "hip", "knee", "ankle", "heel", "toe"],
  setup: "Film from the side, camera at hip height, 3 to 4 m away. Keep your whole body in frame, both feet included.",
  cantSee: "This side view can't see knee cave, hip shift or lower-back rounding.",
  notChecked: "Depth isn't checked yet: a plate in front of your shoulders can make Forma misread it.",
  metrics: [
    {
      id: "depth", label: "Depth (thigh vs horizontal)", unit: "°",
      measure: { kind: "elevation", from: "knee", to: "hip" }, at: "turn",
      // Paused Dec 29: a plate over the shoulders makes MediaPipe read depth 17-20° shallow on the guide videos.
      rule: { max: 0, experimental: true },
      cue: {
        fault: "Stopped above parallel",
        cue: "Sit down between your heels until your hip crease drops below your knees.",
        accessory: "Box Squat (Barbell)",
        filming: "Film at hip height from exactly side-on. A camera above hip height makes depth look shallower.",
        you: "you stop above parallel",
      },
    },
    {
      id: "torsoLean", label: "Torso lean", unit: "°",
      measure: { kind: "lean", from: "hip", to: "shoulder" }, at: "turn",
      rule: { min: IDEAL.squat.torsoLeanBottom - 10, max: IDEAL.squat.torsoLeanBottom + 10, drift: 8 },
      faultHigh: "More forward lean than Hevy's demo",
      faultLow: "More upright than Hevy's demo",
      cue: {
        fault: "Torso lean outside Hevy's demo range",
        cue: "Brace before each rep and keep your chest proud on the way down, so the bar stays over midfoot.",
        accessory: "Front Squat",
        filming: "Put the camera square to your side. An angled camera changes how much lean shows.",
        youHigh: "you lean further forward than Hevy's demo",
        youLow: "you stay more upright than Hevy's demo",
        youDrift: "you lean further forward",
      },
    },
    {
      id: "hipsLead", label: "Hip rise ÷ chest rise", unit: "×",
      measure: { kind: "riseRatio", lead: "hip", follow: "shoulder", share: 0.3 },
      rule: { max: 1.3, drift: 0.3 },
      cue: {
        fault: "Hips rose before the chest",
        cue: "Drive your upper back into the bar out of the bottom, so hips and chest rise together.",
        accessory: "Pause Squat (Barbell)",
        filming: "Keep your whole body in frame through the bottom, so hips and shoulders are both tracked.",
        you: "your hips rise before your chest",
        youDrift: "your hips rise ahead of your chest more",
      },
    },
    {
      id: "barOverMidfoot", label: "Bar ahead of midfoot", unit: "shins",
      measure: { kind: "offsetX", a: "wrist", b: "midfoot", scale: "shin" }, over: "rep", reduce: "max",
      rule: { max: 0.15, drift: 0.1 },
      cue: {
        fault: "Bar drifted in front of midfoot",
        cue: "Keep the bar over the middle of your foot, with weight through the whole foot rather than the toes.",
        accessory: "Goblet Squat",
        filming: "Keep both feet fully in frame. Forma finds midfoot from your heel and toes.",
        you: "the bar drifts in front of your midfoot",
        youDrift: "the bar drifts further forward",
      },
    },
    {
      id: "heelLift", label: "Heel lift", unit: "shins",
      measure: { kind: "y", point: "heel", scale: "shin" }, over: "rep", relative: true, reduce: "max",
      rule: { max: 0.05, experimental: true },
      cue: {
        fault: "Heels lifted",
        cue: "Keep your heels down and push the floor away through your whole foot.",
        accessory: "Goblet Squat",
        filming: "Keep the camera low enough that your feet are clearly in frame.",
        you: "your heels lift",
      },
    },
  ],
};

export const BENCH: Profile = {
  id: "bench",
  hevyTitle: "Bench Press (Barbell)",
  view: "side",
  signal: { point: "wrist", axis: "y", startsAt: "top" },
  needs: ["shoulder", "elbow", "wrist", "hip"],
  setup: "Film from the side, camera at bench height, level with your shoulder.",
  cantSee: "This side view can't see elbow flare, an uneven press or shoulder-blade position.",
  notChecked: "Bar path and lockout are only compared with your first rep, so a fault on every rep won't show.",
  metrics: [
    {
      id: "touchPoint", label: "Touch point (wrist vs shoulder)", unit: "upper arms",
      measure: { kind: "offsetX", a: "wrist", b: "shoulder", scale: "upperArm" }, at: "turn",
      rule: { drift: 0.1 }, // plan: mannequin ± 0.15, once IDEAL.bench.touchPoint is measured
      cue: {
        fault: "Bar touched lower than on rep 1",
        cue: "Bring the bar to the same spot on your chest every rep, around the bottom of your sternum.",
        accessory: "Bench Press - Close Grip (Barbell)",
        filming: "Keep the camera level with your shoulder so the touch point isn't hidden by the bar.",
        youDrift: "the bar touches lower on your chest",
      },
    },
    {
      id: "barPath", label: "Lockout ahead of shoulder", unit: "upper arms",
      measure: { kind: "offsetX", a: "wrist", b: "shoulder", scale: "upperArm" }, at: "end", abs: true, best: "min",
      rule: { drift: 0.1 }, // plan: ≤ 0.15, paused Dec 29: MediaPipe puts a lying lifter's shoulder 3-6 cm toward the head, more than the limit
      cue: {
        fault: "Bar finished away from over the shoulder",
        cue: "Press back toward your face so the bar finishes over your shoulders.",
        accessory: "Floor Press (Barbell)",
        filming: "Film exactly side-on so the bar's path across your body shows clearly.",
        you: "the bar finishes away from over your shoulders",
        youDrift: "the bar finishes further from over your shoulders",
      },
    },
    {
      id: "lockout", label: "Elbow angle at the top", unit: "°",
      measure: { kind: "angle", a: "shoulder", b: "elbow", c: "wrist" }, at: "end", best: "max",
      rule: { drift: -10 }, // plan: ≥ 165°, paused Dec 29: a straight arm (178°) reads 162-168° on the guide video
      cue: {
        fault: "Soft lockout",
        cue: "Finish every rep with your elbows fully straight before the next one.",
        accessory: "JM Press (Barbell)",
        filming: "Keep your arm in frame at the top; a rack upright in front of it hides the elbow.",
        you: "you don't fully lock out your elbows",
        youDrift: "your elbows straighten less at the top",
      },
    },
    {
      id: "hipsOffBench", label: "Hip rise during the press", unit: "torsos",
      measure: { kind: "y", point: "hip", scale: "torso" }, over: "ascent", relative: true, reduce: "max",
      rule: { max: 0.05 },
      cue: {
        fault: "Hips left the bench",
        cue: "Drive through your feet into the floor while keeping your glutes on the bench.",
        accessory: "Feet Up Bench Press (Barbell)",
        filming: "Keep your hips and the bench in frame.",
        you: "your hips leave the bench",
      },
    },
  ],
};

export const DEADLIFT: Profile = {
  id: "deadlift",
  hevyTitle: "Deadlift (Barbell)",
  view: "side",
  signal: { point: "hip", axis: "y", startsAt: "bottom" },
  needs: ["shoulder", "wrist", "hip", "knee", "ankle"],
  setup: "Film from the side, camera at hip height, with the bar and your whole body in frame.",
  cantSee: "Pose models have no spine points, so spine rounding can't be measured.",
  metrics: [
    {
      id: "setup", label: "Shoulders ahead of the bar at liftoff", unit: "upper arms",
      measure: { kind: "offsetX", a: "shoulder", b: "wrist", scale: "upperArm" }, at: "start",
      rule: { min: 0 },
      cue: {
        fault: "Shoulders behind the bar at liftoff",
        cue: "Set up with your shoulders over or just in front of the bar before you pull.",
        accessory: "Romanian Deadlift (Barbell)",
        filming: "Film exactly side-on at hip height so the bar and shoulders line up honestly.",
        you: "your shoulders start behind the bar",
      },
    },
    {
      id: "hipsShootUp", label: "Torso tilt gained before the knees", unit: "°",
      measure: { kind: "lean", from: "hip", to: "shoulder" }, over: { untilAbove: ["wrist", "knee"] }, relative: true, reduce: "max",
      rule: { drift: 8 }, // plan: mannequin + 10°, once IDEAL.deadlift.torsoChange is measured
      cue: {
        fault: "Hips shot up before the chest",
        cue: "Push the floor away with your legs so your chest and hips rise together off the floor.",
        accessory: "Front Squat",
        filming: "Keep your whole body in frame from liftoff to lockout.",
        youDrift: "your hips shoot up ahead of your chest more",
      },
    },
    {
      id: "barDrift", label: "Bar drift before the knees", unit: "shins",
      measure: { kind: "x", point: "wrist", scale: "shin" }, over: { untilAbove: ["wrist", "knee"] }, relative: true, abs: true, reduce: "max",
      rule: { max: 0.15, drift: 0.1 },
      cue: {
        fault: "Bar drifted away from the legs",
        cue: "Keep the bar dragging up your shins and thighs the whole way.",
        accessory: "Romanian Deadlift (Barbell)",
        filming: "Film exactly side-on; an angled camera makes the bar look further out.",
        you: "the bar drifts away from your legs",
        youDrift: "the bar drifts further from your legs",
      },
    },
    {
      id: "lockoutHip", label: "Hip angle at lockout", unit: "°",
      measure: { kind: "angle", a: "shoulder", b: "hip", c: "knee" }, at: "turn",
      rule: { min: 170, drift: -8 },
      cue: {
        fault: "Soft lockout at the hips",
        cue: "Finish tall: squeeze your glutes until your hips are fully through.",
        accessory: "Hip Thrust (Barbell)",
        filming: "Keep your hips and shoulders in frame at the top.",
        you: "you don't fully lock out your hips",
        youDrift: "your hips lock out less",
      },
    },
    {
      id: "lockoutKnee", label: "Knee angle at lockout", unit: "°",
      measure: { kind: "angle", a: "hip", b: "knee", c: "ankle" }, at: "turn",
      rule: { min: 170, drift: -8 },
      cue: {
        fault: "Soft lockout at the knees",
        cue: "Straighten your knees fully at the top of every rep.",
        accessory: "Rack Pull",
        filming: "Keep your knees in frame and clear of the plates at the top.",
        you: "you don't fully straighten your knees at the top",
        youDrift: "your knees straighten less at the top",
      },
    },
    {
      id: "leanBack", label: "Shoulders behind hips at lockout", unit: "torsos",
      measure: { kind: "offsetX", a: "hip", b: "shoulder", scale: "torso" }, at: "turn",
      rule: { max: 0.1 },
      cue: {
        fault: "Leaned back at lockout",
        cue: "Stand straight at the top instead of leaning back.",
        accessory: "Rack Pull",
        filming: "Film exactly side-on so the lean shows accurately.",
        you: "you lean back at the top",
      },
    },
  ],
};

export const PROFILES: Record<Lift, Profile> = { squat: SQUAT, bench: BENCH, deadlift: DEADLIFT };
