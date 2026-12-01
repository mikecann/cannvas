import { goHome, startCannvas } from "./cannvas";
import { expect, flow } from "./flow";

flow("I", "The calendar's days, with all-day events", async ({ page, step }) => {
  const app = await startCannvas(page);
  await goHome(page);
  const widget = page.getByRole("button", { name: "Open the calendar app" });
  // The widget is one big button, so its parts are found by markup rather than role.
  const today = widget.locator("section").filter({ has: page.locator("h2", { hasText: "Today" }) });
  const upcoming = widget.locator("section").filter({ has: page.locator("h2", { hasText: "Upcoming" }) });

  // The calendar action sends all-day events as Perth midnights (#87, whose
  // server half tests/calendarTimes.test.mjs covers). This checks the wall
  // then puts each one on its own days and no others.
  await step("I-01-home-calendar", "Today and the week on the home screen", "Today's school concert is all day, so it comes first. Yesterday's bin day isn't here, and the camping trip shows on each of its three days.", async () => {
    await expect(today.locator("article")).toHaveText([/^All day\s*School concert$/, /Josh dentist/, /Family dinner/]);
    await expect(today).not.toContainText("Bin day");
    await expect(upcoming.locator("article").filter({ hasText: "Camping at Margaret River" })).toHaveCount(3);
    await expect(upcoming.locator("article").filter({ hasText: "Camping at Margaret River" }).locator(".calendar-home-day")).toHaveText([/^Fri,? 4$/, /^Sat,? 5$/, /^Sun,? 6$/]);
  });

  await widget.click();
  // The grid starts on Monday 30 November, so day N of December is cell N.
  const day = (date: number) => page.locator(".calendar-day").nth(date);
  const agenda = page.locator(".calendar-agenda");
  await step("I-02-month", "December", "The month, with today picked. Bin day is on Monday 30 November only.", async () => {
    await expect(page.getByRole("heading", { name: "December 2026" })).toBeVisible();
    await expect(agenda.getByRole("heading", { level: 2 })).toHaveText(/^Tuesday,? 1 December$/);
    await expect(agenda.getByRole("heading", { level: 3 })).toHaveText(["School concert", "Josh dentist", "Family dinner"]);
    await expect(agenda.locator("article").first()).toContainText("All day");
    await expect(page.locator(".calendar-day").nth(0)).toContainText("Bin day");
    await expect(day(1)).not.toContainText("Bin day");
  });

  await day(4).click();
  await step("I-03-camping-starts", "The camping trip starts", "Friday 4 December: the trip's first day, all day.", async () => {
    await expect(agenda.getByRole("heading", { level: 2 })).toHaveText(/^Friday,? 4 December$/);
    await expect(agenda.getByRole("heading", { level: 3 })).toHaveText(["Camping at Margaret River"]);
    await expect(agenda).toContainText("All day");
  });

  await day(5).click();
  await step("I-04-camping-and-market", "All-day first", "Saturday has the trip and the farmers market. The all-day trip comes first.", async () => {
    await expect(agenda.getByRole("heading", { level: 3 })).toHaveText(["Camping at Margaret River", "Farmers market"]);
  });

  await day(7).click();
  await step("I-05-trip-over", "Home again", "Monday 7 December: the trip ended on Sunday, so the day is clear.", async () => {
    await expect(agenda.getByRole("heading", { level: 2 })).toHaveText(/^Monday,? 7 December$/);
    await expect(agenda.getByText("Nothing planned for this day")).toBeVisible();
    await expect(day(7)).not.toContainText("Camping");
    await expect(day(6)).toContainText("Camping");
  });

  await app.expectNoSurprises();
});
