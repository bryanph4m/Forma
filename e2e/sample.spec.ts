import { expect, test } from "@playwright/test";

// A visitor with no Hevy account and no clip: the first screen, the sample, a result. Nothing is sent to a server.
test("the sample runs without an account and finds the fault from rep 3", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Playwright's WebKit on Windows decodes no video at all.");
  const errors: string[] = [];
  const outside: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => { if (/^https?:/.test(r.url()) && new URL(r.url()).hostname !== "localhost") outside.push(r.url()); });
  await page.goto("/?mock=signed-out");
  await page.getByRole("link", { name: "Try a sample" }).click();
  await expect(page.locator(".headline")).toHaveText("Your first 2 reps look good. From rep 3, you stop short of parallel.", { timeout: 90_000 });
  await expect(page.getByText("The result isn't saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add cue to Hevy" })).toHaveCount(0);
  await page.getByRole("link", { name: "Connect Hevy to check your own set" }).click();
  await expect(page.getByRole("button", { name: "Connect Hevy" })).toBeVisible();
  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});
