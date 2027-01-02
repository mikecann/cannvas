import { goHome, startCannvas, touch } from "./cannvas";
import { expect, flow } from "./flow";

flow("J", "Asking Cannvas something, and putting the reply away", async ({ page, step }) => {
  const app = await startCannvas(page);
  const { house, voice } = app;
  await goHome(page);
  const card = page.locator(".voice-overlay");
  const homeScreen = page.getByRole("button", { name: "Open the calendar app" });

  await voice.state("listening");
  await step("J-01-listening", "Listening", "Someone says \"Hey Canvas\" from across the room. The card says it's listening.", async () => {
    await expect(card).toContainText("Listening…");
    await expect(card).toContainText("Go ahead, I'm listening");
    await expect(homeScreen).toBeVisible();
  });

  await voice.state("thinking", "will it rain tomorrow");
  await step("J-02-thinking", "Thinking", "It heard the question and is working out the answer.", async () => {
    await expect(card).toContainText("Thinking…");
    await expect(card).toContainText("“will it rain tomorrow”");
  });

  await voice.state("speaking", "will it rain tomorrow", "No rain tomorrow. Sunny, with a top of 31.");
  await step("J-03-speaking", "The answer", "Cannvas says the answer out loud and shows it.", async () => {
    await expect(card).toContainText("No rain tomorrow. Sunny, with a top of 31.");
  });

  await voice.state("idle", "will it rain tomorrow", "No rain tomorrow. Sunny, with a top of 31.");
  await step("J-04-reply-stays", "The reply stays a moment", "Done speaking. The answer stays up to read, with a button to ask something else.", async () => {
    await expect(card).toContainText("No rain tomorrow. Sunny, with a top of 31.");
    await expect(card.getByRole("button", { name: "Say something else" })).toBeVisible();
  });

  // The card sits over the forecast. Before #90 this touch also left the home
  // screen for the last app, and the card used to vanish on touch-down, so
  // the rest of the tap opened the weather under it.
  await touch(page, card.locator(".voice-text"));
  await step("J-05-reply-put-away", "A touch puts the reply away", "A touch on the card puts it away. The home screen stays, and the forecast under the card doesn't open.", async () => {
    await expect(card).toBeHidden();
    await expect(homeScreen).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Cannvas apps" })).toBeHidden();
    await expect.poll(() => house.sent("/api/voice/cancel")).toHaveLength(1);
  });

  await voice.state("listening");
  await voice.state("thinking", "show me the calendar");
  // Seconds apart on the wall. Sent together, React can draw only the last one and the card never opens.
  await expect(card).toContainText("Thinking…");
  await voice.openApp("calendar");
  await voice.state("idle", "show me the calendar", "Here's the calendar.");
  await step("J-06-opened-by-voice", "Opening an app by voice", "\"Show me the calendar\" opens the calendar.", async () => {
    await expect(page.getByRole("heading", { name: "December 2026" })).toBeVisible();
    await expect(card).toContainText("Here's the calendar.");
  });

  // The reply goes by itself after eight seconds.
  await page.clock.fastForward(8_500);
  await step("J-07-reply-gone", "The reply goes by itself", "Eight seconds later the card has gone.", async () => {
    await expect(card).toBeHidden();
    await expect(page.getByRole("heading", { name: "December 2026" })).toBeVisible();
  });

  await app.expectNoSurprises();
});
