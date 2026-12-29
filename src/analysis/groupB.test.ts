import { expect, test } from "vitest";
import { assess } from "./breakdown";
import { add, front, frontClip, ik, LEN, mix, side, sideClip } from "./figure";
import { classify, patternById } from "./patterns";
import { profileMetrics, profileReps, rulesOf } from "./profile";
import { buildTrack, type Joint, type Pt } from "./track";

// Group B (Dec 22): every new pattern on a synthetic set of 5 reps. Good reps pass; the fault, from rep 3,
// is caught at rep 3. A fault keeps at least 40% of the range of motion, or it wouldn't count as a rep.

type Pose = Record<Joint, Pt>;
const deg = (r: number) => (r * 180) / Math.PI;
/** Torso angle (from straight up, + toward +x) that puts the shoulder at s from hip h. */
const torsoTo = (h: Pt, s: Pt) => deg(Math.atan2(s.x - h.x, s.y - h.y));
/** A pose from explicit points; the foot points along +x under the ankle. */
const joints = (o: Omit<Pose, "heel" | "toe">): Pose => ({ ...o, heel: add(o.ankle, { x: -0.03, y: -0.02 }), toe: add(o.ankle, { x: 0.09, y: -0.03 }) });
const straightLegs = (hip: Pt, ankle: Pt) => ({ knee: { x: (hip.x + ankle.x) / 2, y: (hip.y + ankle.y) / 2 }, ankle });
const STAND = { hip: { x: 0.5, y: 0.52 }, torso: 0, thigh: 0, shin: 0, upperArm: 5, forearm: 5 };
const LIE = { hip: { x: 0.5, y: 0.15 }, torso: 90, thigh: -150, shin: -20, upperArm: 150, forearm: -30 };

type Case = { id: string; titles: string[]; metric: string; front?: boolean; pose: (s: number, f: boolean) => Pose | Record<"L" | "R", Pose> };

const CASES: Case[] = [
  { id: "legPress", titles: ["Leg Press (Machine)", "Leg Press Horizontal (Machine)"], metric: "depth",
    pose: (s, f) => side({ hip: { x: 0.6, y: 0.35 }, torso: -35, thigh: mix(105, f ? 140 : 160, s), shin: mix(115, f ? 80 : 65, s), upperArm: 20, forearm: 60 }) },
  // a 45° sled: the knee is highest halfway through the press, so its height rises and falls twice a rep
  { id: "legPress", titles: ["Leg Press (Machine)", "Single Leg Press (Machine)"], metric: "depth",
    pose: (s, f) => side({ hip: { x: 0.6, y: 0.25 }, torso: -35, thigh: mix(125, f ? 170 : 195, s), shin: mix(145, f ? 105 : 90, s), upperArm: 20, forearm: 60 }) },
  { id: "calfPress", titles: ["Calf Press (Machine)", "Calf Extension (Machine)"], metric: "range",
    pose: (s, f) => side({ hip: { x: 0.5, y: 0.3 }, torso: -35, thigh: 125, shin: 135, upperArm: 20, forearm: 60, plantar: mix(0, f ? 14 : 35, s) }) },
  { id: "facePull", titles: ["Face Pull"], metric: "elbowsHigh",
    pose: (s, f) => side({ ...STAND, upperArm: mix(90, f ? -20 : -80, s), forearm: mix(90, f ? 140 : 160, s) }) },
  { id: "uprightRow", titles: ["Upright Row (Barbell)", "Upright Row (Dumbbell)", "Upright Row (Cable)"], metric: "heightL", front: true,
    pose: (s, f) => front({ hip: { x: 0.9, y: 0.45 }, arms: { upper: mix(10, f ? 50 : 85, s), lower: mix(5, f ? -100 : -140, s) } }) },
  { id: "crunch", titles: ["Crunch", "Crunch (Weighted)", "Decline Crunch", "Decline Crunch (Weighted)", "Toe Touch"], metric: "lift",
    pose: (s, f) => side({ ...LIE, torso: mix(90, f ? 78 : 65, s) }) },
  { id: "sitUp", titles: ["Sit Up", "Sit Up (Weighted)"], metric: "top",
    pose: (s, f) => side({ ...LIE, torso: mix(90, f ? 50 : 10, s) }) },
  { id: "vUp", titles: ["V Up", "Jackknife Sit Up"], metric: "fold",
    pose: (s, f) => { const t = mix(-90, f ? -125 : -155, s); return side({ ...LIE, torso: mix(90, f ? 55 : 25, s), thigh: t, shin: t }); } },
  { id: "reverseCrunch", titles: ["Reverse Crunch"], metric: "lift",
    pose: (s, f) => {
      const hip = { x: 0.55, y: 0.15 + mix(0, f ? 0.04 : 0.09, s) };
      return side({ ...LIE, hip, torso: torsoTo(hip, { x: 0.85, y: 0.15 }), thigh: mix(180, 140, s), shin: -90 });
    } },
  { id: "crunchKneeling", titles: ["Cable Crunch", "Crunch (Machine)"], metric: "hipsStill",
    pose: (s, f) => side({ hip: { x: 0.5 - (f ? 0.1 * s : 0), y: 0.3 }, torso: mix(10, 70, s), thigh: 0, shin: -90, upperArm: 150, forearm: -30 }) },
  { id: "backExtension", titles: ["Back Extension (Hyperextension)", "Back Extension (Weighted Hyperextension)"], metric: "lockout",
    pose: (s, f) => side({ hip: { x: 0.6, y: 0.45 }, torso: mix(f ? 80 : 45, 150, s), thigh: -45, shin: -45, upperArm: 150, forearm: 150 }) },
  { id: "backExtensionMachine", titles: ["Back Extension (Machine)"], metric: "extend",
    pose: (s, f) => side({ hip: { x: 0.5, y: 0.35 }, torso: mix(45, f ? 25 : 0, s), thigh: 85, shin: 5, upperArm: 10, forearm: 60 }) },
  { id: "reverseHyper", titles: ["Reverse Hyperextension"], metric: "height",
    pose: (s, f) => { const t = mix(0, f ? -65 : -90, s); return side({ hip: { x: 0.5, y: 0.45 }, torso: 90, thigh: t, shin: t, upperArm: 0, forearm: 0 }); } },
  { id: "hamstringLower", titles: ["Nordic Hamstrings Curls", "Glute Ham Raise"], metric: "hipsStraight",
    pose: (s, f) => {
      const th = mix(0, 60, s), thigh = f ? -th * 0.3 : -th, knee = { x: 0.5, y: 0.1 };
      const hip = { x: knee.x - LEN.thigh * Math.sin((thigh * Math.PI) / 180), y: knee.y + LEN.thigh * Math.cos((thigh * Math.PI) / 180) };
      return side({ hip, torso: f ? th + 40 * s : th, thigh, shin: -90, upperArm: th + 20, forearm: th + 20 });
    } },
  { id: "hipAbduction", titles: ["Hip Abduction (Machine)"], metric: "open", front: true,
    pose: (s, f) => front({ hip: { x: 0.9, y: 0.4 }, arms: { upper: 15, lower: 5 }, legs: { upper: mix(5, f ? 25 : 45, s), lower: 0 }, knees: 0.12 }) },
  { id: "hipAdduction", titles: ["Hip Adduction (Machine)"], metric: "close", front: true,
    pose: (s, f) => front({ hip: { x: 0.9, y: 0.4 }, arms: { upper: 15, lower: 5 }, legs: { upper: mix(45, f ? 25 : 5, s), lower: 0 }, knees: 0.12 }) },
  { id: "pullover", titles: ["Pullover (Dumbbell)"], metric: "stretch",
    pose: (s, f) => { const u = mix(180, f ? 125 : 95, s); return side({ hip: { x: 0.5, y: 0.4 }, torso: 90, thigh: -90, shin: -20, upperArm: u, forearm: u + 15 }); } },
  { id: "pulloverMachine", titles: ["Pullover (Machine)"], metric: "pull",
    pose: (s, f) => { const u = mix(170, f ? 90 : 15, s); return side({ ...STAND, hip: { x: 0.5, y: 0.4 }, thigh: 85, shin: 5, upperArm: u, forearm: u - 20 }); } },
  { id: "invertedRow", titles: ["Inverted Row", "Low Row (Suspension)"], metric: "bodyLine",
    pose: (s, f) => {
      const ankle = { x: 0.15, y: 0.05 }, phi = (mix(20, 40, s) * Math.PI) / 180, dir = { x: Math.cos(phi), y: Math.sin(phi) };
      const shoulder = { x: ankle.x + 0.74 * dir.x, y: ankle.y + 0.74 * dir.y }, line = { x: ankle.x + 0.44 * dir.x, y: ankle.y + 0.44 * dir.y };
      const hip = f ? { x: line.x, y: line.y - 0.13 } : line, wrist = { x: 0.75, y: 0.62 };
      return joints({ shoulder, hip, wrist, elbow: ik(shoulder, wrist, LEN.upperArm, LEN.forearm, -1), ...straightLegs(hip, ankle) });
    } },
  { id: "toesToBar", titles: ["Toes to Bar"], metric: "height",
    pose: (s, f) => { const t = mix(0, f ? 100 : 150, s); return side({ hip: { x: 0.5, y: 0.3 }, torso: 0, thigh: t, shin: t, upperArm: 180, forearm: 180 }); } },
  { id: "sideBend", titles: ["Side Bend", "Side Bend (Dumbbell)"], metric: "hipsStill", front: true,
    pose: (s, f) => front({ hip: { x: 0.9 + (f ? 0.08 * s : 0), y: 0.45 }, tilt: mix(0, 25, s), arms: { upper: 5, lower: 5 } }) },
  { id: "dipMachine", titles: ["Seated Dip Machine", "Seated Triceps Press"], metric: "lockout",
    pose: (s, f) => side({ ...STAND, hip: { x: 0.5, y: 0.4 }, thigh: 85, shin: 5, upperArm: mix(-40, f ? -25 : -10, s), forearm: mix(60, f ? 20 : -10, s) }) },
  { id: "overheadCurl", titles: ["Overhead Curl (Cable)"], metric: "curlL", front: true,
    pose: (s, f) => front({ hip: { x: 0.9, y: 0.45 }, arms: { upper: 90, lower: mix(90, f ? 170 : 210, s) } }) },
  { id: "dragCurl", titles: ["Drag Curl"], metric: "top",
    pose: (s, f) => side({ ...STAND, upperArm: mix(0, -40, s), forearm: mix(0, f ? 55 : 100, s) }) },
  { id: "pikePushUp", titles: ["Pike Pushup"], metric: "depth",
    pose: (s, f) => {
      const hip = { x: 0.5, y: 0.55 }, shoulder = { x: 0.7, y: mix(0.3, f ? 0.235 : 0.18, s) }, wrist = { x: 0.75, y: 0.012 };
      return joints({ shoulder, hip, wrist, elbow: ik(shoulder, wrist, LEN.upperArm, LEN.forearm, 1), ...straightLegs(hip, { x: 0.15, y: 0.03 }) });
    } },
  { id: "abWheel", titles: ["Ab Wheel"], metric: "reach",
    pose: (s, f) => {
      const th = mix(20, f ? 55 : 70, s), knee = { x: 0.3, y: 0.06 }, r = (th * Math.PI) / 180;
      const hip = { x: knee.x + LEN.thigh * Math.sin(r), y: knee.y + LEN.thigh * Math.cos(r) };
      return side({ hip, torso: mix(60, f ? 76 : 85, s), thigh: -th, shin: -90, upperArm: mix(20, f ? 50 : 100, s), forearm: mix(20, f ? 50 : 100, s) });
    } },
  { id: "yRaise", titles: ["Standing Y Raise (Cable)"], metric: "heightL", front: true,
    pose: (s, f) => { const a = mix(15, f ? 100 : 145, s); return front({ hip: { x: 0.9, y: 0.45 }, arms: { upper: a, lower: a } }); } },
  { id: "overheadRaise", titles: ["Overhead Plate Raise"], metric: "height",
    pose: (s, f) => { const a = mix(0, f ? 110 : 160, s); return side({ ...STAND, hip: { x: 0.5, y: 0.35 }, upperArm: a, forearm: a }); } }, // hands stay in frame overhead
  { id: "frontPress", titles: ["Plate Press", "Plate Squeeze (Svend Press)"], metric: "lockout",
    pose: (s, f) => side({ ...STAND, upperArm: mix(10, f ? 70 : 90, s), forearm: mix(120, f ? 110 : 90, s) }) },
  { id: "sissySquat", titles: ["Sissy Squat (Weighted)"], metric: "hipsOpen",
    pose: (s, f) => { const thigh = mix(0, 60, s); return side({ ...STAND, hip: { x: 0.5, y: mix(0.52, 0.38, s) }, thigh, shin: thigh - 100 * s, torso: mix(0, f ? 20 : -50, s) }); } },
  { id: "frogPump", titles: ["Frog Pumps (Dumbbell)"], metric: "height",
    pose: (s, f) => { const hip = { x: 0.55, y: mix(0.15, f ? 0.21 : 0.27, s) }; return side({ ...LIE, hip, torso: torsoTo(hip, { x: 0.8, y: 0.15 }) }); } },
  { id: "jackknife", titles: ["Jack Knife (Suspension)"], metric: "tuck",
    pose: (s, f) => {
      const shoulder = { x: 0.75, y: 0.3 }, hip = { x: mix(0.45, 0.5, s), y: mix(0.28, 0.36, s) };
      const knee = add(hip, { x: 0.22 * Math.sin((mix(-90, f ? -45 : 40, s) * Math.PI) / 180), y: -0.22 * Math.cos((mix(-90, f ? -45 : 40, s) * Math.PI) / 180) });
      return joints({ shoulder, hip, knee, ankle: add(knee, { x: -0.22, y: -0.02 }), elbow: { x: 0.75, y: 0.165 }, wrist: { x: 0.75, y: 0.02 } });
    } },
  { id: "curlSuspension", titles: ["Bicep Curl (Suspension)"], metric: "top",
    // hands on the straps in front, elbows up at shoulder height; the forearm swings past vertical, so the wrist is highest mid-curl
    pose: (s, f) => side({ ...STAND, torso: mix(-30, -20, s), upperArm: 95, forearm: mix(115, f ? 195 : 235, s) }) },
  { id: "scapPull", titles: ["Scapular Pull Ups"], metric: "arms",
    pose: (s, f) => {
      const shoulder = { x: 0.5, y: mix(0.6, 0.63, s) }, wrist = { x: 0.5, y: 0.9 }, hip = { x: 0.5, y: shoulder.y - 0.3 };
      const elbow = { x: 0.5 + (f ? 0.08 * s : 0), y: (shoulder.y + wrist.y) / 2 };
      return joints({ shoulder, elbow, wrist, hip, knee: { x: 0.5, y: hip.y - 0.22 }, ankle: { x: 0.5, y: hip.y - 0.44 } });
    } },
  { id: "plankPushUp", titles: ["Plank Pushup"], metric: "bodyLine",
    pose: (s, f) => {
      const shoulder = { x: 0.75, y: mix(0.17, 0.3, s) }, ankle = { x: 0.0, y: 0.05 };
      const t = 0.4, line = { x: ankle.x + (shoulder.x - ankle.x) * (1 - t), y: ankle.y + (shoulder.y - ankle.y) * (1 - t) };
      const hip = f ? { x: line.x, y: line.y + 0.1 * s } : line;
      return joints({ shoulder, hip, elbow: { x: 0.75, y: mix(0.03, 0.165, s) }, wrist: { x: mix(0.89, 0.75, s), y: mix(0.03, 0.02, s) }, ...straightLegs(hip, ankle) });
    } },
  { id: "dragonFlag", titles: ["Dragon Flag", "Dragonfly"], metric: "bodyLine",
    pose: (s, f) => {
      const shoulder = { x: 0.8, y: 0.2 }, phi = (mix(70, 15, s) * Math.PI) / 180, legs = ((mix(70, 15, s) + (f ? 40 * s : 0)) * Math.PI) / 180;
      const hip = { x: shoulder.x - 0.3 * Math.cos(phi), y: shoulder.y + 0.3 * Math.sin(phi) };
      return joints({ shoulder, hip, elbow: { x: 0.85, y: 0.15 }, wrist: { x: 0.92, y: 0.2 }, ...straightLegs(hip, { x: hip.x - 0.44 * Math.cos(legs), y: hip.y + 0.44 * Math.sin(legs) }) });
    } },
  { id: "frontLeverRaise", titles: ["Front Lever Raise"], metric: "height",
    pose: (s, f) => {
      const shoulder = { x: 0.5, y: 0.78 }, phi = (mix(-90, f ? -35 : -5, s) * Math.PI) / 180, dir = { x: Math.cos(phi), y: Math.sin(phi) };
      const hip = add(shoulder, { x: 0.3 * dir.x, y: 0.3 * dir.y });
      return joints({ shoulder, hip, elbow: { x: 0.5, y: 0.93 }, wrist: { x: 0.5, y: 1.07 }, ...straightLegs(hip, add(hip, { x: 0.44 * dir.x, y: 0.44 * dir.y })) });
    } },
  { id: "tatePress", titles: ["Wide-Elbow Triceps Press (Dumbbell)"], metric: "depthL", front: true,
    pose: (s, f) => front({ hip: { x: 0.9, y: 0.3 }, arms: { upper: mix(170, 150, s), lower: mix(170, f ? 100 : 60, s) } }) },
];

for (const c of CASES)
  test(`${c.id}: good reps pass, the fault from rep 3 is caught at rep 3`, () => {
    for (const t of c.titles) expect(classify(t), t).toBe(c.id);
    const p = patternById(c.id)!;
    const judge = (fault: boolean) => {
      const run = c.front ? frontClip(c.pose as (s: number, f: boolean) => Record<"L" | "R", Pose>, fault) : sideClip(c.pose as (s: number, f: boolean) => Pose, fault);
      const t = buildTrack(run, undefined, p.view);
      const reps = profileReps(t, p);
      return { reps, result: assess(profileMetrics(t, reps, p), rulesOf(p)) };
    };
    const good = judge(false);
    expect(good.reps, "good reps").toHaveLength(5);
    expect(good.result.reps.map((r) => r.findings.map((f) => f.metric).join("+") || r.status), "good reps").toEqual(Array(5).fill("pass"));
    const bad = judge(true);
    expect(bad.result.breakdownRep, "breakdown rep").toBe(2);
    expect(bad.result.reps[2].findings.map((f) => f.metric)).toContain(c.metric);
  });

test("group B look-alikes that must not match", () => {
  const cases: [string, string | null][] = [
    ["Single Leg Press (Machine)", "legPress"], ["Hip Abduction (Cable)", "hipAbductionStanding"], ["Hip Adduction (Cable)", "hipAdductionStanding"], ["Chest Supported Y Raise (Dumbbell)", null],
    ["Bicycle Crunch", null], ["Oblique Crunch", null], ["Plank", "plank"], ["Front Lever Hold", "frontLever"], ["Around The World", null],
    ["Lying Leg Curl (Machine)", "legCurlLying"], ["Leg Extension (Machine)", "legExtension"], ["Hip Thrust (Barbell)", "hipThrust"],
    ["Chest Dip", "dip"], ["Bicep Curl (Cable)", "curl"], ["Push Up", "pushUp"], ["Lat Pulldown (Cable)", "pulldown"], ["Seated Calf Raise", "calfRaiseSeated"],
  ];
  for (const [title, want] of cases) expect(classify(title), title).toBe(want);
});
