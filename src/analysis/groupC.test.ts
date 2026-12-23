import { expect, test } from "vitest";
import { assess } from "./breakdown";
import { add, front, frontClip, ik, LEN, mix, side, sideClip, sidesClip, FPS } from "./figure";
import { classify, patternById } from "./patterns";
import { chooseSide, profileMetrics, profileReps, rulesOf, type Profile } from "./profile";
import type { PoseRun } from "../pose";
import { buildTrack, type Joint, type Pt } from "./track";
import { synthRun } from "./synth";

// Group C (Dec 22): one arm or one leg (the engine follows the working side), bent-over from the front,
// two-phase reps and lowering-only reps. Good reps pass; the fault from rep 3 is caught at rep 3.

type Pose = Record<Joint, Pt>;
const STAND = { hip: { x: 0.5, y: 0.52 }, torso: 0, thigh: 0, shin: 0, upperArm: 5, forearm: 5 };
const joints = (o: Omit<Pose, "heel" | "toe">): Pose => ({ ...o, heel: add(o.ankle, { x: -0.03, y: -0.02 }), toe: add(o.ankle, { x: 0.09, y: -0.03 }) });
const rad = (d: number) => (d * Math.PI) / 180;
const dir = (a: number, l: number): Pt => ({ x: l * Math.sin(rad(a)), y: -l * Math.cos(rad(a)) }); // from straight down, + forward

function judge(p: Profile, run: PoseRun) {
  const t = chooseSide(buildTrack(run, undefined, p.view), p);
  const reps = profileReps(t, p);
  return { side: t.side, reps, result: assess(profileMetrics(t, reps, p), rulesOf(p)) };
}
function check(id: string, titles: string[], metric: string, run: (fault: boolean) => PoseRun, side?: "left" | "right") {
  for (const title of titles) expect(classify(title), title).toBe(id);
  const p = patternById(id)!;
  const good = judge(p, run(false));
  if (side) expect(good.side, "followed side").toBe(side);
  expect(good.reps, "good reps").toHaveLength(5);
  expect(good.result.reps.map((r) => r.findings.map((f) => f.metric).join("+") || r.status), "good reps").toEqual(Array(5).fill("pass"));
  const bad = judge(p, run(true));
  expect(bad.result.breakdownRep, "breakdown rep").toBe(2);
  expect(bad.result.reps[2].findings.map((f) => f.metric)).toContain(metric);
}

test("triceps kickback filmed from the still arm's side: Forma follows the working arm behind it", () => {
  const arm = (s: number, f: boolean) => ({ upperArm: mix(-80, f ? -120 : -80, s), forearm: mix(0, -80, s) });
  check("tricepsKickback", ["Triceps Kickback (Dumbbell)", "Triceps Kickback (Cable)"], "upperArmStill", (fault) => sidesClip((s, f) => ({
    near: side({ ...STAND, torso: 60 }),
    far: side({ ...STAND, torso: 60, ...arm(s, f) }),
  }), fault), "right");
});

test("a one-arm curl filmed from the other side is judged on the arm that curls, not the still one", () => {
  const p = patternById("curl")!;
  const run = sidesClip((s) => ({ near: side(STAND), far: side({ ...STAND, upperArm: 0, forearm: mix(0, 150, s) }) }), false);
  const r = judge(p, run);
  expect(r.side).toBe("right");
  expect(r.reps).toHaveLength(5);
  expect(r.result.reps.every((x) => x.status === "pass")).toBe(true);
});

test("arms that don't move count no reps: a still limb's jitter isn't judged", () => {
  const still = synthRun(165, (i) => side({ ...STAND, upperArm: 5 + 0.3 * Math.sin(i), forearm: 5 }), { fps: FPS });
  expect(profileReps(buildTrack(still), patternById("curl")!)).toEqual([]);
});

test("one-arm lateral raise: follows the arm that lifts", () => {
  check("singleArmLateralRaise", ["Single Arm Lateral Raise (Cable)"], "height", (fault) => frontClip((s, f) => {
    const a = mix(15, f ? 60 : 85, s);
    return front({ hip: { x: 0.9, y: 0.45 }, arms: { L: { upper: 8, lower: 5 }, R: { upper: a, lower: a } } });
  }, fault), "right");
});

test("one-arm crossover: the hand comes across to the middle", () => {
  check("singleArmCrossover", ["Single Arm Cable Crossover"], "close", (fault) => frontClip((s, f) => front({
    hip: { x: 0.9, y: 0.45 }, arms: { L: { upper: 5, lower: 5 }, R: { upper: mix(60, f ? 20 : -10, s), lower: mix(60, f ? 10 : -30, s) } },
  }), fault), "right");
});

test("one-arm reverse fly: the arm pulls out wide", () => {
  check("singleArmReverseFly", ["Reverse Fly Single Arm (Cable)"], "elbows", (fault) => frontClip((s, f) => front({
    hip: { x: 0.9, y: 0.45 }, arms: { L: { upper: 5, lower: 5 }, R: { upper: mix(-10, 85, s), lower: mix(-10, f ? 85 + 60 * s : 85, s) } },
  }), fault), "right");
});

test("pistol squat: judged on the standing leg, whose foot stays still", () => {
  check("pistol", ["Pistol Squat", "Assisted Pistol Squats"], "depth", (fault) => sidesClip((s, f) => {
    const ankle = { x: 0.5, y: 0.08 }, knee = add(ankle, { x: 0.22 * Math.sin(rad(mix(0, f ? 30 : 40, s))), y: 0.22 * Math.cos(rad(mix(0, f ? 30 : 40, s))) });
    const e = mix(90, f ? 30 : -5, s), hip = add(knee, { x: -0.22 * Math.cos(rad(e)), y: 0.22 * Math.sin(rad(e)) });
    const shoulder = add(hip, { x: 0.3 * Math.sin(rad(mix(0, 45, s))), y: 0.3 * Math.cos(rad(mix(0, 45, s))) });
    const arms = { elbow: add(shoulder, dir(80, 0.15)), wrist: add(shoulder, dir(80, 0.29)) };
    const freeKnee = add(hip, dir(mix(0, 80, s), 0.22)), freeAnkle = add(freeKnee, dir(mix(0, 80, s), 0.22));
    return { far: joints({ shoulder, hip, knee, ankle, ...arms }), near: joints({ shoulder, hip, knee: freeKnee, ankle: freeAnkle, ...arms }) };
  }, fault), "right");
});

test("one-leg calf raise: judged on how far the body rises", () => {
  check("calfRaiseSingle", ["Single Leg Standing Calf Raise", "Single Leg Standing Calf Raise (Dumbbell)"], "height",
    (fault) => sideClip((s, f) => side({ ...STAND, hip: { x: 0.5, y: 0.52 + mix(0, f ? 0.02 : 0.04, s) } }), fault));
});

test("step-up: up onto the box and standing tall", () => {
  check("stepUp", ["Step Up", "Dumbbell Step Up"], "upright",
    (fault) => sideClip((s, f) => side({ ...STAND, hip: { x: 0.5, y: 0.52 + 0.15 * s }, torso: f ? 40 * s : 5 * s }), fault));
});

test("standing hip abduction (cable, and Hevy's lateral leg raise): the leg goes out", () => {
  check("hipAbductionStanding", ["Hip Abduction (Cable)", "Lateral Leg Raises"], "sway", (fault) => frontClip((s, f) => front({
    hip: { x: 0.9, y: 0.48 }, tilt: f ? 20 * s : 0, arms: { upper: 5, lower: 5 }, legs: { L: { upper: 4, lower: 4 }, R: { upper: mix(4, 30, s), lower: mix(4, 30, s) } },
  }), fault));
});

test("standing hip adduction: the leg comes in to the middle", () => {
  check("hipAdductionStanding", ["Hip Adduction (Cable)"], "close", (fault) => frontClip((s, f) => {
    const a = mix(30, f ? 12 : -5, s);
    return front({ hip: { x: 0.9, y: 0.48 }, arms: { upper: 5, lower: 5 }, legs: { L: { upper: 4, lower: 4 }, R: { upper: a, lower: a } } });
  }, fault));
});

test("clamshell: the top knee opens", () => {
  check("clamshell", ["Clamshell"], "open", (fault) => frontClip((s, f) => {
    const rise = mix(0, f ? 0.045 : 0.1, s);
    const leg = (y: number, k: number): Pose => joints({ shoulder: { x: 0.5, y }, elbow: { x: 0.6, y: y - 0.02 }, wrist: { x: 0.7, y: y - 0.02 }, hip: { x: 0.85, y: y - 0.02 }, knee: { x: 1.0, y: y - 0.07 + k }, ankle: { x: 1.15, y: y - 0.03 } });
    return { L: leg(0.25, rise), R: leg(0.15, 0) };
  }, fault), "left");
});

test("standing leg curl: the heel comes up behind you", () => {
  check("legCurlStanding", ["Standing Leg Curls"], "curl", (fault) => sideClip((s, f) => side({ ...STAND, shin: mix(0, f ? -70 : -110, s) }), fault));
});

test("one-leg hip thrust: judged on the planted leg", () => {
  check("hipThrustSingle", ["Single Leg Hip Thrust", "Single Leg Glute Bridge", "Single Leg Hip Thrust (Dumbbell)"], "lockout", (fault) => sidesClip((s, f) => {
    const shoulder = { x: 0.85, y: 0.34 }, hip = { x: 0.55, y: mix(0.12, f ? 0.22 : 0.32, s) }, ankle = { x: 0.33, y: 0.1 }; // at lockout: thigh level, shin vertical
    const knee = ik(hip, ankle, LEN.thigh, LEN.shin, -1), arms = { elbow: { x: 0.9, y: 0.25 }, wrist: { x: 0.95, y: 0.2 } };
    const free = { knee: add(hip, { x: -0.21, y: 0.06 }), ankle: add(hip, { x: -0.42, y: 0.12 }) };
    return { far: joints({ shoulder, hip, knee, ankle, ...arms }), near: joints({ shoulder, hip, ...free, ...arms }) };
  }, fault), "right");
});

test("one-leg Romanian deadlift: judged on the standing leg", () => {
  check("hingeTopSingle", ["Single Leg Romanian Deadlift (Barbell)", "Single Leg Romanian Deadlift (Dumbbell)"], "lockout", (fault) => sidesClip((s, f) => {
    const hip = { x: 0.5, y: 0.52 }, torso = mix(f ? 25 : 0, 70, s), shoulder = add(hip, { x: 0.3 * Math.sin(rad(torso)), y: 0.3 * Math.cos(rad(torso)) });
    const arms = { elbow: add(shoulder, dir(0, 0.15)), wrist: add(shoulder, dir(0, 0.29)) };
    const standing = { knee: add(hip, dir(3, 0.22)), ankle: add(hip, dir(0, 0.44)) };
    const back = mix(0, -70, s), free = { knee: add(hip, dir(back, 0.22)), ankle: add(hip, dir(back, 0.44)) };
    return { far: joints({ shoulder, hip, ...standing, ...arms }), near: joints({ shoulder, hip, ...free, ...arms }) };
  }, fault), "right");
});

test("donkey kickback on the floor: the thigh comes up in line with the body", () => {
  check("kickbackFloor", ["Glute Kickback on Floor", "Standing Cable Glute Kickbacks"], "extend", (fault) => sideClip((s, f) => {
    const t = mix(0, f ? -50 : -95, s);
    return side({ hip: { x: 0.5, y: 0.3 }, torso: 90, thigh: t, shin: t - 90, upperArm: 0, forearm: 0 });
  }, fault));
});

test("standing kickback: the knee goes back behind the hip", () => {
  check("kickbackStanding", ["Glute Kickback (Machine)", "Rear Kick (Machine)"], "torsoStill",
    (fault) => sideClip((s, f) => side({ ...STAND, torso: f ? 25 * s : 0, thigh: mix(0, -40, s), shin: mix(0, -40, s) }), fault));
});

test("bent-over reverse fly, filmed from the front", () => {
  check("reverseFlyBent", ["Rear Delt Reverse Fly (Dumbbell)", "Chest Supported Reverse Fly (Dumbbell)"], "elbowsL", (fault) => frontClip((s, f) => {
    const a = mix(10, 80, s);
    return front({ hip: { x: 0.9, y: 0.45 }, arms: { upper: a, lower: f ? a + 60 * s : a } });
  }, fault));
});

const squat = (s: number) => ({ hip: { x: 0.5, y: 0.4 - 0.2 * s }, torso: mix(0, 30, s), thigh: mix(0, 85, s), shin: mix(0, -30, s) });

test("thruster: the squat, then a full lockout overhead after the hips come up", () => {
  check("thruster", ["Thruster (Barbell)", "Thruster (Kettlebell)", "Landmine Squat and Press"], "lockout", (fault) => sideClip((s, f, u) => {
    const press = Math.min(1, Math.max(0, (u - 0.6) / 0.3));
    return side({ ...squat(s), upperArm: mix(80, f ? 150 : 170, press), forearm: mix(170, f ? 190 : 170, press) });
  }, fault));
});

test("squat row: the squat, then the row on the way up", () => {
  check("squatRow", ["Squat Row"], "row", (fault) => sideClip((s, f, u) => {
    const row = Math.min(1, Math.max(0, (u - 0.6) / 0.3));
    return side({ ...squat(s), upperArm: mix(80, f ? 30 : -40, row), forearm: 80 });
  }, fault));
});

test("negative pull-up: a slow lowering, then a quick hop back up", () => {
  expect(classify("Negative Pull Up")).toBe("negativePullUp");
  const p = patternById("negativePullUp")!;
  const REP = 4, LOWER = (f: boolean) => (f ? 1.0 : 3.2);
  const run = (fault: boolean) => synthRun(Math.round((5 * REP + 2) * FPS), (i) => {
    const t = i / FPS - 1, rep = Math.floor(t / REP), inSet = t >= 0 && rep < 5, w = t - rep * REP, low = LOWER(fault && rep >= 2);
    const down = !inSet ? 0 : w < low ? w / low : w < low + 0.3 ? 1 : w < low + 0.8 ? 1 - (w - low - 0.3) / 0.5 : 0; // lower, hang, hop up, hold at the top
    const shoulder = { x: 0.5, y: mix(0.65, 0.45, down) }, wrist = { x: 0.5, y: 0.78 };
    return joints({ shoulder, elbow: ik(shoulder, wrist, LEN.upperArm, LEN.forearm, 1), wrist, hip: { x: 0.5, y: shoulder.y - 0.3 }, knee: { x: 0.5, y: shoulder.y - 0.52 }, ankle: { x: 0.5, y: shoulder.y - 0.74 } });
  }, { fps: FPS });
  const good = judge(p, run(false));
  expect(good.reps).toHaveLength(5);
  expect(good.result.reps.every((r) => r.status === "pass"), JSON.stringify(good.result.reps.map((r) => r.findings))).toBe(true);
  const bad = judge(p, run(true));
  expect(bad.result.breakdownRep).toBe(2);
  expect(bad.result.reps[2].findings.map((f) => f.metric)).toContain("control");
});

test("still unsupported: alternating sides, or no way to tell the working side", () => {
  for (const t of ["Bird Dog", "Dead Bug", "Fire Hydrants", "Lateral Lunge", "Lateral Squat", "One Arm Push Up", "Cross Body Hammer Curl", "Pinwheel Curl (Dumbbell)", "Chest Supported Y Raise (Dumbbell)", "Lying Neck Extension"])
    expect(classify(t), t).toBeNull();
});
