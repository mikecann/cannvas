import { openApp, startCannvas } from "./cannvas";
import { AFTERNOON } from "./fixtures";
import { expect, flow } from "./flow";

flow("M", "Aircon power view: spare sun, and what a run would cost", async ({ page, step }) => {
  const app = await startCannvas(page, { time: AFTERNOON });
  await openApp(page, "Aircon");
  const sun = page.locator(".aircon-sun");
  const sheet = page.getByRole("dialog");

  await step("M-01-simple", "Simple, as usual", "The aircon page opens in its simple view: no power numbers.", async () => {
    await expect(page.getByRole("radio", { name: "Simple" })).toHaveAttribute("aria-checked", "true");
    await expect(sun).toBeHidden();
  });

  await page.getByRole("radio", { name: "Power" }).click();
  await step("M-02-power", "The power view", "2pm, the car charging: the spare sun falls through the afternoon, under what cooling needs. Underneath, what the aircon has used today and what the grid part cost.", async () => {
    await expect(sun.locator(".aircon-today")).toHaveText("Used today9.7 kWh · 2.4 from the grid ($0.80)");
    await expect(sun.getByRole("heading", { name: "Spare sun for the rest of the day" })).toBeVisible();
    await expect(sun.getByRole("img")).toBeVisible();
    await expect(sun.getByText("Cooling needs more than the spare sun right now.")).toBeVisible();
    await expect(sun.getByText(/^Fan only \(0\.6 kW\) runs on the sun until about [45]:\d\dpm\.$/)).toBeVisible();
  });

  await page.locator(".aircon-power").getByRole("button", { name: "Turn on" }).click();
  await step("M-03-estimates", "What each run would take", "Each choice says roughly how much power, and how much of it from the grid at 33c a kWh.", async () => {
    await expect(sheet.getByRole("heading", { name: "Cool for how long?" })).toBeVisible();
    await expect(sheet.getByRole("button", { name: /^1 hour About 6\.5 kWh \d\.\d from the grid \(\$\d\.\d\d\)$/ })).toBeVisible();
    await expect(sheet.getByText("Grid power at 33c a kWh.", { exact: false })).toBeVisible();
  });

  await sheet.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("radio", { name: "Fan", exact: true }).click();
  await step("M-04-fan-only", "Fan only fits", "Picking fan only: it runs on the spare sun until about 5pm.", async () => {
    await expect(sun.getByText(/^Fan only runs on the spare sun until about [45]:\d\dpm\.$/)).toBeVisible();
  });

  // It's remembered.
  await page.reload();
  await openApp(page, "Aircon");
  await expect(page.getByRole("radio", { name: "Power" })).toHaveAttribute("aria-checked", "true");

  await app.expectNoSurprises();
});
