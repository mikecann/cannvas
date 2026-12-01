import { openApp, startCannvas } from "./cannvas";
import { expect, flow } from "./flow";

flow("H", "Ticking off to-dos while Convex is slow or failing", async ({ page, step }) => {
  const app = await startCannvas(page);
  const { convex } = app;
  await openApp(page, "To-do's");
  const column = (name: string) => page.locator(".todo-person-column").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const summary = page.locator(".todo-summary-card");
  const listError = page.locator(".todos-error");

  await step("H-01-todos", "The family's to-dos", "Mum, Josh and Dad each have their own list. Josh has already packed away his Lego.", async () => {
    await expect(summary).toContainText("5 still to do");
    await expect(summary).toContainText("1 finished");
    await expect(column("Josh").getByRole("button", { name: "Reopen Pack away the Lego" })).toHaveAttribute("aria-pressed", "true");
    await expect(column("Dad")).toContainText("Book the car service");
  });

  // Convex is slow to answer. Before #90 the tick only showed once it had.
  await convex.hold("todos:toggle");
  await page.getByRole("button", { name: "Finish Take the bins out" }).click();
  await convex.waitForHeld("todos:toggle");
  await step("H-02-ticked-at-once", "The tick shows at once", "Josh ticks off the bins. The tick shows straight away while it saves, and can't be tapped twice.", async () => {
    const tick = page.getByRole("button", { name: "Reopen Take the bins out" });
    await expect(tick).toHaveAttribute("aria-pressed", "true");
    await expect(tick).toBeDisabled();
  });

  await convex.release("todos:toggle");
  await step("H-03-saved", "Saved", "Convex has it, and the counts catch up.", async () => {
    await expect(page.getByRole("button", { name: "Reopen Take the bins out" })).toBeEnabled();
    await expect(summary).toContainText("4 still to do");
    await expect(summary).toContainText("2 finished");
  });

  // This time the save fails.
  await convex.hold("todos:toggle");
  await page.getByRole("button", { name: "Finish Book the car service" }).click();
  await convex.waitForHeld("todos:toggle");
  await expect(page.getByRole("button", { name: "Reopen Book the car service" })).toBeDisabled();
  await convex.release("todos:toggle", "Server Error");
  await step("H-04-save-failed", "A tick that didn't save", "Dad's tick couldn't be saved, so it goes back and the list says so.", async () => {
    await expect(page.getByRole("button", { name: "Finish Book the car service" })).toHaveAttribute("aria-pressed", "false");
    await expect(listError).toHaveText('Couldn\'t update "Book the car service". Server Error');
    await expect(summary).toContainText("4 still to do");
  });

  await page.getByRole("button", { name: "Add a to-do for Dad" }).click();
  const editor = page.locator("form.todo-editor-card");
  await editor.getByLabel("What needs doing?").fill("Fix the side gate");
  await editor.getByRole("button", { name: "high" }).click();
  await step("H-05-new-todo", "Adding a to-do", "Dad adds one for himself, high priority.", async () => {
    await expect(editor.getByRole("heading", { name: "Add a to-do" })).toBeVisible();
    await expect(editor.getByRole("button", { name: "Add to-do" })).toBeEnabled();
  });

  await editor.getByRole("button", { name: "Add to-do" }).click();
  await step("H-06-added", "On Dad's list", "It's at the top of Dad's list, with the other high priority one.", async () => {
    await expect(editor).toBeHidden();
    await expect(column("Dad")).toContainText("Fix the side gate");
    await expect(summary).toContainText("5 still to do");
  });

  await page.getByRole("button", { name: "Clear finished" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Clear finished to-dos?" });
  await confirm.getByRole("button", { name: "Clear 2" }).click();
  await step("H-07-cleared", "Finished ones cleared", "Clearing the finished to-dos takes the bins and the Lego off Josh's list.", async () => {
    await expect(confirm).toBeHidden();
    await expect(summary).toContainText("0 finished");
    await expect(column("Josh")).not.toContainText("Pack away the Lego");
    await expect(column("Josh")).not.toContainText("Take the bins out");
    await expect(column("Josh")).toContainText("Reading log");
  });

  expect((await convex.calls("todos:create")).map((call) => call.args)).toEqual([
    { deviceToken: "flows-device-token", title: "Fix the side gate", assignee: "dad", priority: "high", dueDate: undefined },
  ]);
  await app.expectNoSurprises();
});
