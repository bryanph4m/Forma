"""Forma's exercise guides: a grey MPFB mannequin doing one controlled rep, rendered in Blender.

Run:  blender -b --python guides/blender/guides.py -- <slug> [<slug> ...] [--frames 0,40|ends] [--out DIR] [--check] [--preview] [--resume]
      (no slugs: every guide). --check writes only the landmarks, for the form test; --frames renders just those frames.
Out:  public/guides/<slug>.webp (animated, loops forever like a GIF, 720 px, 30 fps) and public/guides/<slug>.jpg
      (first frame); guides/video/<slug>.mp4 (the same frames, for the MediaPipe check); guides/landmarks/<slug>.json
      (the figure's joints as MediaPipe's 33 points on every frame, checked by src/analysis/guides.test.ts).

Everything is original: the figure is MPFB's base human (CC0), the motion is key poses written in moves.py, the
equipment is built from primitives in kit.py. Nothing is traced or copied from Hevy's animations.

How a guide is put together: an exercise = movement (key poses over one rep) + equipment + view (moves.GUIDES). Every
frame is posed by computing joint positions directly (core.Poser) and keying the result, so feet never slide and hands
never leave the bar.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import core  # noqa: E402
import moves  # noqa: E402


def ends(phases):
    """The first frame and the middle of the hold at the turn (or 40% and 78% for a move driven by the loop phase)."""
    hold0, down, hold1, up, hold2 = phases
    n = round(sum(phases) * core.FPS)
    if down >= sum(phases) - 1e-6 or hold1 >= sum(phases) - 1e-6:
        return [round(n * 0.40), round(n * 0.78)] if hold1 == 0 else [0, n // 2]
    return [0, round((hold0 + down + hold1 / 2) * core.FPS)]


def main(argv):
    only, out_dir, check, resume = None, None, "--check" in argv, "--resume" in argv
    if "--preview" in argv:  # quick look: 360 px, fewer samples
        core.SIZE, core.SAMPLES = 360, 16
    argv = [a for a in argv if a not in ("--check", "--preview", "--resume")]
    if "--frames" in argv:
        i = argv.index("--frames")
        only = "ends" if argv[i + 1] == "ends" else [int(x) for x in argv[i + 1].split(",")]
        del argv[i:i + 2]
    if "--out" in argv:
        i = argv.index("--out")
        out_dir = argv[i + 1]
        del argv[i:i + 2]
    for slug in argv or list(moves.GUIDES):
        title, move, phases, kit, cam = moves.GUIDES[slug]
        print(f"GUIDE {slug}", flush=True)
        frames = ends(phases) if only == "ends" else only
        core.render(slug, {"title": title, "kit": kit, "cam": cam}, move, phases, frames, out_dir, check, resume)


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
