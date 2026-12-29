# Forma

Forma checks your lifting form from a phone video. It counts your reps, finds the first one where your form breaks down, and gives you one cue to fix it. If you log your training in Hevy, it can link the check to the logged set and pin the cue to that exercise.

It is a free web app made for iPhone. Add it to your Home Screen and it works like an app.

An independent companion for Hevy users. Not made or endorsed by Hevy.

## Who it is for

People who train alone, log their sets in Hevy, and want a second look at a set. It is not a coach, and it gives no medical or injury advice.

## Try it without a clip

Open Forma and tap **Try a sample**. The sample is a 14 second goblet squat performed by a 3D mannequin: two good reps, then three that stop too high. Forma runs its normal check on it, on your device, and should report that you stop short of parallel from rep 3. You don't need a Hevy account, and the result is not saved.

The sample shows how a check works. It says nothing about accuracy on real people.

## Check your own set

1. Open Forma in Safari on your iPhone, then Share, Add to Home Screen.
2. Connect Hevy.
3. Pick an exercise and tap **Check form**.
4. Film one set, 60 seconds or less, from the angle the exercise page shows, with your whole body in frame.
5. Read the result. Link it to your logged set, or pin the cue in Hevy. Nothing is written to Hevy until you approve the exact text.

## How it works

1. MediaPipe Pose Landmarker finds 33 body points in the video, 15 times a second, in the browser.
2. Forma checks the camera setup, counts reps, and measures joint angles and positions for each rep.
3. Each rep is compared with rules for that exercise, and with your own first rep.
4. The first rep that breaks a rule is the breakdown rep. A rep Forma can't see well enough is marked "not checked", never "good".

| Part | Built with |
|---|---|
| App | React, TypeScript, Vite, installable web app |
| Pose tracking | MediaPipe Tasks Vision, on the phone |
| Rules | Plain TypeScript in `src/analysis/` |
| Server | Convex: Hevy sign-in, Hevy requests, saved results |
| Optional AI summaries | Claude, off by default |

## Accuracy: what is and isn't known

**No exercise has been validated on real footage yet.** Every exercise in the app carries a Beta tag for that reason. Treat a result as a prompt to rewatch the rep, not as a verdict.

What has been checked:

- One real clip, a five rep squat. Forma counted all five reps. Its general squat rules flagged depth, which matched the lifter's own judgment. The stricter barbell squat check rejects the same clip, because the feet are out of frame.
- Rendered mannequin videos with known joint positions. These test the rules, not real-world tracking.
- Automated tests on synthetic movement, with faults added at a known rep.

Known problems:

- **Barbell squat, bench press and deadlift are unreliable.** In a side view, the plates can hide the wrists or feet. On Forma's own rendered videos of correct form, none of the three passes cleanly.
- **Four exercises miscount or miss reps:** leg press, single-leg press, suspension bicep curl and scapular pull-up.
- **One camera can't see everything.** From the side, Forma can't see knees caving in, a hip shift or an uneven press. It can't measure spine rounding from any angle.
- **Loose clothing, poor light, other people and a badly placed camera** can all make tracking worse.

Of Hevy's 451 built-in exercises, 342 have Beta rules, 13 need you to record a reference of your own good form, and 96 can't be checked. The app gives the reason for each of those.

On an iPhone 12, a 14.4 second clip took 16.4 seconds to process.

## Privacy

Videos and body points stay on your device. Forma's server stores per-rep results, details of linked sets, and encrypted Hevy tokens. If you turn on Claude summaries, exercise names, per-rep results and linked set details go to Anthropic when you tap a Claude button, never video. Disconnecting in Settings deletes your data. The full notice is in the app under Privacy.

## Run it locally

You need Node.js 22.12 or later.

```sh
npm install
npm run dev
```

Open the address it prints with `/?mock` on the end, for example `http://localhost:5173/?mock`. This runs every screen with made-up data, so you need no Hevy account or server. Pose tracking is real, so you can check a video.

### With Hevy and a server

You need a Convex account and an OAuth app from the Hevy developer portal.

1. Run `npx convex dev`. It creates a development server and writes its addresses to `.env.local`.
2. In the Hevy portal, set the redirect URI to `https://<your-deployment>.convex.site/oauth/callback`, with the scopes `read-workout`, `read-exercise`, `modify-exercise` and `modify-routine`.
3. Set the server's variables with `npx convex env set NAME value`:

| Name | Needed | Value |
|---|---|---|
| `TOKEN_ENCRYPTION_KEY` | Yes | 32 random bytes in base64, for example from `openssl rand -base64 32` |
| `HEVY_CLIENT_ID`, `HEVY_CLIENT_SECRET` | To connect Hevy | From your Hevy OAuth app |
| `APP_URL` | To link back after sign-in | Where the app is hosted |
| `ANTHROPIC_API_KEY` | No | Turns on optional Claude summaries |
| `ADMIN_HEVY_USER_IDS` | No | Hevy user ids allowed to save shared references |

4. Run `npm run dev`.

Never put secrets in `.env.local` or in the code.

### Tests

```sh
npm test               # rules, on saved and synthetic movement
npm run typecheck
npx playwright test    # the upload flow in a real browser
```

## Credits

- Pose tracking: [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker), Apache 2.0.
- Mannequin: base figure from [MPFB / MakeHuman](https://static.makehumancommunity.org/about/license.html), CC0. The movements, equipment and renders are original to Forma.
- Font: Figtree, SIL Open Font License.
- Exercise names and thumbnails come from Hevy's API and belong to Hevy.
