import { NOW } from "./fixtures";
import { openApp, startCannvas } from "./cannvas";
import { expect, flow } from "./flow";

const soon = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

flow("O", "Setting the retic day by day, and watching it run", async ({ page, step }) => {
  const app = await startCannvas(page);
  const { house } = app;
  await openApp(page, "Retic");
  await page.getByRole("button", { name: "Change the schedule" }).click();
  const editor = page.getByRole("dialog", { name: "Change the schedule" });
  await editor.getByRole("radio", { name: "Set days" }).click();
  await step("O-01-week", "The seven days", "Each day says when it waters and for how long, with a switch to turn it on or off.", async () => {
    await expect(editor.locator(".retic-week-day")).toHaveCount(7);
    await expect(editor.getByRole("button", { name: "Change Wednesday: 8:00 pm · 5 parts · 1 h 40 min" })).toBeVisible();
    await expect(editor.getByRole("switch", { name: "Water on Monday" })).toHaveAttribute("aria-checked", "false");
  });

  await editor.getByRole("button", { name: /^Change Wednesday/ }).click();
  const day = page.getByRole("dialog", { name: "Wednesday" });
  await step("O-02-day", "Wednesday", "One day's start time, and how long each part waters.", async () => {
    await expect(day.getByText("Waters for 1 h 40 min, done about 9:40 pm")).toBeVisible();
    await expect(day.getByRole("button", { name: "Friday is the same" })).toBeDisabled();
  });

  await day.getByRole("button", { name: "Earlier" }).click();
  await day.getByRole("button", { name: "More for Front grass" }).click();
  for (let taps = 0; taps < 3; taps += 1) await day.getByRole("button", { name: "Less for Back flower beds" }).click();
  await day.getByRole("button", { name: "Sunday", exact: true }).click();
  await step("O-03-day-changed", "Wednesday changed, and Sunday to match", "Earlier, more for the front grass, no flower beds, then the same on Sunday.", async () => {
    await expect(day.getByLabel("Front grass: 30 minutes")).toBeVisible();
    await expect(day.getByLabel("Back flower beds: 0 minutes")).toHaveText("Off");
    await expect(day.getByText("Waters for 1 h 30 min, done about 9:15 pm")).toBeVisible();
    await expect(day.getByRole("button", { name: "Sunday is the same" })).toBeDisabled();
    await expect(day.getByRole("button", { name: "Friday", exact: true })).toBeEnabled();
  });

  await day.getByRole("button", { name: "Done" }).click();
  await editor.getByRole("switch", { name: "Water on Friday" }).click();
  await step("O-04-week-changed", "The new week", "Wednesday and Sunday match, and Friday is off.", async () => {
    await expect(editor.getByRole("button", { name: "Change Sunday: 7:45 pm · 4 parts · 1 h 30 min" })).toBeVisible();
    await expect(editor.getByRole("button", { name: "Change Friday: No watering" })).toBeVisible();
  });

  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toBeHidden();
  const [sent] = house.sent("/api/retic/schedule") as { mode: string; week: { start: string; on: boolean; zones: { minutes: number }[] }[] }[];
  expect(sent.mode).toBe("days");
  expect(sent.week.map(({ start, on }) => [start, on])).toEqual([["20:00", false], ["20:00", false], ["19:45", true], ["20:00", false], ["20:00", false], ["20:00", false], ["19:45", true]]);
  expect(sent.week[6].zones.map(({ minutes }) => minutes)).toEqual([25, 15, 0, 20, 30]);

  await page.getByRole("button", { name: "How the schedule works" }).click();
  const info = page.getByRole("dialog", { name: "Wednesday and Sunday" });
  await step("O-05-how-it-works", "How the schedule works", "The days that water, and when it skips one for rain.", async () => {
    await expect(info).toContainText("Wednesday, 7:45 pm: back grass right 25 min");
    await expect(info).toContainText("It skips a day when 3 mm or more of rain fell");
  });
  await info.getByRole("button", { name: "Got it" }).click();

  // Wednesday's run, ten minutes into its second part. The first needed two goes.
  const { schedule } = house.retic;
  if (!schedule) throw new Error("The retic fixture needs a schedule");
  const steps = [["back_grass_right", 13], ["back_grass_right", 12], ["back_grass_left", 15], ["front_garden_beds", 10], ["front_garden_beds", 10], ["front_grass", 15], ["front_grass", 15]] as const;
  const at = (index: number) => {
    const entityId = `valve.retic_${steps[index][0]}`;
    house.retic = {
      ...house.retic,
      zones: house.retic.zones?.map((zone) => ({ ...zone, open: zone.entityId === entityId, state: zone.entityId === entityId ? "open" : "closed" })),
      run: { entityId, endsAt: soon(5) },
      schedule: {
        ...schedule,
        running: true,
        progress: { run: "a", index, skipped: index > 2 ? ["valve.retic_back_grass_left"] : [], steps: steps.map(([zone, minutes]) => ({ entityId: `valve.retic_${zone}`, minutes })) },
      },
    };
  };
  at(2);
  const list = page.getByRole("list", { name: "This watering" });
  await step("O-06-running", "While it waters", "What's done, what's on now, and when each part after it starts.", async () => {
    await expect(list.getByRole("listitem")).toHaveCount(4, { timeout: 10_000 });
    await expect(list.getByRole("listitem").nth(0)).toContainText("Done");
    await expect(list.locator("[aria-current=step]")).toContainText("Back grass left");
    await expect(list.getByRole("listitem").nth(3)).toContainText(/About \d/);
    await expect(page.getByRole("button", { name: "Stop watering" })).toHaveCount(1);
  });

  await page.getByRole("button", { name: "Skip this part" }).click();
  await step("O-07-skipping", "Skipping a part", "It says it's moving on, and can't be pressed twice.", async () => {
    await expect(list.locator("[aria-current=step]")).toContainText("Moving on…");
    await expect(page.getByRole("button", { name: "Skip this part" })).toBeDisabled();
    expect(house.sent("/api/retic/skip")).toEqual([{ run: "a", index: 2, entityId: "valve.retic_back_grass_left" }]);
  });

  at(3);
  await step("O-08-next-part", "The next part", "Back grass left is marked skipped, and the front beds are on.", async () => {
    await expect(list.locator("[aria-current=step]")).toContainText("Front garden beds", { timeout: 10_000 });
    await expect(list.getByRole("listitem").nth(1)).toContainText("Skipped");
    await expect(page.getByRole("button", { name: "Skip this part" })).toBeEnabled();
  });

  await page.getByRole("button", { name: "Show the week" }).click();
  await step("O-09-week-chart", "The week's chart while it waters", "The chart is still there when it's wanted.", async () => {
    await expect(page.locator(".retic-chart")).toBeVisible();
  });
  await app.expectNoSurprises();
});
