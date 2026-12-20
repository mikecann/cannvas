import { openApp, startCannvas } from "./cannvas";
import { expect, flow } from "./flow";

flow("L", "Aircon: turn on for a while, change the timer, temperature, mode and fan", async ({ page, step }) => {
  const app = await startCannvas(page);
  const { house } = app;
  await openApp(page, "Aircon");
  const power = page.locator(".aircon-power");
  const timer = page.locator(".aircon-timer");
  const sheet = page.getByRole("dialog");
  const setpoint = page.locator(".aircon-setpoint-row strong");

  await step("L-01-aircon-off", "The aircon page", "The aircon is off. It's 27° inside and 31° outside, and it's set to 22°.", async () => {
    await expect(page.getByRole("heading", { name: "Aircon", exact: true })).toBeVisible();
    await expect(power.getByText("Off", { exact: true })).toBeVisible();
    await expect(power.getByText("27° inside · 31° outside")).toBeVisible();
    await expect(power.getByRole("button", { name: "Turn on" })).toBeVisible();
    await expect(setpoint).toHaveText("22°");
    await expect(page.getByRole("radio", { name: "Cool" })).toHaveAttribute("aria-checked", "true");
  });

  await power.getByRole("button", { name: "Turn on" }).click();
  await step("L-02-how-long", "How long?", "Turn on asks how long for. Nothing has been sent yet.", async () => {
    await expect(sheet.getByRole("heading", { name: "Cool for how long?" })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Until I turn it off" })).toBeVisible();
    expect(house.sent("/api/aircon")).toEqual([]);
  });

  await sheet.getByRole("button", { name: "2 hours" }).click();
  await step("L-03-on-for-two-hours", "On for two hours", "It's cooling, and says it turns off at 9:20pm. −1 h, +1 h and Turn off are right there.", async () => {
    await expect(sheet).toBeHidden();
    await expect(power.getByText("Cooling", { exact: true })).toBeVisible();
    await expect(timer.getByText(/^Off at 9:20\s?pm$/)).toBeVisible();
    await expect(timer.getByText("2 h left")).toBeVisible();
    await expect.poll(() => house.sent("/api/aircon")).toEqual([{ mode: "cool", timerMinutes: 120 }]);
  });

  await timer.getByRole("button", { name: "An hour more" }).click();
  await step("L-04-an-hour-more", "An hour more", "+1 h moves it to 10:20pm.", async () => {
    await expect(timer.getByText(/^Off at 10:20\s?pm$/)).toBeVisible();
    await expect.poll(() => house.sent("/api/aircon").at(-1)).toEqual({ timerMinutes: 180 });
  });

  // Freeze the clock so the 0.8 s save delay can't run out between taps.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.getByRole("button", { name: "Warmer" }).click();
  await page.getByRole("button", { name: "Warmer" }).click();
  await step("L-05-warmer", "Two degrees warmer", "Two taps show 24° at once, and save as one change after a pause.", async () => {
    await expect(setpoint).toHaveText("24°");
    expect(house.sent("/api/aircon").at(-1)).toEqual({ timerMinutes: 180 });
  });
  await page.clock.resume();
  await expect.poll(() => house.sent("/api/aircon").at(-1)).toEqual({ setpoint: 24 });

  await page.getByRole("radio", { name: "High" }).click();
  await page.getByRole("radio", { name: "Fan", exact: true }).click();
  await step("L-06-fan-only-high", "Fan only, on high", "The fan goes up to high, and fan only greys out the temperature. The timer stays.", async () => {
    await expect(power.getByText("Fan only", { exact: true })).toBeVisible();
    await expect(page.getByText("Fan only ignores the temperature")).toBeVisible();
    await expect(timer.getByText(/^Off at 10:20\s?pm$/)).toBeVisible();
  });

  await timer.getByRole("button", { name: "Turn off" }).click();
  await step("L-07-off-again", "Off again", "Turn off, and it's off with no timer left behind.", async () => {
    await expect(power.getByText("Off", { exact: true })).toBeVisible();
    await expect.poll(() => house.sent("/api/aircon").at(-1)).toEqual({ mode: "off" });
    await expect(timer).toBeHidden();
  });

  // On with no timer, then add one.
  await power.getByRole("button", { name: "Turn on" }).click();
  await sheet.getByRole("button", { name: "Until I turn it off" }).click();
  await step("L-08-on-no-timer", "On until turned off", "Picked \"Until I turn it off\": it says so, and offers a timer.", async () => {
    await expect(timer.getByText("On until you turn it off")).toBeVisible();
    await expect.poll(() => house.sent("/api/aircon").at(-1)).toEqual({ mode: "fan_only", timerMinutes: 0 });
  });

  await timer.getByRole("button", { name: "Set a timer" }).click();
  await sheet.getByRole("button", { name: "1 hour" }).click();
  await step("L-09-timer-added", "Timer added", "Set a timer, 1 hour: it now turns off at 8:20pm.", async () => {
    await expect(timer.getByText(/^Off at 8:20\s?pm$/)).toBeVisible();
    await expect.poll(() => house.sent("/api/aircon").at(-1)).toEqual({ timerMinutes: 60 });
    await expect(timer.getByRole("button", { name: "An hour less" })).toBeDisabled();
  });

  // Home Assistant's timer ran out.
  house.aircon = { ...house.aircon, mode: "off", offAt: null, timerEndedAt: "2026-12-01T12:20:00.000Z" };
  await step("L-10-timer-ran-out", "The timer turned it off", "When the timer runs out, the page says the timer did it.", async () => {
    await expect(power.getByText(/^The timer turned it off at 8:20\s?pm$/)).toBeVisible();
  });

  house.homeAssistantDown = true;
  await step("L-11-home-assistant-down", "Home Assistant down", "With Home Assistant down, the page says so after a minute rather than showing old settings.", async () => {
    await page.clock.fastForward("01:05");
    await expect(page.getByText("Home Assistant is unavailable")).toBeVisible();
  });

  await app.expectNoSurprises();
});
