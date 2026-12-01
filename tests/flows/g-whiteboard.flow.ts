import type { Page } from "@playwright/test";
import { startCannvas } from "./cannvas";
import { expect, flow } from "./flow";

/** Draws a wavy line across the middle of the board with a finger-sized pointer. */
async function draw(page: Page) {
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("The whiteboard isn't on screen");
  const y = box.y + box.height * 0.4;
  await page.mouse.move(box.x + box.width * 0.2, y);
  await page.mouse.down();
  for (let step = 1; step <= 12; step += 1) {
    await page.mouse.move(box.x + box.width * (0.2 + step * 0.05), y + Math.sin(step) * 80);
  }
  await page.mouse.up();
}

flow("G", "Drawing on the whiteboard and moving between days", async ({ page, step }) => {
  const app = await startCannvas(page);
  const heading = page.locator(".whiteboard-header h1");
  const hint = page.getByText("Draw something for today");
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });
  const datePicker = page.getByLabel("Choose date");
  const savedBoards = async () => (await app.convex.calls("deviceBoards:save")).map((call) => call.args.date);

  await step("G-01-todays-board", "Today's whiteboard", "The wall starts on today's whiteboard, empty so far.", async () => {
    await expect(heading).toHaveText(/^Tuesday,? 1 December$/);
    await expect(hint).toBeVisible();
    await expect(undo).toBeDisabled();
  });

  await draw(page);
  await step("G-02-drawn", "A drawing", "A line across the board. It's saved on the screen and backed up.", async () => {
    await expect(hint).toBeHidden();
    await expect(undo).toBeEnabled();
    await expect.poll(savedBoards).toContain("2026-12-01");
  });

  await undo.click();
  await step("G-03-undone", "Undo", "Undo takes the line away again.", async () => {
    await expect(hint).toBeVisible();
    await expect(redo).toBeEnabled();
  });

  await redo.click();
  await page.getByRole("button", { name: "Previous day" }).click();
  await step("G-04-yesterday", "Yesterday's board", "Redo brought the line back, then the arrow went back a day. Today's chip has a dot, as it has a drawing.", async () => {
    await expect(heading).toHaveText(/^Monday,? 30 November$/);
    await expect(page.locator(".date-chip").filter({ hasText: "1" }).locator("i")).toHaveClass("has-drawing");
  });

  await datePicker.fill("2026-12-25");
  await step("G-05-christmas", "Any day from the picker", "The date picker jumps to Christmas Day.", async () => {
    await expect(heading).toHaveText(/^Friday,? 25 December$/);
  });

  // Clearing the picker gives "". Before #90 that showed "Invalid Date" and
  // the next stroke was saved under "".
  await datePicker.fill("");
  await draw(page);
  await step("G-06-picker-cleared", "Clearing the picker keeps the day", "Someone clears the date picker. The board stays on Christmas Day, and a new drawing is saved there.", async () => {
    await expect(heading).toHaveText(/^Friday,? 25 December$/);
    await expect(page.getByText("Invalid Date")).toHaveCount(0);
    await expect.poll(savedBoards).toContain("2026-12-25");
    expect(await savedBoards()).not.toContain("");
  });

  await app.expectNoSurprises();
});
