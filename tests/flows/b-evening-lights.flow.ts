import { goHome, startCannvas } from "./cannvas";
import { expect, flow } from "./flow";
import { LIVING_ROOM_LIGHTS } from "./fixtures";

flow("B", "Living room lights from the home screen, and Home Assistant going down", async ({ page, step }) => {
  const app = await startCannvas(page);
  const { house } = app;
  await goHome(page);
  const lights = page.getByRole("group", { name: "Living room lights" });
  const on = lights.getByRole("button", { name: "Lights on" });
  const off = lights.getByRole("button", { name: "Lights off" });

  await step("B-01-lights-off", "Evening, lights off", "After sunset the home screen offers the living room lights. They're off.", async () => {
    await expect(off).toHaveAttribute("aria-pressed", "true");
    await expect(on).toHaveAttribute("aria-pressed", "false");
  });

  await on.click();
  await step("B-02-lights-on", "Lights on", "One tap and the living room lights come on.", async () => {
    await expect(on).toHaveAttribute("aria-pressed", "true");
    // The buttons change before the request lands, so wait for it.
    await expect.poll(() => house.sent("/api/home-assistant/action")).toEqual([{ entityId: LIVING_ROOM_LIGHTS, action: "turn_on" }]);
    await expect.poll(() => house.entities.get(LIVING_ROOM_LIGHTS)?.state).toBe("on");
  });

  // Home Assistant goes down. Before #90 the tapped state stuck for good,
  // showing the lights off when they were still on.
  house.homeAssistantDown = true;
  await off.click();
  await expect(on).toHaveAttribute("aria-pressed", "true");
  // The widget checks again 2.5 s after a tap. That fails too.
  await page.clock.fastForward(3_000);
  await step("B-03-home-assistant-down", "Home Assistant down: the tap doesn't stick", "Home Assistant can't be reached, so turning them off fails and the buttons go back to the lights being on, even after the follow-up check also fails.", async () => {
    await expect(on).toHaveAttribute("aria-pressed", "true");
    await expect(off).toHaveAttribute("aria-pressed", "false");
    await expect(off).toBeEnabled();
  });

  await lights.getByRole("button", { name: "Sleep time" }).click();
  const sleep = page.getByRole("alertdialog", { name: "Sleep time?" });
  await sleep.getByRole("button", { name: "Sleep time" }).click();
  await step("B-04-sleep-time-fails", "Sleep time with Home Assistant down", "Sleep time needs Home Assistant too, so the dialog says why it can't go to sleep and stays open to try again.", async () => {
    await expect(sleep.getByText("Home Assistant is unavailable")).toBeVisible();
    await expect(sleep.getByRole("button", { name: "Sleep time" })).toBeEnabled();
  });

  house.homeAssistantDown = false;
  await sleep.getByRole("button", { name: "Sleep time" }).click();
  await step("B-05-going-to-sleep", "Going to sleep", "Home Assistant is back. Sleep time turns the lights off and starts shutting Cannvas down.", async () => {
    await expect(sleep.getByRole("button", { name: "Going to sleep…" })).toBeDisabled();
    await expect(off).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => house.sent("/api/home-assistant/action").at(-1)).toEqual({ entityId: "script.sleep_time", action: "turn_on" });
  });

  await app.expectNoSurprises();
});
