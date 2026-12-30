import { openApp, startCannvas } from "./cannvas";
import { expect, flow } from "./flow";

const atEight = (date: string) => `${date}T20:00:00+08:00`;

flow("N", "The retic watering in the evening", async ({ page, step }) => {
  const app = await startCannvas(page);
  const { house } = app;
  const { schedule, plan = [] } = house.retic;
  if (!schedule) throw new Error("The retic fixture needs a schedule");
  house.retic = {
    ...house.retic,
    schedule: { ...schedule, start: "20:00", nextRun: atEight("2026-12-02") },
    plan: plan.map((day) => ({ ...day, at: atEight(day.date) })),
  };
  await openApp(page, "Retic");

  await page.getByRole("button", { name: /^Thu 3 Dec/ }).click();
  const empty = page.getByRole("dialog", { name: "Thu 3 Dec · 8 pm" });
  await step("N-01-evening-off", "An evening off", "With an 8 pm start, a day with nothing planned offers to water this evening.", async () => {
    await expect(empty.getByRole("button", { name: "Water this evening" })).toBeEnabled();
    await expect(empty).not.toContainText("morning");
  });

  await empty.getByRole("button", { name: "Water this evening" }).click();
  await step("N-02-evening-minutes", "Watering an evening anyway", "Each zone's minutes, for this evening only.", async () => {
    await expect(empty).toContainText("Auto: not this evening");
    await expect(empty).toContainText("Changes count for this evening only.");
    await expect(empty).not.toContainText("morning");
  });
  await empty.getByRole("button", { name: "Cancel" }).click();
  await expect(empty).toBeHidden();

  await page.getByRole("button", { name: "How the schedule works" }).click();
  const info = page.getByRole("dialog", { name: "When needed, at 8:00 pm" });
  await step("N-03-how-it-works", "How the schedule works", "The explanation says evenings too.", async () => {
    await expect(info).toContainText("on Sunday, Wednesday and Friday evenings");
  });
  await info.getByRole("button", { name: "Change schedule" }).click();

  // The start time used to stop at 8 am, so nothing could be saved with an evening start.
  const editor = page.getByRole("dialog", { name: "Change the schedule" });
  const starts = editor.locator(".retic-edit-start").filter({ hasText: "Starts" });
  await starts.getByRole("button", { name: "Later" }).click();
  await editor.getByRole("radio", { name: "Greener" }).click();
  await step("N-04-evening-start", "A later evening start", "The start steps on from 8:00 to 8:15 pm, and can be saved.", async () => {
    await expect(starts).toContainText("8:15 pm");
    await expect(editor.getByRole("button", { name: "Save" })).toBeEnabled();
  });
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor.getByRole("button", { name: "Save" })).toBeHidden();
  expect(house.sent("/api/retic/schedule")).toMatchObject([{ start: "20:15", level: "greener", mode: "smart" }]);

  await app.expectNoSurprises();
});
