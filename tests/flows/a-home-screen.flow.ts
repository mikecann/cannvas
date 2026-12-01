import { goHome, openApp, startCannvas, touch } from "./cannvas";
import { expect, flow } from "./flow";

flow("A", "The home screen, and where each tile goes", async ({ page, step }) => {
  const app = await startCannvas(page);
  await goHome(page);

  await step("A-01-home-screen", "Home screen in the evening", "7:20 pm on a Tuesday: the clock, today and the week ahead, the living room lights, solar, the car and the forecast.", async () => {
    await expect(page.getByText(/^Tuesday,? 1 December$/)).toBeVisible();
    await expect(page.getByText("19:20", { exact: true })).toBeVisible();
    const calendar = page.getByRole("button", { name: "Open the calendar app" });
    // The widget is one big button, so its parts are found by markup rather than role.
    await expect(calendar.locator("article").first()).toHaveAttribute("aria-label", "School concert, All day");
    await expect(calendar.locator("article").filter({ hasText: "Josh dentist" })).toHaveAttribute("aria-label", /^Josh dentist, 3:30\spm, passed$/);
    await expect(page.getByRole("group", { name: "Living room lights" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open solar details" })).toContainText("20 W");
    await expect(page.getByRole("button", { name: "Car 62%. Open car details" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open detailed Busselton weather" })).toBeVisible();
    await expect(page.getByText("Heatwave warning for the South West this weekend")).toBeVisible();
  });

  await page.getByRole("button", { name: "Car 62%. Open car details" }).click();
  await step("A-02-car-tile", "The car tile opens the car", "Tapping the car's battery goes straight to its page.", async () => {
    await expect(page.getByRole("heading", { name: "Car", exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: "Battery 62%" })).toBeVisible();
  });

  await goHome(page);
  await page.getByRole("button", { name: "Open solar details" }).click();
  await step("A-03-solar-tile", "The solar tile opens Solar", "The power figures open the solar page.", async () => {
    await expect(page.getByRole("heading", { name: "Right now" })).toBeVisible();
  });

  await goHome(page);
  await page.getByRole("button", { name: "Open the calendar app" }).click();
  await step("A-04-calendar-tile", "The calendar tile opens the calendar", "Today and the week ahead open the month.", async () => {
    await expect(page.getByRole("heading", { name: "December 2026" })).toBeVisible();
  });

  // A touch on the clock, away from every tile, goes back to what was open before.
  await goHome(page);
  await touch(page, page.locator(".display-time"));
  await step("A-05-touch-wakes", "A touch goes back to the last app", "Touching the home screen anywhere but a tile goes back to where someone left off: the calendar.", async () => {
    await expect(page.getByRole("heading", { name: "December 2026" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Cannvas apps" })).toBeVisible();
  });

  // Five minutes without a touch, and the wall goes home by itself.
  await openApp(page, "To-do's");
  await expect(page.getByRole("heading", { name: "To-do's" })).toBeVisible();
  await page.clock.fastForward("05:01");
  await step("A-06-idle-home", "Idle for five minutes", "Nobody has touched the wall for five minutes, so it's back on the home screen.", async () => {
    await expect(page.getByRole("navigation", { name: "Cannvas apps" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Open the calendar app" })).toBeVisible();
  });

  await app.expectNoSurprises();
});
