import { letTimePass, openApp, startCannvas } from "./cannvas";
import { expect, flow } from "./flow";

flow("D", "Home controls with a switch that fails", async ({ page, step }) => {
  const app = await startCannvas(page);
  const { house } = app;
  await openApp(page, "Home controls");
  const card = (name: string) => page.locator(".home-device-card").filter({ has: page.locator("strong", { hasText: new RegExp(`^${name}$`) }) });
  const coffee = card("Coffee machine");
  const lamp = card("TV Lamp");
  const alert = page.getByRole("alert").filter({ hasText: "Home Assistant needs attention" });

  await step("D-01-home-controls", "Home controls", "Who's home, where everyone is, the filming lights, the network and every device to switch.", async () => {
    await expect(page.getByRole("heading", { name: "Home controls" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Our family" })).toBeVisible();
    await expect(page.getByText("1 tracked person home")).toBeVisible();
    await expect(coffee).toHaveAttribute("aria-pressed", "false");
    await expect(card("Tree Light")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("heading", { name: "Filming lights" })).toBeVisible();
  });

  // Home Assistant answers, but the coffee machine's plug refuses.
  house.failNext("action:switch.coffee_machine", 500, "Home Assistant request failed");
  await coffee.click();
  await step("D-02-switch-failed", "The coffee machine didn't switch", "The tap failed, so the card goes back to off and the page says why.", async () => {
    await expect(alert).toContainText("Home Assistant request failed");
    await expect(coffee).toHaveAttribute("aria-pressed", "false");
    await expect(coffee).toBeEnabled();
  });

  // The page checks Home Assistant straight after a failure, and that check
  // works. Before #90 it wiped the message within a second.
  await page.clock.fastForward(2_000);
  await step("D-03-error-stays", "The message stays long enough to read", "A couple of seconds later the page has checked Home Assistant again, and the message is still there.", async () => {
    await expect(alert).toContainText("Home Assistant request failed");
    await expect(coffee).toHaveAttribute("aria-pressed", "false");
  });

  await letTimePass(page, () => expect(alert).toBeHidden({ timeout: 100 }));
  await step("D-04-error-gone", "Then it goes", "Ten seconds on, the message has gone. The card already shows the truth.", async () => {
    await expect(alert).toBeHidden();
    await expect(coffee).toHaveAttribute("aria-pressed", "false");
  });

  // Before #90 the card kept showing the tap as done while Home Assistant was down.
  house.homeAssistantDown = true;
  await lamp.click();
  await step("D-05-home-assistant-down", "Home Assistant down", "Home Assistant can't be reached. The TV Lamp goes back to off, and the page says Home Assistant is unavailable.", async () => {
    await expect(alert).toContainText("Home Assistant is unavailable");
    await expect(lamp).toHaveAttribute("aria-pressed", "false");
  });

  house.homeAssistantDown = false;
  await page.clock.fastForward(15_000);
  await expect(alert).toBeHidden();
  await lamp.click();
  await step("D-06-lamp-on", "Back up, and the lamp comes on", "Home Assistant is back. The TV Lamp switches on.", async () => {
    await expect(lamp).toHaveAttribute("aria-pressed", "true");
    await expect(lamp).toContainText("On");
    await expect.poll(() => house.entities.get("light.tv_lamp")?.state).toBe("on");
  });

  await app.expectNoSurprises();
});
