import { openApp, startCannvas, touch } from "./cannvas";
import { expect, flow } from "./flow";

flow("F", "Changing the retic schedule, with stray touches", async ({ page, step }) => {
  const app = await startCannvas(page);
  const { house } = app;
  await openApp(page, "Retic");
  const editor = page.getByRole("dialog", { name: "Change the schedule" });
  const starts = editor.locator(".retic-edit-start").filter({ hasText: "Starts" });
  // The dimmed edge of the screen above the dialog, where a sleeve brushes past.
  const strayTouch = () => touch(page, { x: 540, y: 40 });

  await step("F-01-retic", "Garden watering", "The retic page: what the schedule will do next, the rain, and a button per zone.", async () => {
    await expect(page.getByRole("heading", { name: "Garden watering" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Water Front grass for 10 minutes" })).toBeEnabled();
    await expect(page.getByRole("switch", { name: "Retic master switch" })).toHaveAttribute("aria-checked", "true");
  });

  await page.getByRole("button", { name: "Change the schedule" }).click();
  await step("F-02-editor", "Change the schedule", "Auto at 6:00 am on the Normal level, watering all five zones.", async () => {
    await expect(editor.getByRole("radio", { name: "Auto" })).toHaveAttribute("aria-checked", "true");
    await expect(starts).toContainText("6:00 am");
    await expect(editor.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  await starts.getByRole("button", { name: "Later" }).click();
  await starts.getByRole("button", { name: "Later" }).click();
  await editor.getByRole("radio", { name: "Manual" }).click();
  await editor.getByRole("button", { name: "Start again" }).click();
  await editor.getByRole("button", { name: "Front grass for 10 minutes" }).click();
  await editor.getByRole("button", { name: "Back grass right for 15 minutes" }).click();
  await step("F-03-edited", "A new schedule", "Manual at 6:30 am: the front grass for 10 minutes, then the back grass for 15.", async () => {
    await expect(starts).toContainText("6:30 am");
    await expect(editor.getByText(/^2 zones, 25 min, done about 6:55 am/)).toBeVisible();
    await expect(editor.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  // Before #90 a touch on the dimmed backdrop threw the edits away.
  await strayTouch();
  await step("F-04-stray-touch", "A stray touch keeps the edits", "Someone brushes the screen outside the dialog. The editor stays open with every change.", async () => {
    await expect(editor).toBeVisible();
    await expect(starts).toContainText("6:30 am");
    await expect(editor.getByText(/^2 zones, 25 min/)).toBeVisible();
  });

  const saving = house.hold("/api/retic/schedule");
  await editor.getByRole("button", { name: "Save" }).click();
  await saving.arrived;
  await strayTouch();
  await step("F-05-saving", "Saving, and another stray touch", "While Home Assistant saves, nothing can be changed, and a touch outside doesn't close it mid-save.", async () => {
    await expect(editor.getByRole("button", { name: "Saving…" })).toBeDisabled();
    await expect(editor.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await expect(editor.getByRole("radio", { name: "Auto" })).toBeDisabled();
    await expect(starts.getByRole("button", { name: "Later" })).toBeDisabled();
    await expect(editor.getByRole("button", { name: /^Front grass for 10 minutes/ })).toBeDisabled();
  });

  saving.release();
  await step("F-06-saved", "Saved", "Home Assistant has the new schedule, so the editor closes by itself.", async () => {
    await expect(editor).toBeHidden();
    expect(house.sent("/api/retic/schedule")).toEqual([{
      start: "06:30",
      everyDays: 2,
      mode: "fixed",
      level: "normal",
      zones: [
        { entityId: "valve.retic_front_grass", minutes: 10 },
        { entityId: "valve.retic_back_grass_right", minutes: 15 },
      ],
    }]);
  });

  await page.getByRole("button", { name: "How the schedule works" }).click();
  const info = page.getByRole("dialog", { name: "Every 2 days at 6:30 am" });
  await step("F-07-how-it-works", "How the schedule works", "The schedule's own explanation now reads from the new settings.", async () => {
    await expect(info).toContainText("then back grass right for 15 min");
    await expect(info).toContainText("25 min in all.");
  });

  // Just reading, so a touch outside does close it.
  await strayTouch();
  await step("F-08-info-closed", "A touch outside closes the explanation", "Nothing to lose here, so a touch outside puts it away.", async () => {
    await expect(info).toBeHidden();
  });

  await page.getByRole("button", { name: /^Today · Tue 1 Dec/ }).click();
  const daySheet = page.getByRole("dialog", { name: "Today · Tue 1 Dec" });
  await step("F-09-day-timeline", "Day watering timeline", "Tapping a day bar opens its section-by-section timeline with times, minutes and depth.", async () => {
    await expect(daySheet).toBeVisible();
    await expect(daySheet).toContainText("50 min total · ~6.5 mm");
    await expect(daySheet.locator(".retic-day-track .retic-day-seg")).toHaveCount(5);
    await expect(daySheet.locator(".retic-day-times")).toContainText("40 min scheduled");
    await expect(daySheet.locator(".retic-day-times")).toContainText("6:40 am");
    const rows = daySheet.locator(".retic-day-row");
    await expect(rows).toHaveCount(6);
    await expect(rows.nth(0)).toContainText("Back grass right");
    await expect(rows.nth(0)).toContainText("6:00 am – 6:08 am");
    await expect(rows.nth(0)).toContainText("8 min");
    await expect(rows.nth(0)).toContainText("4.8 mm");
    await expect(rows.nth(2)).toContainText("Back flower beds");
    await expect(rows.nth(2)).toContainText("12 min");
    await expect(rows.nth(2)).toContainText("7.2 mm");
    await expect(rows.nth(5)).toContainText("Front garden beds");
    await expect(rows.nth(5)).toContainText("Manual");
    await expect(rows.nth(5)).toContainText("10 min");
    await expect(rows.nth(5)).toContainText("6.0 mm");
  });

  // Tabbing stays inside the sheet so watering controls behind it cannot be triggered.
  for (let count = 0; count < 5; count += 1) await page.keyboard.press("Tab");
  expect(await daySheet.evaluate((element) => element.contains(document.activeElement))).toBe(true);

  await daySheet.getByRole("button", { name: "Previous day" }).click();
  const prevSheet = page.getByRole("dialog", { name: "Mon 30 Nov" });
  await step("F-10-prev-day", "Stepping to the previous day", "The arrows step between days without leaving the sheet.", async () => {
    await expect(prevSheet).toContainText("32 min total · ~4.5 mm");
    await expect(prevSheet.locator(".retic-day-track .retic-day-seg")).toHaveCount(4);
    const prevRows = prevSheet.locator(".retic-day-row");
    await expect(prevRows).toHaveCount(4);
    await expect(prevRows.nth(3)).toContainText("Front grass");
    await expect(prevRows.nth(3)).toContainText("8 min");
    await expect(prevRows.nth(3)).toContainText("5.6 mm");
  });

  await prevSheet.getByRole("button", { name: "Done" }).click();
  await expect(prevSheet).toBeHidden();

  // The coming mornings: what Auto plans, the weather that explains it, and changing one.
  await page.getByRole("button", { name: /^Tomorrow · Wed 2 Dec/ }).click();
  const plan = page.getByRole("dialog", { name: "Wed 2 Dec · 6 am" });
  await step("F-11-plan", "Tomorrow's plan", "Tapping a planned day shows what Auto will water, why, and each zone's minutes to change.", async () => {
    await expect(plan).toContainText("Planned by Auto · ~54 min");
    await expect(plan).toContainText("33°, no rain due, about 8 mm drying.");
    await expect(plan).toContainText("Front grass is 6 mm dry now (Auto waters at 7 mm).");
    await expect(plan.locator(".retic-plan-zone")).toHaveCount(5);
    await expect(plan.getByRole("button", { name: "More for Back grass right" })).toBeDisabled();
    await expect(plan.getByRole("button", { name: "Skip this day" })).toBeEnabled();
    await expect(plan.getByRole("button", { name: "Done" })).toBeEnabled();
  });

  await plan.getByRole("button", { name: "Less for Front grass" }).click();
  await plan.getByRole("button", { name: "Less for Front grass" }).click();
  await plan.getByRole("button", { name: "More for Front garden beds" }).click();
  await strayTouch();
  await step("F-12-plan-edited", "Changing tomorrow, with a stray touch", "Two minutes off the front grass and one more on the front beds. A touch outside keeps the change.", async () => {
    await expect(plan).toBeVisible();
    await expect(plan).toContainText("Your change · 53 min");
    await expect(plan.getByLabel("Front grass: 10 minutes")).toBeVisible();
    await expect(plan.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  await plan.getByRole("button", { name: "Save" }).click();
  await step("F-13-plan-saved", "Tomorrow changed", "Saved for that one morning. The bar now says changed.", async () => {
    await expect(plan).toBeHidden();
    expect(house.sent("/api/retic/plan")).toEqual([{
      date: "2026-12-02",
      // In the schedule's order (front grass first since F-06), then the zones it leaves out.
      zones: [
        { entityId: "valve.retic_front_grass", minutes: 10 },
        { entityId: "valve.retic_back_grass_right", minutes: 15 },
        { entityId: "valve.retic_back_grass_left", minutes: 9 },
        { entityId: "valve.retic_back_flower_beds", minutes: 10 },
        { entityId: "valve.retic_front_garden_beds", minutes: 9 },
      ],
    }]);
    await expect(page.locator(".retic-chart .plan-tag")).toHaveText("changed");
  });

  await page.getByRole("button", { name: /^Thu 3 Dec/ }).click();
  const empty = page.getByRole("dialog", { name: "Thu 3 Dec · 6 am" });
  await step("F-14-plan-empty", "A morning off", "Thursday has nothing planned and says why, with a way to water anyway.", async () => {
    await expect(empty).toContainText("Nothing planned");
    await expect(empty).toContainText("A morning off after Wednesday's watering");
    await expect(empty.getByRole("button", { name: "Water this morning" })).toBeEnabled();
  });
  await empty.getByRole("button", { name: "Done" }).click();
  await expect(empty).toBeHidden();

  await page.getByRole("button", { name: "Earlier week" }).click();
  await step("F-15-older-week", "The week before", "The arrows (or a swipe) go back a week at a time, as far as the Pi has saved.", async () => {
    await expect(page.locator(".retic-chart-head h3")).toHaveText("Wed 18 – Tue 24 Nov");
    await expect(page.getByRole("button", { name: /^Tue 24 Nov, 46 min watered/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Earlier week" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Back to today" })).toBeVisible();
  });

  await page.getByRole("button", { name: "Back to today" }).click();
  await expect(page.locator(".retic-chart-head h3")).toHaveText("This week");

  await app.expectNoSurprises();
});
