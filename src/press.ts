// Press feedback for everything tappable (styles: "Press feedback" in styles.css). Pointer events, because :active
// alone isn't reliable in iOS Safari. The tap's action is never delayed: this only marks the element.
//   finger down          → data-pressed at once (no fade in)
//   quick tap            → stays at least HOLD ms, so it's always seen
//   finger up            → data-released: CSS eases back over 200 ms
//   scroll, swipe, cancel → cleared at once, no ease

export const TAPPABLE = 'a[href], button, summary, label.button, label.setting, .controls label, [data-press]';
const HOLD = 100;
const MOVE = 10; // px: past this a touch is a scroll or a swipe, not a tap

let el: Element | null = null;
let x = 0, y = 0, at = 0;

const disabled = (t: Element) => t.matches(":disabled, [aria-disabled='true']") || !!t.querySelector("input:disabled");

/** Clear the current press. `ease`: a finished tap fades back; a scroll or swipe clears at once. */
function release(ease: boolean) {
  const t = el;
  if (!t) return;
  el = null;
  const off = () => {
    if (el === t) return; // pressed again meanwhile
    t.removeAttribute("data-pressed");
    if (!ease) return;
    t.setAttribute("data-released", "");
    setTimeout(() => t.removeAttribute("data-released"), 250);
  };
  const wait = HOLD - (performance.now() - at);
  if (ease && wait > 0) setTimeout(off, wait);
  else off();
}

export function startPressFeedback() {
  const opts = { capture: true, passive: true };
  addEventListener("pointerdown", (e) => {
    release(false);
    if (e.button !== 0 || !(e.target instanceof Element)) return;
    const t = e.target.closest(TAPPABLE);
    if (!t || disabled(t)) return;
    t.removeAttribute("data-released");
    t.setAttribute("data-pressed", "");
    el = t;
    x = e.clientX;
    y = e.clientY;
    at = performance.now();
  }, opts);
  addEventListener("pointermove", (e) => {
    if (el && Math.hypot(e.clientX - x, e.clientY - y) > MOVE) release(false);
  }, opts);
  addEventListener("pointerup", () => release(true), opts);
  addEventListener("pointercancel", () => release(false), opts); // the browser took the touch to scroll
}
