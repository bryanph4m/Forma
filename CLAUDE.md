# Forma: Hevy Labs form analysis app, build plan

Dec 18, 2026 · @Bryan

## Decisions made after the plan (Dec 18)

These settle points the plan left open. They override the plan where they differ.

- **OAuth return: pending-login handoff.** The app makes a random `state` and session token, keeps the token in localStorage, and sends `state` plus SHA-256(token) to `auth.start`. `/oauth/callback` checks the state (single use, 10 minutes), exchanges the code, stores encrypted tokens and binds a session to the hash. The app's live `auth.me` query then sees it. This works when iOS opens the Hevy redirect in Safari, whose storage is separate from the Home Screen app's. Known limit: someone who gets a victim to approve their authorize link gets that session. Add a confirm code on both screens if needed.
- **Users are keyed by Hevy's `user_id`** from the token response. That response also returns `username` and `profile_pic` with any scopes, so `read-profile` stays off.
- **Hosting: Vercel.** Repo: github.com/bryanph4m/Forma (public).
- **Convex env vars are declared** in `convex/convex.config.ts` and read via `env` from `_generated/server`. The Hevy ones are optional until the OAuth app exists; `APP_URL` is linked from the callback page.
- **Pose assets are self-hosted.** The postinstall copies `vision_wasm_internal.{js,wasm}` to `public/mediapipe/wasm/`. The lite and full models live in `public/models/`. The service worker caches both on first use.
- **Placeholder logo** in `public/icon.svg` (barbell over an F). Not final.
- **Pose delegate: CPU (Dec 19, Gate 1 speed result).** iPhone 12, lite model, 15 fps, 14.4 s squat clip: GPU took 36.1 s (2.5× the clip, fails), CPU took 16.4 s (1.14×, passes; a 30 s clip is about 34 s). GPU vs CPU landmarks: mean 0.44%, p95 1.19%, max 5.2% of frame height (worst at toe/heel), over the 1% target. Both found the same 5 reps; thigh angles within 0.9°. Still open for Gate 1: bench landmarks holding.
- **Model: lite** (Bryan, Dec 19). Revisit full in Phase 5 validation with Kinovea angles and can't-assess rates.
- **Full model test (Dec 19, same clip, CPU, 30 fps):** 41.0 s, 2.84× (fails at 30 fps). It costs 94.7 ms per frame against 75.8 ms for lite, which projects to about 1.42× at 15 fps (not measured yet). Same 5 reps. It reads thigh angles about 2.5° deeper and lean about 3.5° less than lite; nobody knows which is closer until the Kinovea check. The right toe passes visibility on only 83% of frames (lite: 100%), so squat rep confidence falls to 0.75–0.88 and 3 of 5 reps would be "can't assess". 30 fps isn't viable on iPhone 12 with either model (lite projects to about 2.3×).
- **Clip IMG_8490 (squat, 5 reps) is above parallel on every rep** (Bryan, Dec 19). Lite reads the thigh at 7–9° above horizontal at each bottom, so the draft depth limit (≤ 0°) correctly fails all 5. Use it as a "stopping high" check when squat metrics land.
- **One Euro smoothing:** minCutoff 1, beta 10, run forward and backward. Beta 0.5 read squat bottoms 3–5° shallow.
- **Landmarks outside the image count as unseen**, whatever their visibility. IMG_8490's toes sit below the frame at visibility 0.8, and treating those guesses as data made bar-over-midfoot and heel lift read nonsense. That clip is therefore "can't assess" on every rep, and the camera check tells the user to move the camera back.
- **Squat metric readings the plan left open** (Claude's defaults, Dec 19): depth and torso lean are read at the bottom frame. "Hips lead" compares hip and shoulder rise until the hip has climbed 30% of its ascent *by height*, not time, so a pause in the hole doesn't distort it. Bar over midfoot is the most forward wrist-minus-midfoot offset during the rep (signed, forward positive).
- **Squat mannequin lean: 45°** at the bottom, estimated by eye from Hevy's animation. The animation is a three-quarter view, not side-on; the apparent ~40° was corrected for the camera angle. MediaPipe couldn't track the rendered figure. Bryan to verify. The thigh looks about parallel; depth uses the plan's absolute ≤ 0° limit.
- **Camera check additions:** feet must be inside the frame for squat. "One person" counts only people at least 40% of frame height, from a 2-person landmarker on 4 frames of the first 2 s. Lifter size is the longest side of the pose outline, so a lifter lying down isn't rejected.
- **Hevy phase (Bryan, Dec 19):** the plan's real screens (Lifts, Lift page with trend, Check form, Result with Hevy panel, Settings); Pose lab stays at `#/lab`. One Forma pinned note per lift: created once, then its text replaced (PUT); undo restores the text it replaced (read live from Hevy first) or deletes a note Forma created; only the latest change can be undone. Corrective routine: the fault's accessory, 3 × 6–8 reps (rep range), weight blank, 2 min rest. Free Hevy accounts are capped at 4 routines (403 `routine-limit-exceeded`, shown to the user). Cue library in `src/analysis/cues.ts` is Claude's draft for Bryan to review; accessory titles were checked against Hevy's catalogue.
- **Breakdown rule details (confirmed by Bryan, Dec 19):** if rep 1 can't be assessed, drift is measured against the first rep that can, and the finding names that rep. A rep with an unmeasurable metric and no failure is "can't assess", never a pass.
- **e1RM for the trend** (confirmed by Bryan, Dec 19): best Epley over normal and failure sets in the 12 weeks up to the linked set's workout. Warm-ups and drop sets are excluded.
- **Set picker scans** up to 5 pages of workouts (Hevy caps pages at 10 workouts) until it finds 3 containing the lift, with "Older workouts" for more. The link is read back from `GET /v1/workouts/{id}`; nothing about the set comes from the client.
- **Pinned-note undo fix (Dec 20):** re-pinning identical text is now a no-op. The card reads Forma's write log, so after a reopen it shows "Pinned in Hevy" + Undo instead of offering a duplicate write, whose undo used to restore the same text.
- **Video storage (Dec 20):** OPFS directory `clips/`, `<analysisId>.video` + `<analysisId>.json` (file name, type, landmarks). Uses `createWritable()` where it exists (iOS 26+) and a worker with sync access handles before that (iOS 15.2+). Kept only when running from the Home Screen; otherwise session memory only, with a warning on the Check screen. Deleted with the check and on disconnect. Replay recomputes rep frame ranges from the stored landmarks.
- **Privacy page (Dec 20)** at `#/privacy`, linked on the Connect card and in the footer. Contact is the public GitHub repo, so no personal email is on the page. Update it whenever what's stored changes.
- **Generic framework (Bryan, Dec 20). The end goal is every exercise, custom ones included.** Exercises become data, not code:
  - **Expert profiles** (config: Hevy exercise, camera view, rep signal, metrics from a few building blocks, limits, drift, cues) stay for exercises with specific faults: squat first, then bench and deadlift. Adding one is a config file.
  - **Generic mode** for every other exercise, which needs a user-recorded **reference clip** of good form (kept on the phone). Rep 1 alone is not enough. Reps are detected automatically. Each rep's standard joint angles, on a 0–100% rep timeline, are compared with the reference, and breakdown is the first rep past tolerance. Feedback comes from rules, not an LLM.
  - **Views:** side and front, chosen per profile or by the user.
  - **Submission:** build the framework now, port squat, add bench and deadlift as profiles, and present "any exercise via reference" as the headline with honest accuracy per mode.
  - Hevy's animations are never used as references (Hevy's property, and MediaPipe can't track them).
  - **Step E decisions (Bryan, Dec 20):** reference *curves* (derived angle numbers, a few KB) are stored in Forma's database, so they survive reinstall and work across devices; the reference video and raw landmarks stay on the phone. Users can add any Hevy exercise, custom ones included. The view (side/front) is detected from the reference clip, shown to the user, and can be changed; later sets must use the same view.
  - Exercise keys: `squat` / `bench` / `deadlift` for expert profiles, `t:<templateId>` for generic exercises.
  - **Built-in references (Bryan, Dec 20). Hevy's official exercises come with Forma's references; only custom exercises require a user reference.** Approach: hybrid.
    - About 20 hand-written movement-pattern references (keyframe angles per joint plus tolerance) cover most built-ins.
    - References Bryan films replace patterns for the most common exercises (admin-only save, gated by the Convex env var `ADMIN_HEVY_USER_IDS`).
    - Users *may* replace a built-in exercise's reference with their own clip.
    - Resolution: user override → Forma filmed → pattern → none ("no reference yet; record your own").
    - Cardio, holds, stretches and unclassifiable exercises get no pattern.
    - **Patterns are rule-based (Bryan, Dec 20)**, in `src/analysis/patterns.ts`: lenient named checks (range of motion, parts that should stay still, drift from rep 1), not ideal curves. Hand-drawn squat curves failed a real squat by 30–40° (knee 53° real vs 80° drawn). The squat pattern on IMG_8490 finds 5 reps and flags only depth, which matches the ground truth.
    - Coverage (superseded Dec 22 by "UI overhaul, Phase 3" below): 256 of 451 built-ins (57%) map to one of 32 patterns via `classify(title)`. Calf raises (standing, seated), shrugs, and flyes (lying dumbbell, pec deck/cable, upright reverse fly) were added Dec 20; flyes are front view, judged by wrist spread ÷ shoulder width. Deliberately unsupported: single-leg calf raises, single-arm and bent-over or chest-supported flyes, calf press machines. Not yet covered: kickbacks, upright rows, sit-ups, leg press.
    - Admin: `ADMIN_HEVY_USER_IDS` is set to Bryan's Hevy user id on the dev deployment.
- **Bench and deadlift are enabled (Dec 20)** as profiles from the plan's tables. Their pages say the rules are unvalidated drafts until real clips confirm them (`VALIDATED` in `src/analysis/analyze.ts`). The bench touch point and deadlift hips-shoot-up use drift only until the mannequin values exist.
- **AI coaching with Claude (Bryan, Dec 22). Overrides "no LLM in v1".** Paid Anthropic API key (Bryan's), held only in the Convex env var `ANTHROPIC_API_KEY` (optional; AI is unavailable until it's set). Model `claude-sonnet-5-5` (Bryan's choice), structured outputs, server-side refusal fallbacks (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`), effort low for text, medium for rules. Off by default, turned on per user in Settings (`users.ai`); nothing is sent until the user taps a Claude button. 40 Claude calls per user per day. Code: `convex/ai.ts`, `convex/aiRules.ts`.
  - **Coaching summary** per check (Result screen), stored on the analysis (`analyses.ai`). Its note replaces the rule-based pinned-note text when AI is on; the approval card says Claude wrote it.
  - **AI-drafted rules** for exercises with no pattern (custom ones included): Claude gets only the exercise name and returns a flat draft (`draftSchema`) that maps onto the profile engine; `checkDraft` rejects anything the engine can't run (one retry with the errors). Stored per user (`exercises.aiRules`); an admin can approve a built-in's draft for everyone (`builtinRules`). Resolution: own reference → Forma's reference → pattern → approved AI rules → own AI draft → none. Shown as unvalidated.
  - **Trend explanation** on the Lift page, only with 5+ usable linked checks, computed server-side from Hevy history, always stating the sample count.
  - Sent to Anthropic: exercise names, per-rep results, the linked set's weight/reps/RPE, trend points. Never video, landmarks, tokens or usernames. Anthropic deletes API data within 30 days and doesn't train on it (privacy.claude.com, checked Dec 22). The privacy page says so.
- **UI overhaul, Phase 1: the result screen (Bryan's brief, Dec 22, branch `ui-overhaul`). Supersedes the "Replay UI" section below.**
  - **Routes:** `#/result/<id>` shows the set in five seconds and fits 390×844 without scrolling: a frame from the lifter's own video with the deviation drawn on it, one sentence on what goes wrong and where, one fix (the cue), then "Add cue to Hevy" (the approval card as a bottom sheet, `<dialog>`) and "More info". `#/result/<id>/more` has the reps table, Claude's summary, Hevy (link, rep check, corrective routine), what the view can't see, tempo, and delete. `#/result/<id>/rep/<n>` is the old replay player with that rep's numbers. The main screen shows no degrees, ratios, limits, percentages, confidence or timings, only three warnings: a Beta tag (tap explains), unchecked reps, and a rep-count mismatch with Hevy.
  - **Sentences** come from `src/analysis/summary.ts` (rule-based, works with AI off). Faults are grouped by metric plus direction: past the limit (each direction of a two-sided limit is its own fault) or changed from the baseline rep. The main fault fails the most reps; ties go to the one first in the set. Wording checks, in order: every checked rep, one rep, "fine then fails to the end" (every rep before it passed and every rep from it has the fault, no unchecked reps either side), most (more than half of checked reps), otherwise "on N reps, starting at rep K". "The rest look good" only when there's a single fault and every other rep passed. At most one "You also…" in the headline; up to 3 faults get a swipeable frame, each with its own sentence. Location is the first rep with *that* fault, which can be after `breakdownRep`.
  - **Phrases:** every metric's cue has `you` (or `youHigh`/`youLow` when the rule has both min and max) and `youDrift`. `youDrift` is a comparison read with "than on rep N" after it ("you squat less deep"), so a change from rep 1 never reuses the limit's fault ("stopped short of parallel" was wrong for a rep that reached parallel; `faultText` is fixed too). A test checks all 85 metrics and that no sentence has a number with a unit or the words drift, metric, pattern, profile, concentric, e1RM. Claude's drafts get `you`/`youDrift` in `draftSchema`; drafts saved before Dec 22 fall back to "Main issue: <fault>", and approving one for everyone requires a redraft.
  - **Couldn't check:** the camera fix in priority order: wrong view, hidden joints, too small, other people. Camera problems aren't stored, so the fix is recomputed from the clip on the phone, or falls back to generic advice. The too-small camera message no longer says "3 to 4 m".
  - **Drawing** (`src/analysis/deviation.ts`, one function for every Measure kind): red = the lifter's segment, green dashed = the same segment at the limit (or at the baseline rep's value, labelled "Rep 1"), a wedge or arrows between. For a joint angle, the segment that swings more over the rep is the one rotated (thigh in a squat, forearm in a curl), which reads better than always the outer segment. Frame: the metric's start/turn/end, the window's peak, the riseRatio read frame, or the reference's stored `at:`. A joint not really seen (raw visibility, not gap-filled) moves to the nearest seen frame in the rep; none means no drawing. Geometry is in Track space and converted back with `toVideo` (`Track.aspect` added), so left-facing clips draw correctly. Tapping a frame plays the rep at 0.25× with the overlay; the target shows within 3 samples of the fault frame.
  - **Pinned note text** is now the shown fault's sentence plus its fix (was the breakdown rep's first finding). Old checks' notes therefore no longer match and offer "Add to Hevy" again.
  - **`VALIDATED.squat` is false** (moved up from Phase 3): the only real squat clip fails the expert camera check, so nothing is validated and every exercise shows Beta.
  - **`SUMMARY_SYSTEM`** asks Claude for plain words: no degrees, ratios, percentages, confidence or timings.
  - **Dev gallery** at `#/gallery` (dev builds only, stripped from production): every result state with made-up results on IMG_8490's real landmarks, drawn on black.
- **UI overhaul, Phase 2: Hevy-style look (Dec 22, branch `ui-overhaul`).** Matches Hevy's visual language from Bryan's screenshots (kept in `design/hevy/`, gitignored: they show his profile) while staying clearly Forma: own name, logo and line icons (dumbbell, camera, sliders), never Hevy's logo, icons or illustrations; exercise thumbnails come from Hevy's API. "An independent companion for Hevy users. Not made or endorsed by Hevy." is on Connect and Settings.
  - **Tokens** (`src/styles.css`, follows the phone's light/dark setting): dark from the screenshots: background `#000`, bars/cards/striped rows `#1C1C1E`, accent `#008CFF` for text and icons. Light: `#FFF`, `#F3F3F6`, divider `#E7E7E7`, accent `#0068CC`, completed row `#C6FC9F`. Filled buttons are `#0068CC` in both themes because white on Hevy's `#008CFF` is only 3.4:1. Every text pair is at least 4.5:1. Figtree (SIL OFL) is self-hosted at `public/fonts/` and precached.
  - **Layout:** every screen renders its own header (back arrow that follows history, small centred title, actions on the right) and the app adds a bottom tab bar: Exercises, Check, Settings. Lists are full-width rows with thin dividers; the reps table copies Hevy's striped set table, with passing reps on the completed-row colour plus a ✓ (never colour alone). Long explanations sit behind a tap (`More` in `src/ui.tsx`).
  - **Screens:** Exercises has search and one row per exercise with its last result as a one-line brief (`summary.brief`). The exercise page has a thumbnail, name, Check form, and Summary / History / How to tabs; all setup and rule text moved to How to. Check has a phone-frame diagram of the view, Film a set / Choose a video (processing starts on pick), progress as a percentage and seconds left, and the camera fix that matters most first (`byImportance` in `camera.ts`, shared with the result screen). Pose lab is no longer linked; still at `#/lab`. The build stamp moved to Settings.
  - Settings can now undo the latest pinned note on any exercise, not only squat, bench and deadlift.
  - **Dev only:** `?theme=light|dark` overrides the phone's setting (the dark tokens are duplicated for it; `styles.test.ts` keeps them identical), and `?mock` renders every screen with made-up data through a stand-in Convex client (`src/dev/mock.ts`). Neither ships in production builds.
- **UI overhaul, Phase 3: coverage (Bryan approved the grouping, the fixes and hold mode, Dec 22).** Every one of Hevy's 451 built-ins has one state (`src/analysis/state.ts`, tested over `fixtures/hevy-exercises.json`): **342 Beta** (rules, not yet validated), **96 Can't be checked** (with a reason), **13 Record a reference**, **0 Ready** (nothing validated on real clips yet). The plan and every title's group are in `design/phase3-plan.md`.
  - **26 wrong matches fixed** before adding anything: titles that were judged by rules that don't fit (Pike Pushup, Inverted Row, dip machine, 21s, drag curl, neck curls, single-leg moves, lateral lunges...). Each now has its own pattern, group E, or no pattern. Rule: never widen a match to raise the count; a wrong judgment is worse than none.
  - **Group E reasons** (`CANT` in `patterns.ts`, shown as "Can't be checked: …"): cardio and sports have no reps to count; carries walk out of view; stretches and classes have no reps; jumps and throws are too fast for 15 fps and leave the ground; Olympic and ballistic lifts are too fast with several phases (incl. Deadlift High Pull, Kipping Pull Up, Muscle Up, Jump Shrug); twisting moves fault around the vertical axis, which one 2D view can't measure; circling and get-up moves have no single range; small alternating moves (Ab Scissors, Flutter Kicks, Heel Taps, Oblique Crunch) have no clear full rep; wrist work happens in the hand, and Forma tracks only the wrist joint; 21s are partial reps by design.
  - **Groups A–D**: 10 titles an existing pattern fits (walking lunges, chest-supported rows, squeeze/hex press, JM press, band pull-aparts, vertical traction); 35 new patterns (group B); 19 one-arm/one-leg, bent-over, two-phase and lowering-only patterns (group C); 10 timed holds (group D). Hevy's thumbnail file names settled ambiguous titles (Dragonfly is the dragon flag; Seated Triceps Press is a dip machine; Wide-Elbow Triceps Press is a Tate press; Standing Cable Glute Kickbacks is a donkey kickback; Lateral Leg Raises is a standing hip abduction).
  - **Still "Record a reference" (13)**: Bird Dog, Dead Bug, Fire Hydrants, Lateral Lunge, Lateral Squat, One Arm Push Up, Cross Body Hammer Curl, Pinwheel Curl, Chest Supported Y Raise, the four neck moves. Sides alternate every rep, or the working side can't be told; neck work needs head points.
  - **Engine changes**: `chooseSide` follows the working side (the far side when its signal moves over twice as much, or the side whose foot stays still with `pickSide`), which also protects one-arm side-view matches filmed from the wrong side. An adaptive signal under 0.06 torso lengths counts no reps (a still limb's jitter). Start and end readings take the best value in the 0.6 s outside the rep edge, because the trimmed edge sits short of lockout; good hinges, and bench's expert lockout, could read soft. New `ascentPlus` window (a press finishing after the hips) and `duration` measure (slow lowering).
  - **Hold mode**: a hold is one "rep": the longest stretch in position (at least 2 s, gaps up to 0.5 s); it breaks at the first rule failing for a full second. Sentences give the time: "You held a straight plank for 38 s. From 38 s, your hips sag or pike." This is the one exception to "no number with a unit" on the result screen; the time is the result itself. A linked Hevy set now stores `durationS` (Hevy's `duration_seconds`; optional, so the version on `main` is unaffected), and the result screen notes a gap of over 5 s.
  - **Tests**: every new pattern has `classify()` cases with look-alikes and a synthetic set (stick figures from `src/analysis/figure.ts`) where good reps pass and the fault from rep 3 is caught at rep 3. Engine note found doing this: a rep needs 40% of the set's own range, so a fault that shrinks the range below that isn't a rep at all (shows as a rep-count mismatch), and test faults keep 45–65% of the range.
- **Fixes (Dec 23, branch `fixes-and-guides`, off `ui-overhaul`; neither is on GitHub yet, Bryan merges):**
  - **Black bar at the bottom of Exercises, right after launch.** Cause: `index.html` used `apple-mobile-web-app-status-bar-style: black-translucent` until Dec 22, and iOS keeps that install-time setting for a Home Screen icon. Such an install is laid out a status-bar height short, leaving a strip at the bottom of the screen outside the page (WebKit bugs 313800, 336512). iOS paints it with the root background: `#000` in dark mode, under the `#1C1C1E` tab bar. Exercises is the launch screen, so that's where it shows. Fix: remove the Home Screen icon and add it again. In code, `html` now has the bars' colour and `.app` the page colour (`html:has(.app.no-tabs)` keeps the page colour on screens without a tab bar), so the strip and any overscroll match the tab bar. Manifest `theme_color`/`background_color` were `#000000` from the old dark-only look; a manifest can't follow the theme, so they're now the light (default) theme's `#ffffff`, and the two media `theme-color` meta tags still switch at run time.
  - **Press feedback** (`src/press.ts`, "Press feedback" in `styles.css`): one global pointer listener sets `data-pressed` on the nearest `a[href], button, summary, label.button, label.setting, .controls label, [data-press]` (not when disabled); cleared at once past 10 px of movement or on `pointercancel`, held at least 100 ms on a quick tap, then `data-released` eases back over 200 ms. Look: an inset box-shadow tint (`--press-tint`: black 8% light, white 12% dark, so rows lighten on black), filled buttons a black 22% tint in both themes, video frames `brightness(.8)`, buttons and `.card` scale to 97% (not rows, tabs, segmented controls, dots or the swipe action; not with Reduce Motion). Tap highlight off; `:focus-visible` outline. Trend table rows and chart dots carry `data-press`.
  - **Remove an exercise** (Bryan's spec): swipe left on an Exercises row (`SwipeRow` in `ui.tsx`: `touch-action: pan-y`, direction from the first 8 px, ignores touches within 24 px of the left edge, 88 px red Delete, one row open, tap elsewhere or scroll closes, release after a swipe never opens the row), or "Remove this exercise" at the bottom of the exercise's How to tab, for every exercise. The row collapses and a toast says "<title> [and N checks] removed" with Undo for 5 s (`src/remove.ts`); only then does `exercises.remove` run. Going to the background cancels it. Squat, bench and deadlift are hidden per user (`users.hidden`, in `auth.me`) and come back by picking them in Add exercise (`exercises.restore`). `exercises.remove` returns the deleted check ids and the app deletes their videos; `analyses.existing` plus `sweepClips` delete videos whose check is gone, once per launch (null without a session, so nothing is deleted then). Hevy notes and routines stay. Backend changes are additive, so the frontend on `main` keeps working against them.
  - Tests: `convex/exercises.test.ts` uses `convex-test` (dev dependency, edge-runtime environment; Convex skips files with two dots when deploying).
- **Analysis stuck at 0%, fixed (Dec 23, branch `fix-analysis-bar-guides`).** What the code showed: since the UI overhaul, Check and Reference started `runPose` by themselves as soon as the file's URL was set (no tap), the video lost its `controls`, and `runPose` waited for `loadedmetadata` before calling `play()`, with no time limit anywhere. iOS may not load a video until it's played, so the two could wait on each other forever. Which step hung on Bryan's phone is confirmed only by Settings › Last analysis. Now:
  - `AnalyzeVideo` (`src/screens/Analyze.tsx`) is shared by Check and Reference. It starts by itself; when iOS wants a tap (play refused, as in Low Power Mode, or metadata/frame never arriving) it shows a large Analyze button, and the tap starts it. Other failures: a sentence and Try again (a failed save retries without redoing pose).
  - `runPose` calls `play()` before its first await (keeps a tap's permission, and makes iOS load the file), then waits for metadata, play and the first painted frame (`requestVideoFrameCallback`), pauses, and refuses flat frames (checked at the start and middle). Limits in `LIMITS` (pose.ts): metadata 10 s, play 5 s, frame 5 s, each seek 10 s, download stall 30 s, model start 60 s.
  - It downloads the wasm and model itself (progress for "Getting ready · N%", stall limit) and hands MediaPipe the bytes. A failed download or model start is forgotten, so Try again starts fresh.
  - Screen steps: Loading video → Getting ready → Checking the camera setup → progress with time left.
  - Service worker: the pose cache is named `pose-<hash of the wasm and models>` (vite.config.ts), only 200 responses are kept, and main.tsx deletes older pose caches.
  - Settings › Last analysis (localStorage `forma.lastAnalysis`, saved at every step so a hang shows the last step reached): steps with times, the failure and its detail, build, clip type and size, Home Screen or tab, started by itself or by a tap. Copy button.
  - Tests: `src/pose.test.ts` (metadata never arrives, play refused, play never settles, seek never finishes, blank frames, model fails once then loads). Playwright (`npx playwright test`, `e2e/`): Chromium runs Check form start to end (no-person clip → camera message; the squat guide → result screen; play refused until a tap → Analyze → finished). Playwright's WebKit on Windows decodes no video at all (media error 4 for MP4 and WebM), so there it only checks the "can't be opened" sentence.
- **Tab bar taller on Exercises than Settings (Dec 23).** Likely cause, from community reports of WebKit bug 301108 and to be confirmed on Bryan's phone: iOS 26 can start a Home Screen app one status bar short and grows it to the full screen only when the page is taller than that. `.app` was `min-height: 100svh` (the short height), so a short page (Exercises at launch) kept the short viewport, and the strip below the bar was painted with `html`'s background, which since the morning of Dec 23 was the bar colour, so the bar looked taller. Settings is longer than the screen, so iOS grew the app there. Fix: in standalone mode `.app` is at least `min(100lvh, calc(100svh + env(safe-area-inset-top)))` (the min() keeps an opaque-status-bar install from scrolling), and `html` is the page colour again, so any remaining gap shows instead of being hidden. Settings › Diagnostics (localStorage `forma.diag`) shows layout numbers on every screen (innerHeight over time, vh/svh/dvh/lvh, safe areas, the bar's position) with html magenta, the page cyan and the tab bar green; its Old layout switch puts back `min-height: 100svh` to compare on one install.
- **Previews:** `VITE_CONVEX_URL` is a Production-only Vercel variable, and `vercel build` fails on this Windows account (symlink permission). Preview recipe: `npm run build`, copy `dist/` to `.vercel/output/static/` with `{"version":3}` in `.vercel/output/config.json`, then `vercel deploy --prebuilt` from the repo root (`--prod` for the live site; the Convex URL comes from `.env.local`, the same `wooden-alligator-596` as before; `happy-otter-123` in the bundle is an example string inside the Convex library). Previews are behind Vercel Authentication; share links (23 h) let a phone in. Live since Dec 23, 10:34 UTC: branch `fix-analysis-bar-guides`.
- **Guides (Part 3, Dec 23).** The stick-figure camera diagram is gone. Check and How to show the exercise's guide when it has one, otherwise the Hevy thumbnail and the setup line; never another exercise's. **Bryan (Dec 23): a guide is a GIF-style loop that repeats for as long as the page is open, never a video to tap.** So it's an animated WebP in an `<img>` (iOS plays images in Low Power Mode too); under Reduce Motion the first frame shows instead (`<picture>` source).
  - Rendered ahead of time by `guides/blender/guides.py` in Blender 5.3 with the MPFB extension (base human, CC0; `game_engine` rig): a grey mannequin (no eyes or hair), studio backdrop with no horizon, AgX, EEVEE, 720×720, 30 fps, one rep with eased motion and pauses, looping without a jump. Output: `public/guides/<slug>.webp` (animated, loops forever, quality 88: 107–364 KB) and `.jpg` (first frame); `guides/video/<slug>.mp4` (same frames, H.264, for the MediaPipe check only, not shipped; a real GIF of the same frames would be 5.5 MB). The slug is Hevy's title lowercased with dashes (`src/guides.ts`); vite.config.ts lists the folder with content hashes, so the app knows which exercises have a video and each URL changes when it's re-rendered. Original work: no Hevy animation, no Mixamo.
  - Posing: every frame is computed, not left to Blender's IK: a rigid torso (lean, move, or lying on a bench), two-bone IK for legs (feet planted) and arms (hands on the equipment's grip points), hands oriented from finger and palm directions with the forearm taking most of the roll, fingers curled around the handle. An exercise is a movement (key poses over k = 0..1) + equipment + view + camera, so variations reuse a movement.
  - Form check: the script writes `guides/landmarks/<slug>.json` (the figure's joints as MediaPipe's 33 points, projected through the render camera); `src/analysis/guides.test.ts` runs three loops through Forma's analysis with that exercise's judge and requires 3 reps, no camera problems and every rule passed. `e2e/guides.spec.ts` does the same on the rendered video through MediaPipe: the curl passes; squat and bench are recorded known failures (the near plate hides the wrists, as in any true side view; MediaPipe's hip reads the squat bottom about 15° shallower than the true thigh angle: true −8°, read +7°). These are findings about the rules and camera advice, not about the guides.
  - Loaded with the page that shows it; the service worker cache `guides` (CacheFirst, 200s only) keeps it offline. URLs carry the content hash.
  - `.gitignore` allows `guides/video/*.mp4` and `e2e/*.mp4` (ours); private clips stay ignored; `guides/out/` (rendered frames) and `__pycache__/` are scratch. `guides/coverage.md` (a file snapshot from `src/analysis/guideCoverage.test.ts`) lists which checkable exercises still lack a guide.
- **Guides, step 2 (Dec 23, Bryan approved the pilot "for now"): one guide per movement pattern**, using each pattern's most common Hevy exercise; squat, curl and press reuse the pilot's movements, and the deadlift pattern reuses Deadlift (Barbell). 97 guides in all (3 pilot + 94), each passing its own pattern's rules on the mannequin's joints, except the two known mismatches below.
  - Code: `guides/blender/guides.py` (command line), `core.py` (figure, posing, landmarks, camera, render), `kit.py` (equipment from primitives: bars, dumbbells, kettlebell, plates, benches, pull-up station, dip bars, box, wall, cable towers and handles, machines with weight stacks), `moves.py` (movements in five batches: standing free weights, bench and floor, bars and hanging, cables, machines; `GUIDES` at the end). Posing extras: spine flexion and side bend (`flex`, `flex_w`, `side`), shrugs, feet on the toes or hanging with the shin, open hands, cables, bands and moving lever arms, any camera direction.
  - Flags: `--check` writes only landmarks (seconds per guide), `--frames ends --preview` renders the start and turn at 360 px into `guides/out/<slug>-preview/`, `--resume` keeps frames an interrupted render wrote. Render one Blender at a time: on this machine (no dedicated GPU) two in parallel are slower than one (about 37 frames a minute alone, 32 EEVEE samples). WebP quality steps down 88 → 82 → 76 → 70 until the file is at most 350 KB (busy or long loops, such as plank push-up, need 76); all 97 are 91–350 KB.
  - Rule findings (the guides show correct form; Forma's patterns can't read it): **scapular pull-up**: with straight arms the shoulder joints rise about 2 cm, below the 0.05-torso rise the rule needs, and no rep is detected; **leg press**: on a 45° sled the knee's height peaks mid-press, so the knee-height signal counts each rep twice (and a horizontal leg press, in the same pattern, barely moves the knee vertically); **front views with an arm pointing at the camera** (band pull-apart, one-arm reverse fly, one-arm crossover): any real elbow bend projects as a large false change of elbow angle, so those guides keep the arm exactly straight; **seated press** (`pressSeated`): its "top" is arms extended, so the rep has to start there. Plus the pilot's MediaPipe findings (plate occlusion, squat depth read about 15° shallow). `src/analysis/guides.test.ts` lists the two mismatches as `it.fails`.
- **Guides, step 3 (Dec 24, Bryan: "deploy then start step 3"): equipment, grip and position variations.** 245 more guides (342 in all: every checkable exercise), each a step-1/2 movement made into a parametrised family in `moves.py` (section "step 3"): `squat_v` (+ load functions: back/front rack, goblet, kettlebell, overhead, Zercher, dumbbells, band, straps, belt, sumo), `curl_v`/`curl_arm` (grips sup/semi/neutral/pron/Zottman; dumbbells, barbell, EZ, cable bar/rope/D, band, kettlebell, plate), `press_v` (flat/incline 30°/decline 15°/floor; barbell, Smith, dumbbells, squeeze, hex, cable), `row_v` and its machine/landmine/seal/chest-supported cousins, `lunge_v` (stationary, forward, reverse, curtsy, Bulgarian), `ohp_v`, `pull_up_v`/`push_up_v`/`dip_v`, `overhead_ext`/`pushdown_v`, `dl_v`/`rdl_v`, `bridge_v`, `cable_row_v`/`machine_row`, `lpd_v`, the raise/shrug/calf families, `fly_v`, `crunch_v`, and `tweak`/`lifted` for one-off changes. New kit: Smith machine, platforms, EZ bar, hex dumbbell, decline bench, trap bar, power rack with pins, landmine bar and pivot, rings, assist machine frame, V-bar.
  - Titles that are the same exercise as an existing guide reuse its movement: Dragonfly (Dragon Flag), Jackknife Sit Up (V Up), Plate Squeeze (Svend Press) (Plate Press), Seated Triceps Press (Seated Dip Machine), Rear Kick (Machine) (Glute Kickback (Machine)), Split Squat (Dumbbell) (the stationary lunge).
  - **Bryan's answers (Dec 24)** for the 7 ambiguous titles: Hack Squat = the barbell held behind the legs (Hack Squat (Machine) is its own title); Squat (Machine) = Smith-style (the Smith squat's movement); Pendulum Squat (Machine) modelled on his reference photo (gymleco 045: a long lever pivoting at a front post above shoulder height, shoulder and back pads hanging from it, plate horn behind, feet forward on an angled plate; the pads swing down on the lever's arc and the torso reclines with them, so the feet sit well forward); Decline Bench Press (Machine) = lying on a decline bench, handles on levers pivoting behind the head; Walking Lunges = in place as on a treadmill, the planted feet sliding back a stride while the back foot swings through. A walking-lunge loop is two strides (left, right), so `guides.test.ts` expects 2 reps a loop for those (`REPS_PER_LOOP`). Their WebPs are the size exception: two strides in 5.2 s don't fit 350 KB even at quality 58, so they're quality 64 at about 400–416 KB.
  - **3D check:** landmarks now carry `frameM` (the frame height in metres), so a scratch check can rebuild 3D joint angles from x, y (× frameM) and z (camera depth, metres). Side views hide bends toward the camera; this caught: every dip bottoming at a 15° elbow (shoulders sinking straight down between the hands; now upper arms level, shoulders forward, elbows 70–74°; this also fixed the live Chest Dip guide), dumbbell/kettlebell/landmine presses stopping 7.5 cm short of lockout (the handle, not the wrist, was put at arm's length), machine rows finishing at a 10–37° elbow, and the incline chest press at 120°. All 97 earlier guides were audited the same way; only the chest dip was wrong.
  - New rule findings (recorded as `it.fails` in `guides.test.ts`): **suspension bicep curl** (upper arms point up at the anchor, so the wrist is highest mid-curl and the wrist-height signal counts each rep twice); **single-leg press** (the same 45° sled problem as the leg press). Fly patterns allow at most 35° of elbow bend, so the Pec Deck guide uses the handle version with nearly straight arms, not elbows bent on arm pads; front-view flyes keep the arms exactly straight (the arm points at the camera as the hands meet, and any bend reads as a large false angle). On a horizontal calf extension the toes drop as the ankles point (on the 45° sled they rise), so that loop starts pointed, where the pattern starts counting.
- **Squat depth and bench limits paused, tracking reset (Bryan, Dec 29).** Measured on the guide videos (lite, CPU, 15 fps) against the mannequin's true joints:
  - **Squat:** a plate over the shoulders makes MediaPipe put the hip too high and too far forward: depth reads 17–20° shallow with the plate, up to 6° without. Painting a plate onto plate-free guides added 7–16°; the same plate off to the side added almost nothing. Hip visibility stays 1.00, so it can't detect this. `depth` on Squat (Barbell) is now `experimental` (measured, not judged or shown).
  - **Bench:** hidden wrists are only part of it. MediaPipe also puts a lying lifter's shoulder 3–6 cm toward the head, so the plate-free dumbbell bench misreads bar path too. `barPath` and `lockout` on Bench Press (Barbell) are judged by drift from rep 1 only; `best` keeps them reading the same frame as before. A fault on every rep isn't flagged.
  - **Tracking carried over between clips:** the cached landmarker started each clip from the last clip's track (bench after squat lost 19 frames, alone 8). `runPose` now resets it by switching the running mode.
  - **Tried and dropped:** a fixed degree offset and a rigid leg-length correction (both would pass IMG_8490's five shallow squats), and a thigh-shortening check (doesn't separate good readings from bad).
  - The user sees `Profile.notChecked` on the result, More info and How to. **Unproven:** the size of these errors on real people. Bring the limits back only from labelled real clips, never to pass the guides. Pattern exercises (e.g. Front Squat, Close Grip Bench) keep their own limits.
- **Framework layout (Dec 20):** `src/analysis/profile.ts` (engine), `profiles.ts` (squat, bench, deadlift configs), `generic.ts` (reference engine), `analyze.ts` (dispatch by exercise key); `convex/exercises.ts` (added exercises, references, search); `src/screens/{AddExercise,Reference}.tsx`.

### Hevy OAuth facts (developers.hevy.com/authentication, read Dec 18)

- Authorize: `https://hevy.com/oauth/authorize?client_id=…&redirect_uri=…&state=…`. No scope parameter: scopes are fixed on the OAuth app. `redirect_uri` must match one of the app's redirect URIs. On decline, the redirect carries `error=access_denied`.
- Code: single use, expires after 10 minutes.
- Token: `POST https://hevy.com/api/token`, form-encoded. Exchange: `grant_type=authorization_code, code, client_id, client_secret`. Refresh: `grant_type=refresh_token, refresh_token, client_id, client_secret`. The response has `access_token, token_type, expires_in (3600), refresh_token`; the exchange also returns `user_id, username, profile_pic`. Each refresh token works once.
- API: `https://api.hevyapp.com`, header `Authorization: Bearer <access_token>`.
- Webhook: POST JSON `{type: "workout.created", workoutId, userId}`. The `Hevy-Signature` header is `sha256=` + hex HMAC-SHA256 of the raw body, keyed with the client secret. Answer 200 within 5 s; anything else is retried 3 times (1, 5, 15 min), then the URL is removed. Redirects aren't followed.

### Commands

- `npx convex dev`: push backend (dev deployment `wooden-alligator-596`)
- `npm run dev` / `npm run build` / `npm test` / `npm run typecheck`
- Windows note: use PowerShell for npm/npx. The Git Bash npm shim on this machine is broken.

---

## Summary and decisions

Build a free web app that people add to their iPhone Home Screen. It analyzes barbell squat, flat bench and deadlift videos on the phone itself, links each set to Hevy, and enters Hevy Labs under Best Insight. Target submission is Jan 15, 2027, one day before the Jan 16, 23:59 PST close.

| Decision | Choice | Reason |
|---|---|---|
| Category | Best Insight | Judged on sound reasoning and honesty about what the data shows, which fits a phone-camera tool with stated limits |
| Where it lives | Separate companion app, not inside Hevy | Hevy offers outside developers no way to add features to its app |
| Platform | Web app installed to the Home Screen (PWA) | No Mac for Swift; any iPhone install needs Apple's $99/year program; budget is $0 |
| Lifts in v1 | Squat (Barbell), Bench Press (Barbell), Deadlift (Barbell) | Your scope |
| Camera | One fixed side view per lift; left or right side both accepted | Your call; side view covers depth, torso angle, bar path and lockout |
| Ideal form | Joint-angle limits drafted to match Hevy's mannequin; you verify each against the animation in Hevy | The API returns only a still thumbnail per exercise, and the animation belongs to Hevy |
| Hevy use | Link the set (weight, reps, RPE), trends from exercise history, write-back after approval | Your call (a, b and c) |
| Feedback | Replay with skeleton overlay that opens on the first breakdown rep | Your call |
| Coaching text | Rule-based cue library; optional Claude coaching (opt-in, Dec 22) | Rules are free and need no provider; Claude adds summaries, drafted rules and trend explanations for users who turn it on |
| Video storage | Kept on the phone in the app's own storage, with export to Files | Free, and the video never leaves the device |
| Budget | $0: pose model runs on the phone, Convex free tier, free static hosting | Your call; LLM and paid backend come later |

Inputs confirmed Dec 18:

- 20 hours per week, about 80 hours to the Jan 15 submission. The schedule budgets 78.
- iPhone 12 as the test device. It is likely the slowest phone the app will meet, so passing on it covers most judges.
- Hevy Pro is active, so the OAuth app can be created now.

## Setup decisions for Claude Code

The app is called Forma. Everything below is fixed before the first line of code.

| Setting | Value |
|---|---|
| App name | Forma. Presented as an independent companion for Hevy users. Never use the Hevy logo or wording that suggests Hevy built, runs or endorses it |
| OAuth scopes, fixed when the app is created | read-workout, read-exercise, modify-exercise, modify-routine. Not read-profile, not modify-workout |
| Units | kg/lb switch in Settings, default kg, saved per user in Convex and cached on the device. Hevy returns weight_kg; store and compute everything in kg and convert only for display (1 kg = 2.20462 lb), shown to 1 decimal place. Text in pinned notes uses the user's chosen unit; routine set weights sent to Hevy are always kg |
| Hosting | Vercel (chosen Dec 18) |
| Backend | Convex project forma. HTTP actions at /oauth/callback and, only if the link prompt ships, /hevy/webhook |
| Secrets | HEVY_CLIENT_ID, HEVY_CLIENT_SECRET, TOKEN_ENCRYPTION_KEY in Convex environment variables only. Never in client code, the repo or logs |
| Repo | forma; .env in .gitignore before the first commit; this plan saved as CLAUDE.md |
| App stack | Vite, React, TypeScript, vite-plugin-pwa, @mediapipe/tasks-vision, Vitest |

### Day 1 order

1. Create the Convex project and deploy a stub /oauth/callback HTTP action. Copy its URL.
2. In the developer portal, create the OAuth app "Forma" with the four scopes and that URL as the redirect URI. Accept the developer terms.
3. Put the client ID and secret into Convex environment variables. Generate the token encryption key.
4. Scaffold the repo with the app stack above and commit CLAUDE.md.
5. Build the OAuth flow: authorize URL with a random state that is checked on return, code exchange on the server, encrypted token storage, and one refresh at a time per user, saving the new refresh token before using the new access token.
6. Film one side-view bench set for the week 1 check.
7. Ask in the Labs Discord how many judges will connect and whether apps get reviewed past 10 accounts.

### Rules for Claude Code

- Weights are kg everywhere except the screen.
- Never call PUT /v1/workouts/{workoutId}.
- Every write to Hevy goes through the approval card.
- No Hevy calls from the browser; all go through Convex actions limited to the endpoints in this plan.
- One phase per session. A phase is done when its tests pass on fixtures and its gate is met.

## Hard constraints

A free web app still needs a small server, because Hevy's OAuth secret can't live in the browser. Every other constraint below shapes a specific part of the build.

| Constraint | Source | Effect on the build |
|---|---|---|
| Project must use an OAuth app from the Hevy Developer Portal and the Hevy API | Labs rules | Hevy integration is required, not optional |
| One main category per entry | Labs rules | Insight only |
| Judges test with their own Hevy accounts; up to 10 accounts can connect before Hevy reviews the app | Labs rules | Ship sample videos so judges without a squat clip can still test |
| Submissions close Jan 16, 2027, 23:59 PST; features added later are not judged | Labs rules | Feature freeze Jan 13 |
| Code-for-token exchange and every refresh need the client secret, sent from a server | Hevy authentication | Convex backend holds tokens and calls Hevy |
| Access token lasts 1 hour; each refresh token works once | Hevy authentication | One refresh at a time per user, saved before use |
| Request only the permissions the features need | Developer terms, clause 7 | Skip modify-workout unless image upload ships |
| No combining data across users for statistics or benchmarking; no AI training on Hevy data | Developer terms, clause 6 | Trends compare a user only to their own past sets; no population norms |
| Delete Hevy data when the user disconnects | Developer terms, clause 9 | Disconnect button wipes that user's backend rows |
| Hevy's name allowed only to describe an independent companion; no Hevy logo in the app logo | Developer terms, clause 11 | Name it "X for Hevy" style at most, own logo |
| 1,000 requests per 5 minutes per IP; 100 image uploads per 24 hours per account; 40 new routines per 5 minutes per account | Rate limits | All users share the server's IP limit; fine for 10 accounts |
| Safari deletes script-written storage after 7 days of use without visiting the site; Home Screen web apps are exempt | web.dev storage guide | Onboarding must get users to Add to Home Screen before saving videos |
| Exercise templates expose a thumbnail URL, no animation | Hevy API reference | Show the thumbnail beside the analysis; encode the ideal as angle rules |

## System architecture

All computer vision runs in Safari on the phone. Convex exists only to hold the Hevy secret and tokens, call Hevy, and store per-rep results. A free static host serves the app files. Hevy's workout.created webhook, if used, also lands in Convex.

| Layer | Stack |
|---|---|
| App | React, TypeScript, Vite, vite-plugin-pwa for install and offline shell |
| Pose | @mediapipe/tasks-vision Pose Landmarker, lite model first, full model if the phone keeps up |
| Analysis | Plain TypeScript modules: segment.ts, metrics/<lift>.ts, ideal.ts, breakdown.ts, cues.ts |
| Backend | Convex: HTTP actions for the OAuth callback and webhook, actions for Hevy calls, tables for users, analyses, reps and writes |
| Tests | Vitest on landmark fixtures; one Playwright smoke test of the upload flow |

## Hevy API integration

Request four scopes: read-workout, read-exercise, modify-exercise and modify-routine. Add modify-workout only if keyframe image upload ships, since it also allows editing workouts.

| Feature | Endpoint | Scope | Notes |
|---|---|---|---|
| Find the three lifts | GET /v1/exercise_templates | read-exercise | Match titles Squat (Barbell), Bench Press (Barbell), Deadlift (Barbell); cache the IDs and thumbnail_url. Confirm exact titles on first run |
| (a) Link a video to a logged set | GET /v1/workouts, GET /v1/workouts/{workoutId} | read-workout | User picks workout, then exercise, then set. Store weight_kg, reps, rpe, set type. Allow "not logged yet" and link later |
| (a) Prompt to link after logging | App webhook workout.created | read-workout | Convex HTTP action checks the HMAC signature and answers 200 within 5 s. Optional |
| (b) Trends | GET /v1/exercise_history/{exerciseTemplateId} | read-workout | Per-set weight, reps, RPE over time, joined with this user's stored rep metrics |
| (c) Pin a form cue | POST /v1/pinned_notes; PUT and DELETE /v1/pinned_notes/{noteId} | modify-exercise | Shows on that exercise in Hevy every session. Undo from the app via DELETE |
| (c) Corrective routine | POST /v1/routines | modify-routine | The API has no delete route for routines, so undo happens in Hevy |
| (c) Keyframe image (stretch) | POST /v1/workouts/{workoutId}/images | modify-workout | Max 3 images and videos per workout; no delete route |

Never call PUT /v1/workouts/{workoutId}. It takes the whole workout body, so a stale or partial body could overwrite the user's log. Pinned notes and routines cover write-back without that risk.

Every write goes through the same approval card:

1. Show the exact text or exercise list that will be written, and where it appears in Hevy.
2. Say whether it can be undone from this app (pinned note: yes; routine and image: no, only in Hevy).
3. Write only after the user taps "Add to Hevy".
4. Log the write in the app with its Hevy ID, and an undo button where the API allows one.

The insight from (a) and (b): for each lift, plot the first breakdown rep against load as a share of the user's estimated 1RM, plus logged RPE. Estimate 1RM from exercise history with Epley: e1RM = weight × (1 + reps / 30). Show no load pattern until the user has at least 5 analyzed sets of that lift, and always show the sample count.

Compare detected reps with logged reps on every linked set. A mismatch is shown as a tracking problem, not hidden.

All Hevy calls go through Convex actions limited to the endpoints above. That keeps the client secret server-side and avoids running a general-purpose proxy, which the terms prohibit.

## CV pipeline and per-lift rules

MediaPipe Pose Landmarker runs in Safari on the phone. A TypeScript engine turns its 33 landmarks into per-rep metrics and flags the first rep that breaks a rule.

1. Camera check on the first 2 s. Require one person, ankles and wrists visible (visibility ≥ 0.6), and the lifter at least 40% of frame height. Confirm a side view: shoulder width in the image under 35% of shoulder-to-hip length. Otherwise reject with a specific fix, such as "move the camera back".
2. Side and mirroring. Use the side with higher average landmark visibility. Mirror x so the lifter always faces right. This is what lets either side work.
3. Pose extraction. Use detectForVideo in VIDEO mode with increasing timestamps. Seek frame by frame instead of playing live, so no frames drop. Sample at 15 fps by default, 30 fps as an option. Try the GPU delegate, compare it with CPU on test clips, and fall back to CPU if they disagree.
4. Cleaning. Drop points below 0.5 visibility, interpolate gaps of 3 frames or fewer, then smooth with a One Euro filter.
5. Scale. Multiply x by width / height to fix aspect ratio. Divide distances by the lifter's median shin, upper-arm or torso length, so no camera calibration is needed.
6. Rep segmentation. Track hip height (squat, deadlift) or wrist height (bench). Count a turning point only with prominence ≥ 0.25 shin lengths and a rep lasting ≥ 0.6 s.
7. Per-rep metrics from the tables below. Each rep gets a confidence: the share of its frames where the needed landmarks passed visibility.
8. Breakdown. A rep fails if a metric crosses its limit, or drifts past its tolerance compared with rep 1. The first failing rep with confidence ≥ 0.8 is the breakdown rep. Reps under 0.8 show as "can't assess", never as a pass.
9. Cue lookup. Each fault maps to one cue, one accessory exercise and one tip for filming the next set.

Every limit below is a draft starting value. Check it against the mannequin in Hevy, then tune it on test clips.

### Squat (Barbell): side view, camera at hip height, 3 to 4 m away

| Metric | How it's measured | Draft limit | Drift vs rep 1 |
|---|---|---|---|
| Depth | Thigh angle at the bottom (hip-to-knee line vs horizontal) | ≤ 0°: hip joint level with or below the knee | None, absolute |
| Torso lean | Shoulder-hip line vs vertical at the bottom | Mannequin value ± 10° | +8° |
| Hips lead out of the hole | Hip rise ÷ shoulder rise over the first 30% of the ascent | ≤ 1.3 | +0.3 |
| Bar over midfoot | Wrist x minus midfoot x, ÷ shin length | ≤ 0.15 | +0.1 |
| Heel lift (experimental, off by default) | Heel rise ÷ shin length | ≤ 0.05 | None |

The side view can't see knee cave, hip shift or lower-back rounding. The app says so on every squat result.

### Bench Press (Barbell): side view, camera at bench height, level with the shoulder

| Metric | How it's measured | Draft limit | Drift vs rep 1 |
|---|---|---|---|
| Touch point | Wrist x at the bottom vs shoulder x, ÷ upper-arm length | Mannequin value ± 0.15 | +0.1 |
| Bar path at lockout | Wrist x at the top vs shoulder x, ÷ upper-arm length | ≤ 0.15, wrist roughly over the shoulder | +0.1 |
| Lockout | Elbow angle at the top | ≥ 165° | −10° |
| Hips leave the bench | Hip rise during the press ÷ torso length | ≤ 0.05 | None |

The side view can't see elbow flare, an uneven press or shoulder-blade position. Pose models are weaker on people lying down, so bench gets tested first.

### Deadlift (Barbell): side view, camera at hip height

| Metric | How it's measured | Draft limit | Drift vs rep 1 |
|---|---|---|---|
| Setup | Shoulder x minus wrist x at liftoff, ÷ upper-arm length | ≥ 0: shoulders over or ahead of the bar | None |
| Hips shoot up | Torso angle change from liftoff until the wrist passes knee height | Mannequin value + 10° | +8° |
| Bar drift | Largest wrist x distance from its liftoff spot before knee height, ÷ shin length | ≤ 0.15 | +0.1 |
| Lockout | Hip angle (shoulder-hip-knee) and knee angle at the top | Both ≥ 170° | −8° |
| Leaning back at lockout | Shoulder x behind hip x, ÷ torso length | ≤ 0.1 | None |

Pose models have no spine points, so spine rounding can't be measured. The app states this on every deadlift result.

For all three lifts, concentric time per rep is reported as a fatigue signal, never as a form fault.

### Matching the mannequin

Open each exercise in Hevy, pause the animation at the bottom and top positions, and measure the angles on a private screenshot. Put the values in ideal.ts with a comment naming the frame. Keep the screenshots out of the repo and the app, since the animation is Hevy's. If the mannequin isn't shown from a true side view, its angles are distorted; note that and estimate by eye.

## Replay UI

> Superseded for the result screen by "UI overhaul, Phase 1" in the decisions at the top (Dec 22). The replay player below now lives on each rep's page under More info.

The result screen opens paused on the first breakdown rep. The skeleton is drawn over the video, and the joints behind the failed metric are shown in red with their angle printed beside them.

### Screens

1. Lifts. Three cards, each showing the Hevy thumbnail (loaded from thumbnail_url, never stored), the title, the last check date and the last breakdown in one line.
2. Lift page. A "Check form" button, a camera setup guide for that lift, a list of past checks, and the trend chart (breakdown rep vs share of e1RM).
3. Upload and link. Pick a video from Photos or record one. Link it to a logged Hevy set or choose "not logged yet". A progress bar shows processing with a time estimate.
4. Result. Described below.
5. Settings. kg/lb switch, connected Hevy account, permissions granted, disconnect and delete, storage used, export video.

### Result screen

- Video with overlay. A canvas sits over the video element. Stored landmarks are drawn on each frame using requestVideoFrameCallback, interpolated between the 15 fps samples.
- Reference lines. Squat: a horizontal line at knee height for depth. Bench: a vertical line through the shoulder. Deadlift: a vertical line at the wrist's liftoff position for bar drift.
- Rep strip. One chip per rep under the video: pass, fail or can't assess. The breakdown rep is selected on open.
- Controls. Speed at 0.25x, 0.5x and 1x, frame step, loop the selected rep. A toggle overlays rep 1 as a faded ghost skeleton, time-matched to the selected rep, so the change is visible.
- Findings. One line per failed metric: measured value, limit, rep 1 value, confidence, cue and one accessory exercise. Below that, one line on what this camera view can't see.
- Hevy panel. Linked set (weight × reps at RPE), the rep-count check, and buttons that open the approval card for each write.

Run detection on the frames the video element displays. That way landmark coordinates follow the same rotation as what the user sees, which avoids the usual portrait-video rotation bug on iPhone.

## Video storage, privacy and data handling

Raw video and frame-by-frame landmarks never leave the phone. The backend holds only per-rep results, the linked set details and the Hevy tokens.

| Data | Where it lives | Kept until | Size per 30 s set |
|---|---|---|---|
| Raw video | Phone, the app's private file storage (OPFS) | User deletes it | Same as the original clip |
| Landmarks per sampled frame | Phone, next to the video | Deleted with the video | About 240 KB (33 points × 4 values × 450 frames, 32-bit) |
| Per-rep metrics, breakdown rep, camera side | Convex | User disconnects | Under 5 KB |
| Linked set: workout ID, weight, reps, RPE | Convex | User disconnects | Under 1 KB |
| Hevy access and refresh tokens | Convex, encrypted with a key held in Convex environment variables | Disconnect, or a 401 from Hevy | Under 1 KB |
| Write log: pinned note and routine IDs | Convex | User disconnects | Under 1 KB |

### Keeping videos watchable

- Onboarding asks the user to Add to Home Screen before the first save. Safari's 7-day deletion rule doesn't apply to Home Screen web apps.
- After install, call navigator.storage.persist() and show usage from navigator.storage.estimate() in Settings.
- Export any video through the share sheet (navigator.share with files) to Files or Photos.
- Onboarding states plainly: videos live inside this app, and removing it from the Home Screen deletes them.

### Privacy notice

Hevy's terms require a published notice. Write one page covering what is stored and where (table above), why, that no AI provider receives any data in v1, that video stays on the phone, and how to delete everything (Disconnect in Settings). Link it on the connect screen, before the Hevy consent page.

When you later add an LLM or cloud video backup, the terms' AI rules apply. Name each provider, state how long it keeps data, and use a plan that bars the provider from reusing it.

## Schedule to Jan 16, 2027

Six phases over 28 days, with two go/no-go gates in the first two weeks. Gate 1 tests the riskiest part, on-phone pose tracking and bench, before anything is built on top of it.

1. **Dec 19 to 25: foundations.** Create the OAuth app and Convex project. Build the OAuth callback, token storage and refresh. Ship the PWA shell with an install prompt. Run MediaPipe on a picked video with a progress bar. Film the first test clips, bench first.
   - Gate: a 30 s clip processes on your iPhone in 60 s or less, and bench landmarks hold through every rep.
2. **Dec 26 to Jan 1: analysis engine.** Side detection and mirroring, cleaning, rep segmentation, metrics for all three lifts, mannequin values in ideal.ts, the breakdown rule, fixtures and Vitest.
   - Gate: rep counts are 100% correct on clean clips.
3. **Jan 2 to 5: replay.** Skeleton overlay, reference lines, rep strip, rep 1 ghost, camera-check messages, cue library.
4. **Jan 5 to 8: Hevy.** Set linking, exercise-history trend, pinned note and routine writes behind approval cards, disconnect and delete.
5. **Jan 9 to 13: validation.** Full run against the targets, tune limits or mark metrics experimental, privacy page, onboarding, sample videos. Feature freeze at the end of Jan 13.
6. **Jan 14 to 15: package and submit.** README with the results table, three screenshots, judge rehearsal, submit on Jan 15.

At 20 hours per week the plan uses 78 of about 80 hours, leaving roughly 2 hours of slack. The webhook prompt and keyframe image upload are outside the budget and only happen if a phase finishes early.

| Phase | Dates | Hours | Biggest time sink |
|---|---|---|---|
| Foundations | Dec 19 to 25 | 18 | Getting MediaPipe stable in iOS Safari; first filming session |
| Analysis engine | Dec 26 to Jan 1 | 20 | Rep segmentation edge cases; checking the mannequin |
| Replay | Jan 2 to 5 | 10 | Keeping the overlay in sync with the video |
| Hevy | Jan 5 to 8 | 12 | Approval cards; joining history with stored results |
| Validation | Jan 9 to 13 | 12 | Second filming session, labeling reps, Kinovea checks |
| Package and submit | Jan 14 to 15 | 6 | Fixes from the judge rehearsal |
| Total | | 78 | |

Filming, labeling reps and testing on the phone are manual and don't shrink. If a gate slips by more than two days, cut the corrective routine first (about 3 hours), then the heel-lift metric.

### Working with Claude Code

- One phase per session. A phase is done when its tests pass on fixtures and its gate is met, not when the code compiles.
- Keep secrets in Convex environment variables and .env in .gitignore. Check the diff before every commit, since the repo goes to judges.

## Validation and test protocol

The app ships only if it catches deliberate faults at the right rep on a labeled test set, and its angles agree with hand measurement. Insight judges will ask how accurate it is, and these numbers are the answer.

### Test clips

- Per lift: 3 clean sets of 5 reps that match the mannequin, plus 1 set per fault where you fake that fault from rep 3 on.
- Faults to fake. Squat: stopping high, extra forward lean, hips rising first. Bench: soft lockout, hips off the bench, bar finishing forward. Deadlift: hips shooting up, bar drifting forward, soft lockout.
- Keep fault sets light, at or under about 60% of your e1RM. Never fake spine rounding.
- Vary the conditions: left and right side, two camera distances, two lighting setups, fitted and loose clothes.
- Label every rep in labels.csv: clip, rep number, expected result, fault name.

### Targets

| Check | Target |
|---|---|
| Rep count matches the labels | 100% on clean clips, ≥ 95% overall |
| Deliberate fault flagged within ±1 rep of where it starts | ≥ 90% |
| Clean reps pass | ≥ 90% |
| "Can't assess" on clips with a correct camera setup | ≤ 10% of reps |
| Joint angles vs hand measurement in Kinovea, 10 frames per lift | Mean error ≤ 5° |
| Processing time on iPhone 12, 30 s clip at 15 fps | ≤ 60 s |
| GPU vs CPU landmark difference | Under 1% of frame height, otherwise force CPU |

A metric that misses its target gets labeled experimental and hidden by default. It does not ship as a hard pass/fail.

### Automated tests

Save the landmark output from every test clip as a JSON fixture. Vitest unit tests then run segmentation, metrics and breakdown detection on fixtures with no video involved, in seconds. This is the loop Claude Code works in: change the rules, rerun against labels.csv, compare scores.

### Hevy tests

- With a test account that has logged sets: link a set, load history, create and delete a pinned note, create a routine.
- Let an access token expire (1 hour) and confirm the refresh path works once and saves the new refresh token.
- Send the webhook endpoint a request with a wrong signature and confirm it's rejected.
- Disconnect and confirm every row for that user is gone.

### Judge rehearsal

Have someone who hasn't seen the app open the link, add it to the Home Screen, connect Hevy, run a sample video and explain the result back. Target: under 5 minutes, no help. Fix every place they stall.

## Submission checklist

Submit through the Labs intake form by Jan 15. It needs a live link judges can use, the code repository and three screenshots.

- [ ] OAuth app created in the developer portal with the four scopes and the Convex callback URL as redirect URI
- [ ] Webhook URL added to the OAuth app, if the link prompt ships
- [ ] Live HTTPS link that works in iPhone Safari and after Add to Home Screen
- [ ] Public repo with no client secret, tokens or keys; secrets only in Convex environment variables; .env.example included
- [ ] README covering what it does, architecture, the validation results table and the known limits per lift
- [ ] Judge testing instructions: install, connect Hevy, run a sample video or film a set using the camera guide, link it, try a write-back
- [ ] One sample video per lift with a visible breakdown
- [ ] Three screenshots: result screen on the breakdown rep, trend chart, approval card next to the pinned note as it appears in Hevy
- [ ] Privacy notice page linked from the connect screen
- [ ] App name and logo follow clause 11: independent companion, no Hevy logo, no implied endorsement
- [ ] Best Insight selected on the form
- [ ] Feature freeze on Jan 13; nothing added after submission is judged

Community Choice counts connected Hevy users at 23:59 PST on Jan 19, but the app starts capped at 10 accounts. Ask in the Hevy Labs Discord whether entries get reviewed to go past 10 before then.

## Risks

| Risk | Likelihood | Fallback |
|---|---|---|
| 80 hours total at 20 per week, about 2 hours of slack | High | Cut in this order: keyframe image, webhook prompt, corrective routine, heel-lift metric. Never cut replay, breakdown detection, Hevy linking or the validation table |
| Bench tracking fails targets (lifter lying down, rack and plates in the way) | High | Test bench in week 1. If it misses, ship bench with lockout and hips metrics only, labeled experimental |
| Judges have no lifting video of their own | High | In-app sample videos for each lift |
| Processing too slow or runs out of memory on iPhone 12 | Medium | 15 fps sampling, lite model, frames scaled to 640 px, 60 s clip cap; drop to 10 fps if gate 1 still fails |
| GPU delegate in iOS Safari gives wrong landmarks | Medium | Compare with CPU on fixtures; force CPU when they differ |
| Draft limits don't match the mannequin's style of lift | Medium | Mannequin check in week 2; drift-vs-rep-1 still finds breakdowns without an exact ideal |
| Videos lost because the app wasn't added to the Home Screen | Medium | Block saving until installed; export button |
| Results read as medical or injury advice | Medium | Say "compared with Hevy's demo form", never "injury risk"; list what each view can't see |
| Hevy portal issues: 10-account cap, API changes | Low | Create the OAuth app on day 1; ask in the Labs Discord early |
| A routine or image written to Hevy can't be undone through the API | Low | Approval card says so before writing; pinned notes keep an undo |

## Sources

Hevy Labs and Hevy Labs rules · Hevy authentication and scopes · Hevy API reference · Hevy rate limits · Hevy API developer terms · Apple Developer Program and TestFlight · MediaPipe Pose Landmarker for Web · MediaPipe issue: wrong output with GPU delegate in iOS Safari · web.dev: storage for the web

@AGENTS.md
