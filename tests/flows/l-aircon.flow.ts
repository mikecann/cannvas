import { openApp, startCannvas } from "./cannvas";
import { expect, flow } from "./flow";

flow("L", "Aircon: turn on, pick a temperature, mode and fan", async ({ page, step }) => {
  const app = await startCannvas(page);
  const { house } = app;
  await openApp(page, "Aircon");
  const power = page.locator(".aircon-power");
  const button = power.getByRole("button");
  const setpoint = page.locator(".aircon-setpoint-row strong");

  await step("L-01-aircon-off", "The aircon page", "The aircon is off. It's 27° inside and 31° outside, and it's set to 22°.", async () => {
    await expect(page.getByRole("heading", { name: "Aircon", exact: true })).toBeVisible();
    await expect(power.getByText("Off", { exact: true })).toBeVisible();
    await expect(power.getByText("27° inside · 31° outside")).toBeVisible();
    await expect(button).toHaveText("Turn on");
    await expect(setpoint).toHaveText("22°");
  });

  await button.click();
  await step("L-02-cooling", "Cooling", "Turn on starts it cooling, since it's warm inside.", async () => {
    await expect(power.getByText("Cooling", { exact: true })).toBeVisible();
    await expect(button).toHaveText("Turn off");
    await expect(page.getByRole("radio", { name: "Cool" })).toHaveAttribute("aria-checked", "true");
    expect(house.sent("/api/aircon")).toEqual([{ mode: "cool" }]);
  });

  // Freeze the clock so the 0.8 s save delay can't run out between taps.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.getByRole("button", { name: "Warmer" }).click();
  await page.getByRole("button", { name: "Warmer" }).click();
  await step("L-03-warmer", "Two degrees warmer", "Two taps show 24° at once, and save as one change after a pause.", async () => {
    await expect(setpoint).toHaveText("24°");
    expect(house.sent("/api/aircon")).toEqual([{ mode: "cool" }]);
  });
  await page.clock.resume();
  await expect.poll(() => house.sent("/api/aircon")).toEqual([{ mode: "cool" }, { setpoint: 24 }]);

  await page.getByRole("radio", { name: "High" }).click();
  await step("L-04-fan-high", "Fan on high", "The fan goes up to high.", async () => {
    await expect(page.getByRole("radio", { name: "High" })).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => house.sent("/api/aircon")).toEqual([{ mode: "cool" }, { setpoint: 24 }, { fan: "high" }]);
  });

  await page.getByRole("radio", { name: "Fan" }).click();
  await step("L-05-fan-only", "Fan only", "Fan only just moves air, so the temperature greys out.", async () => {
    await expect(power.getByText("Fan only", { exact: true })).toBeVisible();
    await expect(page.getByText("Fan only ignores the temperature")).toBeVisible();
  });

  await button.click();
  await step("L-06-off-again", "Off again", "Turn off, and it's back to off.", async () => {
    await expect(power.getByText("Off", { exact: true })).toBeVisible();
    await expect.poll(() => house.sent("/api/aircon").at(-1)).toEqual({ mode: "off" });
  });

  house.homeAssistantDown = true;
  await step("L-07-home-assistant-down", "Home Assistant down", "With Home Assistant down, the page says so after a minute rather than showing old settings.", async () => {
    await page.clock.fastForward("01:05");
    await expect(page.getByText("Home Assistant is unavailable")).toBeVisible();
  });

  await app.expectNoSurprises();
});
