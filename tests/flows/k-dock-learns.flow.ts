import { dock, goHome, openApp, startCannvas, touch } from "./cannvas";
import { expect, flow } from "./flow";

const dockLabels = (page: Parameters<typeof dock>[0]) =>
  dock(page).locator(".dock-item > span:last-child").allInnerTexts();

flow("K", "The dock learns the apps the family uses most", async ({ page, step }) => {
  await startCannvas(page);

  await step("K-01-new-dock", "A new screen's dock", "Whiteboard and Joshua's chores are always there. The other four start as the old dock until the wall learns what gets used.", async () => {
    expect(await dockLabels(page)).toEqual(["Whiteboard", "Joshua's chores", "To-do's", "Calendar", "Weather", "Home controls", "More", "Home"]);
  });

  // A quick peek at Car is a mis-tap, so it doesn't count.
  await openApp(page, "Car");
  await page.clock.fastForward(1_000);
  // The family uses Retic and Car a lot this week.
  for (let i = 0; i < 3; i++) {
    await openApp(page, "Retic");
    await page.clock.fastForward(4_000);
    await openApp(page, "Car");
    await page.clock.fastForward(4_000);
    await openApp(page, "Whiteboard");
  }

  await step("K-02-stays-put-while-used", "Nothing moves while someone's using it", "Retic and Car are now the most used, but the dock only changes once the wall goes back to Home.", async () => {
    expect(await dockLabels(page)).toEqual(["Whiteboard", "Joshua's chores", "To-do's", "Calendar", "Weather", "Home controls", "More", "Home"]);
  });

  await goHome(page);
  await touch(page, page.locator(".display-time"));
  await step("K-03-learned", "Retic and Car join the dock", "Back from Home, Retic and Car have taken the two least-used slots, keeping the dock's usual order.", async () => {
    expect(await dockLabels(page)).toEqual(["Whiteboard", "Joshua's chores", "To-do's", "Calendar", "Retic", "Car", "More", "Home"]);
  });

  await dock(page).getByRole("button", { name: "More", exact: true }).click();
  await step("K-04-more", "Everything else is in More", "Weather and Home controls move into More, which is now two columns.", async () => {
    const more = page.getByRole("dialog", { name: "More apps" });
    await expect(more.getByText("Weather", { exact: true })).toBeVisible();
    await expect(more.getByText("Home controls", { exact: true })).toBeVisible();
    await expect(more.getByText("Retic", { exact: true })).toHaveCount(0);
  });
});
