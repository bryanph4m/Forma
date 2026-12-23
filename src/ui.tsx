import { useEffect, useRef, useState, type PointerEvent as Press, type ReactNode } from "react";
import { removedText, undo, useRemovals } from "./remove";
import { go } from "./session";
import type { View } from "./analysis/track";
import type { State } from "./analysis/state";

// Forma's shared pieces: header bar, tab bar, list rows, thumbnails, icons (Forma's own line icons,
// never Hevy's), the camera diagram and the film / choose-a-video buttons.

const svg = (d: ReactNode, label?: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden={!label} aria-label={label} role={label ? "img" : undefined}>{d}</svg>
);
export const Icon = {
  back: () => svg(<path d="M19 12H5M11 6l-6 6 6 6" />),
  chevron: () => svg(<path d="M9 6l6 6-6 6" />),
  plus: () => svg(<path d="M12 5v14M5 12h14" />),
  search: () => svg(<><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>),
  dumbbell: () => svg(<path d="M6.5 7v10M3.5 9.5v5M17.5 7v10M20.5 9.5v5M6.5 12h11" />),
  camera: () => svg(<><rect x="2.5" y="6.5" width="13" height="11" rx="2.5" /><path d="M15.5 10.5l6-3v9l-6-3" /></>),
  sliders: () => svg(<path d="M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4M4 12h14M20 12h0" />),
};

/** Back goes back in the app's history (like the iPhone gesture), or to `fallback` when opened directly. */
export function Header({ title, back, start, end }: { title: ReactNode; back?: string; start?: ReactNode; end?: ReactNode }) {
  return (
    <header className="bar">
      <div className="bar-inner">
        <div className="bar-side">
          {back !== undefined
            ? <button className="icon-btn" aria-label="Back" onClick={() => (history.length > 1 ? history.back() : go(back))}><Icon.back /></button>
            : start}
        </div>
        <h1 className="bar-title">{title}</h1>
        <div className="bar-side end">{end}</div>
      </div>
    </header>
  );
}

export type TabId = "exercises" | "check" | "settings";
const TABS: [TabId, string, string, () => ReactNode][] = [
  ["exercises", "Exercises", "#/", Icon.dumbbell],
  ["check", "Check", "#/check", Icon.camera],
  ["settings", "Settings", "#/settings", Icon.sliders],
];

export function TabBar({ active }: { active: TabId }) {
  return (
    <nav className="tabbar" aria-label="Main">
      <div className="tabbar-inner">
        {TABS.map(([id, label, href, icon]) => (
          <a key={id} href={href} aria-current={id === active ? "page" : undefined}>{icon()}{label}</a>
        ))}
      </div>
    </nav>
  );
}

/** Round exercise picture from Hevy's API, or the first letter of the name. */
export function Thumb({ url, title, large }: { url: string | null | undefined; title: string; large?: boolean }) {
  const cls = `thumb${large ? " lg" : ""}`;
  return url ? <img className={cls} src={url} alt="" /> : <span className={cls} aria-hidden>{title.charAt(0)}</span>;
}

/** A full-width list row: picture, title, one grey line, an optional pill, chevron. Without href or onClick it's a plain row. */
export function Item({ href, onClick, thumb, title, sub, wrap, badge }: { href?: string; onClick?: () => void; thumb?: ReactNode; title: ReactNode; sub?: ReactNode; wrap?: boolean; badge?: ReactNode }) {
  const body = (
    <>
      {thumb}
      <span className="item-main">
        <span className="item-title">{title}</span>
        {sub && <span className={`item-sub${wrap ? " wrap" : ""}`}>{sub}</span>}
      </span>
      {badge}
      {(href || onClick) && <span className="chev"><Icon.chevron /></span>}
    </>
  );
  return href ? <a className="item" href={href}>{body}</a> : onClick ? <button className="item" onClick={onClick}>{body}</button> : <div className="item">{body}</div>;
}

const ACTION = 88; // width of the Delete button, px
const EDGE = 24; // px from the left edge: iOS's swipe-back gesture, never a row swipe
let closeOpenRow: (() => void) | null = null; // one row open at a time

/** A list row that slides left to reveal Delete. The swipe only reveals it; tapping Delete removes. Vertical
 * scrolling stays native (touch-action: pan-y); the direction is decided from the first few pixels. */
export function SwipeRow({ children, label, onDelete }: { children: ReactNode; label: string; onDelete: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0); // ≤ 0; -ACTION is open
  const [dragging, setDragging] = useState(false);
  const g = useRef<{ x0: number; y0: number; base: number; dir?: "h" | "v"; t: number; wasOpen: boolean } | null>(null);
  const swallowClick = useRef(false);

  // While open: a tap elsewhere or a scroll closes it.
  useEffect(() => {
    if (x >= 0 || dragging) return;
    const close = () => setX(0);
    closeOpenRow = close;
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) close(); };
    addEventListener("pointerdown", down, true);
    addEventListener("scroll", close, { capture: true, passive: true });
    return () => {
      if (closeOpenRow === close) closeOpenRow = null;
      removeEventListener("pointerdown", down, true);
      removeEventListener("scroll", close, true);
    };
  }, [x, dragging]);

  const onPointerDown = (e: Press) => {
    swallowClick.current = false;
    if (!e.isPrimary || e.button !== 0 || e.clientX < EDGE || (e.target as Element).closest(".swipe-delete")) return;
    g.current = { x0: e.clientX, y0: e.clientY, base: x, t: e.timeStamp, wasOpen: x < 0 };
  };
  const onPointerMove = (e: Press) => {
    const s = g.current;
    if (!s) return;
    const dx = e.clientX - s.x0, dy = e.clientY - s.y0;
    if (!s.dir) {
      if (Math.hypot(dx, dy) < 8) return;
      s.dir = Math.abs(dx) > Math.abs(dy) && (dx < 0 || s.base < 0) ? "h" : "v";
      if (s.dir === "v") return void (g.current = null);
      if (closeOpenRow && !s.wasOpen) closeOpenRow();
      try { box.current?.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      setDragging(true);
    }
    const to = s.base + dx;
    setX(to > 0 ? 0 : to < -ACTION ? -ACTION + (to + ACTION) / 3 : to); // resists past the button
  };
  const onPointerUp = (e: Press) => {
    const s = g.current;
    g.current = null;
    if (!s) return;
    if (s.dir === "h") {
      const fast = (e.clientX - s.x0) / Math.max(1, e.timeStamp - s.t); // px/ms, negative = leftward
      setX(x < -ACTION / 2 || fast < -0.5 ? -ACTION : 0);
      setDragging(false);
      swallowClick.current = true; // letting go after a swipe never opens the exercise
    } else if (s.wasOpen) {
      setX(0); // a tap on an open row closes it
      swallowClick.current = true;
    }
  };
  const onPointerCancel = () => {
    if (g.current?.dir === "h") setX(g.current.base);
    g.current = null;
    setDragging(false);
  };
  const remove = () => {
    const el = box.current;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!el || still) return onDelete();
    el.animate([{ height: `${el.offsetHeight}px` }, { height: "0px" }], { duration: 220, easing: "ease-in", fill: "forwards" }).finished.then(onDelete);
  };

  return (
    <div className="swipe" ref={box} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
      onClickCapture={(e) => {
        if (!swallowClick.current || (e.target as Element).closest(".swipe-delete")) return;
        swallowClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}>
      <button className="swipe-delete" aria-label={`Delete ${label}`} style={{ width: Math.max(ACTION, -x), visibility: x < 0 ? "visible" : "hidden" }} onClick={remove}>Delete</button>
      <div className="swipe-content" style={{ transform: x ? `translateX(${x}px)` : undefined, transition: dragging ? "none" : undefined }}>{children}</div>
    </div>
  );
}

/** "Bicep Curl removed" with Undo, above the tab bar, while a removal can still be undone. */
export function RemovalToasts() {
  const { undoable } = useRemovals();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {undoable.map((r) => (
        <div className="toast" key={r.key}><span>{removedText(r)}</span><button onClick={() => undo(r.key)}>Undo</button></div>
      ))}
    </div>
  );
}

/** Ready and Beta as a pill; the other two states are said in words (see stateLine). */
export function StateBadge({ state }: { state: State }) {
  return state.kind === "beta" ? <span className="pill">Beta</span> : state.kind === "ready" ? <span className="pill ready">Ready</span> : null;
}
export const stateLine = (state: State) =>
  state.kind === "cant" ? `Can't be checked: ${state.reason}` : state.kind === "record" ? "Record a reference to start" : null;

/** Film a set with the camera, or choose one from Photos: the same picker either way, one with capture. */
export function VideoPick({ onPick, disabled }: { onPick: (f: File) => void; disabled?: boolean }) {
  const input = (capture: boolean) => (
    <input className="hidden" type="file" accept="video/*" disabled={disabled} {...(capture && { capture: "environment" })}
      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f); }} />
  );
  return (
    <div className="actions">
      <label className={`button${disabled ? " secondary" : ""}`}>{input(true)}Film a set</label>
      <label className="button secondary">{input(false)}Choose a video</label>
    </div>
  );
}

/** What the phone should see: you, whole body in frame, from the side (in profile) or the front, camera at hip height. */
export function CameraDiagram({ view }: { view: View }) {
  const side = view === "side";
  const line = { fill: "none", stroke: "currentColor", strokeWidth: 4, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg className="diagram" viewBox="0 0 300 170" role="img"
      aria-label={side ? "Your phone sees you from the side, whole body in frame, held at hip height." : "Your phone sees you from the front, whole body in frame, held at hip height."}>
      <rect className="cam" x="105" y="4" width="90" height="162" rx="16" fill="none" stroke="currentColor" strokeWidth="3" />
      <g className="body">
        <circle cx="150" cy="36" r="10" fill="currentColor" />
        {side ? (
          <>
            <path d="M159 36 l5 3 -5 2" {...line} strokeWidth={3} />
            <path {...line} d="M150 48 L147 96 M150 58 L158 80 L170 74 M147 96 L156 126 L148 152 L163 152" />
          </>
        ) : (
          <path {...line} d="M150 48 L150 96 M150 58 L132 84 M150 58 L168 84 M150 96 L139 152 M150 96 L161 152" />
        )}
      </g>
      <path d="M40 96 H100 M200 96 H232" stroke="currentColor" strokeDasharray="4 5" />
      <text x="40" y="88" fontSize="13" fill="currentColor">hip height</text>
      <text x="236" y="40" fontSize="13" fill="currentColor">{side ? "side" : "front"}</text>
      <text x="236" y="56" fontSize="13" fill="currentColor">view</text>
    </svg>
  );
}

/** A thin progress bar with "42% · about 12 s left". */
export function Progress({ done, total, started }: { done: number; total: number; started: number }) {
  const share = total ? done / total : 0;
  const left = done > 0 ? ((performance.now() - started) / done) * (total - done) / 1000 : null;
  return (
    <div className="progress" role="progressbar" aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className="progress-track"><div className="progress-fill" style={{ width: `${share * 100}%` }} /></div>
      <span className="muted small">{Math.round(share * 100)}%{left !== null ? ` · about ${Math.max(1, Math.ceil(left))} s left` : ""}</span>
    </div>
  );
}

/** One short line, the rest behind a tap. */
export function More({ label = "More", children }: { label?: string; children: ReactNode }) {
  return (
    <details>
      <summary>{label}</summary>
      <div className="more-text">{children}</div>
    </details>
  );
}

export const INDEPENDENT = "An independent companion for Hevy users. Not made or endorsed by Hevy.";
