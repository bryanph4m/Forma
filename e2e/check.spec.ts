import { expect, test, type Page } from "@playwright/test";

// Check form, start to end, against the dev server's made-up data: choose a video, Forma loads it (or asks for a tap),
// runs pose on every frame and ends on a clear message, never a silent 0%.

async function choose(page: Page, clip: string, exercise = "squat") {
  const errors: string[] = [];
  // MediaPipe prints its own INFO lines through console.error.
  page.on("console", (m) => m.type() === "error" && !m.text().startsWith("INFO:") && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`/?mock#/check/${exercise}`);
  await page.locator('input[type="file"]:not([capture])').setInputFiles(clip);
  const analyze = page.getByRole("button", { name: "Analyze" });
  await expect(analyze.or(page.getByText(/Loading video|Getting ready|Checking the camera|%|can't be opened/)).first()).toBeVisible();
  // Like iOS in Low Power Mode, an engine may want a tap before it plays the video.
  if (await analyze.isVisible().catch(() => false)) await analyze.click();
  return errors;
}

test("pose runs on every frame and ends on the camera message (no one in this clip)", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Playwright's WebKit on Windows decodes no video at all (MP4 and WebM both fail with media error 4).");
  const errors = await choose(page, "e2e/no-person.mp4");
  await expect(page.getByText("Change the camera, then film again")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("Try again")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a clip with a lifter goes from choosing the file to the result screen", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Playwright's WebKit on Windows decodes no video at all.");
  // The dumbbell curl guide's mannequin (guides/blender/guides.py): one rep, side view, good form; the mock's t:curl
  // is Bicep Curl (Dumbbell).
  const errors = await choose(page, "public/guides/bicep-curl-dumbbell.mp4", "t:curl");
  await expect(page).toHaveURL(/#\/result\/new\d+$/, { timeout: 90_000 });
  await expect(page.locator(".headline")).toBeVisible();
  console.log("result headline:", await page.locator(".headline").innerText());
  expect(errors).toEqual([]);
});

test("when play() is refused without a tap (Low Power Mode), Analyze appears and a tap finishes the run", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Playwright's WebKit on Windows decodes no video at all.");
  await page.addInitScript(() => {
    // Refuse play() until a click happens (Playwright's file chooser itself counts as user activation).
    let tapped = false;
    addEventListener("click", () => (tapped = true), true);
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      return tapped ? play.call(this) : Promise.reject(new DOMException("needs a tap", "NotAllowedError"));
    };
  });
  await page.goto("/?mock#/check/squat");
  await page.locator('input[type="file"]:not([capture])').setInputFiles("e2e/no-person.mp4");
  await expect(page.getByText("Your iPhone needs a tap to open this video.")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Analyze" }).click();
  await expect(page.getByText("Change the camera, then film again")).toBeVisible({ timeout: 90_000 });
});

test("a video the browser can't decode gets a sentence and Try again, not a hang", async ({ page, browserName }) => {
  test.skip(browserName !== "webkit", "Only this WebKit build can't decode the clip.");
  const errors = await choose(page, "e2e/no-person.mp4");
  await expect(page.getByText("This video can't be opened on this phone.", { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose a video" })).toBeVisible();
  expect(errors).toEqual([]);
});
