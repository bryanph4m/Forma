import type { Pt } from "./track";

// Angles on Track points (frame heights, y up, lifter facing +x).

const deg = (r: number) => (r * 180) / Math.PI;

export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Interior angle at b, 0–180°. Elbow angle = angleAt(shoulder, elbow, wrist). */
export function angleAt(a: Pt, b: Pt, c: Pt) {
  const ux = a.x - b.x, uy = a.y - b.y, vx = c.x - b.x, vy = c.y - b.y;
  const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy));
  return deg(Math.acos(Math.min(1, Math.max(-1, cos))));
}

/** Angle of the line a→b above horizontal: +90 straight up, −90 straight down. Depth = elevation(knee, hip) ≤ 0. */
export const elevation = (a: Pt, b: Pt) => deg(Math.atan2(b.y - a.y, Math.abs(b.x - a.x)));

/** Tilt of the line a→b from vertical, positive toward the facing direction. Torso lean = lean(hip, shoulder). */
export const lean = (a: Pt, b: Pt) => deg(Math.atan2(b.x - a.x, b.y - a.y));
