# Phase 3 plan: exercise coverage (draft for Bryan, Dec 22)

Today: 256 of Hevy's 451 built-ins map to a pattern, 195 don't. An audit of the 256 found 26 that are judged wrongly or by the wrong rules, so step 1 fixes those before anything is added.

## 1. Fixes to today's matches (wrong judgments now)

| Exercise | Today | Problem | Proposed |
|---|---|---|---|
| Pike Pushup | push-up | Body-line rule fails every rep: the hips are bent by design | B: pike push-up |
| Inverted Row | bent-over row | Reps counted from the wrist, which holds a fixed bar: reps come from jitter | B: inverted row (shoulder signal) |
| Low Row (Suspension) | seated row | Same: hands fixed, the body moves | B: inverted row |
| Seated Dip Machine | dip | Reps counted from the shoulder, which stays on the seat | B: pushdown-style rules |
| Upright Row (Cable) | seated row | Not a row: a vertical pull to the chin | B: upright row |
| Drag Curl | curl | The elbows travel back by design, so "elbows swung" fires | B: curl without the elbow rule |
| Overhead Curl (Cable) | curl | Arms out to the sides: side view sees them end-on | B: front-view curl |
| 21s Bicep Curl | curl | Partial reps are the point, so "didn't curl all the way" fires | E |
| Deadlift High Pull | deadlift | A fast pull past lockout; 15 fps can't resolve it | E |
| Lying Neck Curls, Lying Neck Curls (Weighted) | curl | Neck exercise, not a biceps curl | C5 (head points) |
| Lateral Leg Raises | hanging leg raise | Side-lying hip abduction | C1 |
| Lateral Lunge, Lateral Squat | lunge, squat | Sideways movement: the side view sees it end-on | C1 |
| One Arm Push Up | push-up | The tracked arm may be the one behind the back | C1 |
| Cross Body Hammer Curl, Pinwheel Curl (Dumbbell) | curl | Forearm crosses the body toward the camera; alternating arms | C1 |
| Single Leg Extensions, Standing Leg Curls | leg extension, seated leg curl | One leg; standing curl also starts from the wrong end | C1 |
| Single Leg Glute Bridge, Single Leg Hip Thrust (+ Dumbbell) | hip thrust | The tracked leg may be the raised one | C1 |
| Single Leg Romanian Deadlift (Barbell, Dumbbell) | hip hinge | The tracked leg may be the free one | C1 |
| Bent Over Row (Smith Machine) | seated row | "Machine" matched the seated rule first | Move to bent-over row |
| Chest Press (Band) | lying press | Standing press: the hands move across, not up | Move to seated press |

Risk kept for now: one-arm moves filmed side-on (Dumbbell Row, Concentration Curl, Single Arm Curl/Row/Pulldown/Pushdown/Extension, Meadows Row, Single Arm Landmine Press) are fine when filmed from the working arm's side. Filmed from the other side, the still arm's jitter can be counted as reps and judged. C1 fixes this for all of them.

## 2. The 195 without a pattern

### A. Fits an existing pattern; `classify()` misses it (12)
- Band Pullaparts → reverse fly
- Dumbbell Squeeze Press, Hex Press (Dumbbell) → lying press
- JM Press (Barbell), Seated Triceps Press, Wide-Elbow Triceps Press (Dumbbell) → triceps extension
- Vertical Traction (Machine) → lat pulldown
- Walking Lunge, Walking Lunge (Dumbbell), Walking Lunge (Sandbag) → lunge (tip: film far enough back that 2 to 3 steps stay in frame)
- Chest Supported Incline Row (Dumbbell), Chest Supported T Bar Row → bent-over row. Seal Row already uses it; the torso stays still on the pad, which is what it checks. (Excluded on Dec 20 as "inclined torso"; on a second look the rules hold.)

### B. New pattern the engine can already express (44, plus 7 moved from step 1)
In order of how common they are:
1. Leg press: Leg Press (Machine), Leg Press Horizontal (Machine). Knee depth, full press without slamming, hips don't curl off the pad (as far as the side view shows).
2. Face pull: Face Pull. Elbows high (upper arm about level), full pull, torso still.
3. Upright row, front view: Upright Row (Barbell), Upright Row (Dumbbell), + Upright Row (Cable). Elbows to about shoulder height, no sway.
4. Crunches and sit-ups (side view):
   - crunch: Crunch, Crunch (Weighted), Decline Crunch, Decline Crunch (Weighted). Shoulders lift, lower back stays down.
   - sit-up: Sit Up, Sit Up (Weighted). Torso comes up to vertical, feet stay down.
   - V-up: V Up, Jackknife Sit Up. Hands and feet meet: hip angle closes, legs straight.
   - reverse crunch: Reverse Crunch. Hips lift off the floor.
   - kneeling or seated crunch: Cable Crunch, Crunch (Machine). Torso curls, hips stay still.
5. Back extension: Back Extension (Hyperextension), Back Extension (Weighted Hyperextension), Back Extension (Machine). Full range down, up to a straight line, no overextending.
6. Calf press: Calf Press (Machine), Calf Extension (Machine). Ankle range (knee–ankle–toe angle), knees straight.
7. Hip abduction and adduction machines, front view: Hip Abduction (Machine), Hip Adduction (Machine). Knee spread, torso still.
8. Pullover: Pullover (Dumbbell), Pullover (Machine). Arm travel overhead, elbows hold their bend.
9. Inverted row: + Inverted Row, + Low Row (Suspension). Pull to the bar, body straight.
10. Toes to bar: Toes to Bar. Feet to the bar (much higher than the leg-raise rule), little swing.
11. Side bend, front view: Side Bend, Side Bend (Dumbbell). Range of tilt, hips still.
12. Seated dip machine: + Seated Dip Machine (pushdown-style lockout).
13. Curls: + Overhead Curl (Cable) (front view, both arms), + Drag Curl (curl without the elbow rule).
14. Pike push-up: + Pike Pushup. Head toward the floor, hips stay piked.
15. Nordic and glute-ham: Nordic Hamstrings Curls, Glute Ham Raise. Hips stay extended (no piking), range.
16. Reverse hyper: Reverse Hyperextension. Legs rise to in line with the torso.
17. Ab wheel: Ab Wheel. Roll out far enough, hips don't sag.
18. Y raise, front view: Standing Y Raise (Cable). Arms up past shoulder height in a Y.
19. Overhead plate raise: Overhead Plate Raise. Arms to overhead, no swing.
20. Front press: Plate Press, Plate Squeeze (Svend Press). Arms straighten at chest height, torso still.
21. Smaller ones: Sissy Squat (Weighted), Frog Pumps (Dumbbell), Jack Knife (Suspension), Scapular Pull Ups, Plank Pushup, Dragon Flag, Front Lever Raise, Dragonfly (only if Hevy's demo shows it's the dragon flag; otherwise E).

### C. Needs an engine change (34, plus 15 moved from step 1)
- C1 one arm or one leg (24): the engine picks the limb that actually moves, and ignores a signal too small to be a rep, which also protects today's one-arm matches.
  - One arm: Single Arm Lateral Raise (Cable), Single Arm Cable Crossover, Reverse Fly Single Arm (Cable), Triceps Kickback (Cable), Triceps Kickback (Dumbbell).
  - One leg: Glute Kickback (Machine), Glute Kickback on Floor, Standing Cable Glute Kickbacks, Rear Kick (Machine), Single Leg Press (Machine), Single Leg Standing Calf Raise (×4), Step Up, Dumbbell Step Up, Pistol Squat, Assisted Pistol Squats, Hip Abduction (Cable), Hip Adduction (Cable), Fire Hydrants, Clamshell.
  - Alternating arm and leg: Bird Dog, Dead Bug.
  - Moved from step 1: Lateral Leg Raises, Lateral Lunge, Lateral Squat, One Arm Push Up, Cross Body Hammer Curl, Pinwheel Curl, Single Leg Extensions, Standing Leg Curls, Single Leg Glute Bridge, Single Leg Hip Thrust (×2), Single Leg Romanian Deadlift (×2).
- C2 bent-over or prone, filmed from the front (3): Rear Delt Reverse Fly (Dumbbell), Chest Supported Reverse Fly (Dumbbell), Chest Supported Y Raise (Dumbbell).
- C3 two-phase reps (squat then press or row) (4): Thruster (Barbell), Thruster (Kettlebell), Squat Row, Landmine Squat and Press.
- C4 lowering only (1): Negative Pull Up (the way up is a jump or a step).
- C5 head points (2): Lying Neck Extension, Lying Neck Extension (Weighted), + the two Lying Neck Curls.

### D. Timed holds (10)
Plank, Side Plank, Reverse Plank, Wall Sit, Dead Hang, L-Sit Hold, Front Lever Hold, Handstand Hold, Hollow Rock, Superman.

### E. Can't be judged by counting reps on a phone camera (95, plus 2 moved from step 1)
- Cardio, sports and getting around, with no reps to judge (31): Aerobics, Air Bike, Battle Ropes, Bear Crawl, Boxing, Climbing, Cycling, Elliptical Trainer, HIIT, High Knees, High Knee Skips, Hiking, Jump Rope, Lateral Band Walks, Mountain Climber, Recumbent Bike, Rowing Machine, Running, Skating, Ski Erg, Skiing, Sled Pull, Sled Push, Snowboarding, Spinning, Sprints, Stair Machine (Floors), Stair Machine (Steps), Swimming, Treadmill, Walking.
- Carries, where you walk out of the frame (2): Farmers Walk, Suitcase Carry (Dumbbell).
- Stretches, mobility and classes, with no reps (6): Stretching, Yoga, Pilates, Warm Up, Downward Dog, Toe Touch.
- Jumps and throws, too fast for 15 frames a second and leaving the ground (11): Box Jump, Lateral Box Jump, Burpee, Burpee Broad Jumps, Burpee Over the Bar, Frog Jumps, Jump Squat, Jumping Jack, Jumping Lunge, Ball Slams, Wall Ball.
- Olympic and ballistic lifts, too fast, with several phases in one rep (18): Clean, Clean Pull, Clean and Jerk, Clean and Press, Hang Clean, Hang Snatch, Power Clean, Power Snatch, Snatch, Split Jerk, Press Under, Dumbbell Snatch, Kettlebell Clean, Kettlebell Snatch, Kettlebell High Pull, Jump Shrug, Muscle Up, Kipping Pull Up. + Deadlift High Pull.
- Twisting, where the main fault happens around the vertical axis and one 2D view can't measure it (12): Russian Twist (×2), Cable Twist (×2), Landmine 180, Torso Rotation, Cable Core Pallof Press, Bicycle Crunch (×2), Elbow to Knee, Renegade Row (Dumbbell), Shoulder Taps.
- Circles and get-ups, with no single range to judge (5): Around The World, Kettlebell Around the World, Kettlebell Halo, Kettlebell Turkish Get Up, Spiderman.
- Small alternating or sideways moves, with no clear full rep (4): Ab Scissors, Flutter Kicks, Heel Taps, Oblique Crunch.
- Wrist work, where the movement is in the hand and Forma tracks only the wrist joint (6): Behind the Back Wrist Curl (Barbell), Reverse Wrist Curl (Dumbbell), Seated Palms Up Wrist Curl, Seated Wrist Curl (Barbell), Seated Wrist Extension (Barbell), Wrist Roller.
- Partial reps by design: + 21s Bicep Curl.

## 3. Order of work
1. Step 1 fixes, with `classify()` tests that pin each one.
2. The four states (Ready, Beta, Record a reference, Can't be checked with a one-line reason) in search and on the exercise page, so the E reasons show from the start.
3. Group A.
4. Group B, in the order above. Each gets lenient limits, phrases, a cue, a filming tip, a "can't see" line, `classify()` cases including look-alikes that must not match, and a synthetic test where good reps pass and the fault is caught.
5. Group C: C1 first (it also protects today's one-arm matches), then C2, C3, C4. C5 last or never.
6. Group D after your answer.

Coverage if all of it lands: 232 after step 1, about 295 after A and B, about 344 after C, plus 10 with D. 97 stay "Can't be checked".

## 4. Group D: proposed approach (needs your answer)
A hold mode instead of reps: Forma finds the stretch where you're in position, and times how long the shape stays good and when it breaks. Example: "You held a straight plank for 38 s. From 38 s, your hips sag." One shape rule per hold:
- plank family: body line, shoulder–hip–ankle
- wall sit: knee and back angles
- dead hang: straight elbows
- L-sit: hips and knees
- lever and handstand: body line against the horizontal or vertical
- hollow and superman: the shape off the floor

If the set is linked, the time is compared with Hevy's logged duration. Cost: a new rep-free path through the engine (segmentation, metrics, summary, frame drawing, results storage keeps its shape). Alternative: leave holds as "Can't be checked".
