// Ideal positions measured from Hevy's exercise animations. Screenshots stay private:
// never in the repo or the app, since the animations are Hevy's.

export const IDEAL = {
  squat: {
    /**
     * Torso lean from vertical at the bottom, degrees.
     * Frame: Hevy "Squat (Barbell)" animation (Barbell Full Squat), bottom position at ~3.6 s.
     * Not a true side view: the mannequin is turned ~30–45° toward the camera, which shrinks
     * forward lean on screen. Apparent ~40°, corrected by 1/cos(view angle) to 44–49°.
     * Estimated by eye (Claude, Dec 19); MediaPipe couldn't track the rendered figure.
     * TODO(Bryan): verify against the animation in Hevy.
     */
    torsoLeanBottom: 45,
    // Thigh at the bottom looks about parallel (0–5°). Depth uses the plan's absolute ≤ 0° limit instead.
  },
} as const;
