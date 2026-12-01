import { letTimePass, openApp, startCannvas } from "./cannvas";
import { expect, flow } from "./flow";

flow("C", "Christmas lights: power and schedule", async ({ page, step }) => {
  const app = await startCannvas(page);
  const { house } = app;
  await openApp(page, "Lights");
  const power = page.locator(".lights-power");
  const button = power.getByRole("button");
  const goesOff = page.locator(".lights-schedule-row").filter({ hasText: "Goes off" });

  await step("C-01-lights-off", "The lights page", "The outside lights are off. They come on at sunset and go off at 10pm.", async () => {
    await expect(page.getByRole("heading", { name: "Lights", exact: true })).toBeVisible();
    await expect(power.getByText("Off", { exact: true })).toBeVisible();
    await expect(button).toHaveText("Turn on");
    await expect(page.getByRole("radio", { name: "Sunset" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByText(/^Sunset is 7:14\s?pm$/)).toBeVisible();
    await expect(goesOff.getByText("10:00pm")).toBeVisible();
  });

  // Home Assistant takes the request, but the plug never reports back.
  house.lightsPlugStuck = true;
  await button.click();
  await step("C-02-turning-on", "Turning on", "The tap shows at once while the plug switches.", async () => {
    await expect(button).toHaveText("Turning on");
    await expect(button).toBeDisabled();
  });

  // Before #90 this spun forever.
  await letTimePass(page, () => expect(power.getByText("The lights didn't turn on. Try again.")).toBeVisible({ timeout: 100 }));
  await step("C-03-plug-never-answered", "The plug never answered", "Ten seconds on the plug still says off, so the page stops waiting and says so.", async () => {
    await expect(power.getByText("The lights didn't turn on. Try again.")).toBeVisible();
    await expect(button).toHaveText("Turn on");
    await expect(button).toBeEnabled();
  });

  house.lightsPlugStuck = false;
  await button.click();
  await step("C-04-lights-on", "Lights on", "This time the plug comes on, and each light string reports in. String 9 isn't answering.", async () => {
    await expect(power.getByText("On", { exact: true })).toBeVisible();
    await expect(power.getByText("364 W · 4 of 6 strings playing")).toBeVisible();
    await expect(button).toHaveText("Turn off");
    await expect(page.locator(".lights-row").filter({ hasText: "String 9" })).toContainText("Not answering");
  });

  // Freeze the clock so the schedule's 0.8 s save delay can't run out
  // before the next tap: this is someone leaving straight after a change.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await goesOff.getByRole("button", { name: "Goes off: later" }).click();
  await goesOff.getByRole("button", { name: "Goes off: later" }).click();
  await step("C-05-later-off", "Later off", "Two taps move the off time to 10:30pm at once. It saves after a short pause, so the two taps make one save.", async () => {
    await expect(goesOff.getByText("10:30pm")).toBeVisible();
    await expect(page.locator(".lights-schedule").getByText("Saving")).toBeVisible();
    expect(house.sent("/api/lights/schedule")).toEqual([]);
  });

  // Leaving within the pause used to drop the change (#90).
  await openApp(page, "Calendar");
  await page.clock.resume();
  await expect.poll(() => house.sent("/api/lights/schedule")).toEqual([{ offTime: "22:30" }]);
  await openApp(page, "Lights");
  await step("C-06-change-kept", "The change was kept", "Someone left the page straight after the tap. The change still went to Home Assistant, and the page shows it when they come back.", async () => {
    await expect(goesOff.getByText("10:30pm")).toBeVisible();
    await expect(page.locator(".lights-schedule").getByText("Saving")).toBeHidden();
  });

  await app.expectNoSurprises();
});
