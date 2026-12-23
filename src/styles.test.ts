import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// The dark tokens appear twice: for the phone's dark setting, and for the dev override (?theme=dark).
test("the dark theme's two token blocks are identical", () => {
  const css = readFileSync("src/styles.css", "utf8");
  const block = (after: string) => css.slice(css.indexOf("{", css.indexOf(after)) + 1, css.indexOf("}", css.indexOf(after))).replace(/\s+/g, " ").trim();
  const media = block(':root:not([data-theme="light"])'), override = block(':root[data-theme="dark"] {');
  expect(media).toContain("--bg: #000000");
  expect(override).toBe(media);
});
