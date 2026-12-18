import { dock, goHome, openApp, startCannvas, touch } from "./cannvas";
import { expect, flow } from "./flow";

const dockLabels = (page: Parameters<typeof dock>[0]) =>
  dock(page).locator(".dock-item > span:last-child").allInnerTexts();
const NEW_DOCK = ["Whiteboard", "Joshua's chores", "To-do's", "Calendar", "Weather", "Home controls", "More", "Home"];
const LEARNED_DOCK = ["Whiteboard", "Joshua's chores", "To-do's", "Calendar", "Retic", "Car", "More", "Home"];

flow("K", "The dock learns the apps the family uses most", async ({ page, step }) => {
  const app = await startCannvas(page);
  const wakeFromHome = async () => {
    await goHome(page);
    await touch(page, page.locator(".display-time"));
    await expect(dock(page)).toBeVisible();
  };

  await step("K-01-new-dock", "A new screen's dock", "Whiteboard and Joshua's chores are always there. The other four start as the old dock until the wall learns what gets used.", async () => {
    expect(await dockLabels(page)).toEqual(NEW_DOCK);
  });

  // Three quick peeks at Solar are mis-taps, so they mustn't count.
  for (let i = 0; i < 3; i++) {
    await openApp(page, "Solar");
    await page.clock.fastForward(1_000);
    await openApp(page, "Whiteboard");
  }
  // The family uses Retic and Car a lot this week.
  for (let i = 0; i < 3; i++) {
    await openApp(page, "Retic");
    await page.clock.fastForward(4_000);
    await openApp(page, "Car");
    await page.clock.fastForward(4_000);
    await openApp(page, "Whiteboard");
  }

  await step("K-02-stays-put-while-used", "Nothing moves while someone's using it", "Retic and Car are now the most used, but the dock only changes once the wall goes back to Home.", async () => {
    expect(await dockLabels(page)).toEqual(NEW_DOCK);
  });

  await wakeFromHome();
  await step("K-03-learned", "Retic and Car join the dock", "Back from Home, Retic and Car have taken the two least-used slots, keeping the dock's usual order. The Solar peeks didn't count.", async () => {
    expect(await dockLabels(page)).toEqual(LEARNED_DOCK);
  });

  // Someone opens Lights once and walks away. Each touch on Home brings Lights
  // back, but nobody chose it, so those mustn't count either.
  await openApp(page, "Lights");
  await page.clock.fastForward(4_000);
  for (let i = 0; i < 3; i++) {
    await wakeFromHome();
    await page.clock.fastForward(4_000);
  }
  await wakeFromHome();
  await step("K-04-wake-ups-dont-count", "Waking the wall doesn't count", "Lights came back on each wake-up, but only the first, chosen open counts, so the dock is unchanged.", async () => {
    expect(await dockLabels(page)).toEqual(LEARNED_DOCK);
  });

  await dock(page).getByRole("button", { name: "More", exact: true }).click();
  await step("K-05-more", "Everything else is in More", "Weather and Home controls move into More, which is now two columns.", async () => {
    const more = page.getByRole("dialog", { name: "More apps" });
    await expect(more.getByText("Weather", { exact: true })).toBeVisible();
    await expect(more.getByText("Home controls", { exact: true })).toBeVisible();
    await expect(more.getByText("Retic", { exact: true })).toHaveCount(0);
    // Two columns on the wall: Weather and Home controls share the first row.
    const [weather, home] = await Promise.all(["Weather", "Home controls"].map((label) =>
      more.getByRole("button").filter({ has: page.getByText(label, { exact: true }) }).boundingBox()));
    expect(weather && home && Math.abs(weather.y - home.y) < 2 && home.x > weather.x).toBe(true);
  });

  // Lights gets busy while the wall restarts. The dock must still come back
  // as it was, and only change once it's next idle on Home.
  await page.evaluate(() => {
    const usage = JSON.parse(localStorage.getItem("cannvas-app-usage-v1") ?? "[]") as unknown[];
    for (let i = 0; i < 5; i++) usage.push({ app: "lights", at: Date.now() });
    localStorage.setItem("cannvas-app-usage-v1", JSON.stringify(usage));
  });
  await page.reload();
  await step("K-06-reload", "A reload keeps the dock", "After a restart the dock comes back exactly as it was, even though Lights is now used more.", async () => {
    await expect(dock(page)).toBeVisible();
    expect(await dockLabels(page)).toEqual(LEARNED_DOCK);
  });

  // A visit still on screen when the wall restarts counts too.
  const solarOpens = () => page.evaluate(() =>
    (JSON.parse(localStorage.getItem("cannvas-app-usage-v1") ?? "[]") as Array<{ app: string }>).filter(({ app }) => app === "solar").length);
  await openApp(page, "Solar");
  await page.clock.fastForward(10_000);
  await page.reload();
  await step("K-07-restart-counts", "A restart still counts the open app", "Solar was on screen for ten seconds when the wall restarted, so that visit counts.", async () => {
    await expect(dock(page)).toBeVisible();
    expect(await solarOpens()).toBe(1);
  });

  // A small, short screen: More scrolls, so every app in it can still be reached.
  await page.setViewportSize({ width: 390, height: 640 });
  await dock(page).getByRole("button", { name: "More", exact: true }).click();
  const weather = page.getByRole("dialog", { name: "More apps" }).getByRole("button").filter({ has: page.getByText("Weather", { exact: true }) });
  await weather.scrollIntoViewIfNeeded();
  await step("K-08-short-screen", "More scrolls on a short screen", "On a small screen More is taller than the screen, so it scrolls and Weather can still be reached.", async () => {
    await expect(weather).toBeInViewport({ ratio: 1 });
  });
  await weather.click();
  await expect(page.locator(".app-weather")).toBeVisible();

  await app.expectNoSurprises();
});
