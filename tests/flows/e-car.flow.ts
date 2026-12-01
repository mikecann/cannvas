import { goHome, startCannvas } from "./cannvas";
import { expect, flow } from "./flow";

flow("E", "The car's charging modes and Boost target", async ({ page, step }) => {
  const app = await startCannvas(page);
  const { house } = app;
  await goHome(page);
  await page.getByRole("button", { name: "Car 62%. Open car details" }).click();
  const modes = page.getByRole("radiogroup", { name: "Car charging" });
  const mode = (name: string) => modes.getByRole("radio", { name });
  const headline = page.locator(".car-charging-text strong");
  const boostSheet = page.getByRole("dialog", { name: "Boost charge" });

  await step("E-01-car", "The car on Auto", "Evening, 62% and plugged in. Auto is waiting for tomorrow's sun.", async () => {
    await expect(page.getByRole("img", { name: "Battery 62%" })).toBeVisible();
    await expect(page.getByText("291 km")).toBeVisible();
    await expect(mode("Auto")).toHaveAttribute("aria-checked", "true");
    await expect(headline).toHaveText("Waiting for tomorrow's sun");
  });

  const switching = house.hold("/api/car/mode");
  await mode("Off").click();
  await switching.arrived;
  await step("E-02-switching-off", "Switching off", "Off shows a spinner straight away, and no mode can be tapped until Home Assistant answers.", async () => {
    await expect(mode("Off")).toHaveAttribute("aria-checked", "true");
    await expect(mode("Off").locator(".spin")).toBeVisible();
    for (const name of ["Auto", "Boost", "Off"]) await expect(mode(name)).toBeDisabled();
  });

  switching.release();
  await step("E-03-off", "Off", "Home Assistant switched charging off.", async () => {
    await expect(headline).toHaveText("Off");
    await expect(mode("Off").locator(".spin")).toBeHidden();
    await expect(mode("Auto")).toBeEnabled();
  });

  await mode("Boost").click();
  // It opens on the last target.
  await expect(boostSheet.locator(".car-stepper strong")).toHaveText("70%");
  await boostSheet.getByRole("button", { name: "80%" }).click();
  await step("E-04-boost-to", "Boost to 80%", "Boost asks how far. It starts at the last target, 70%, and 80% is picked.", async () => {
    await expect(boostSheet.locator(".car-stepper strong")).toHaveText("80%");
    await expect(boostSheet.getByText("From 62%, sun or not, then back to Auto.")).toBeVisible();
    await expect(boostSheet.getByRole("button", { name: "60%" })).toBeDisabled();
  });

  await boostSheet.getByRole("button", { name: "Boost", exact: true }).click();
  await step("E-05-boosting", "Boosting to 80%", "The car charges from the grid, sun or not.", async () => {
    await expect(headline).toHaveText("Boosting to 80%");
    await expect(mode("Boost")).toHaveAttribute("aria-checked", "true");
    expect(house.sent("/api/car/mode").at(-1)).toEqual({ mode: "boost", target: 80 });
  });

  // A new target while already boosting. Before #90 there was no spinner and
  // the buttons came back while the request was still going.
  await mode("Boost").click();
  await boostSheet.getByRole("button", { name: "90%" }).click();
  const retargeting = house.hold("/api/car/mode");
  await boostSheet.getByRole("button", { name: "Boost", exact: true }).click();
  await retargeting.arrived;
  await step("E-06-new-target", "A new target, while boosting", "Boost was already on, so only the target changes. It still shows a spinner and waits.", async () => {
    await expect(mode("Boost").locator(".spin")).toBeVisible();
    for (const name of ["Auto", "Boost", "Off"]) await expect(mode(name)).toBeDisabled();
    await expect(headline).toHaveText("Boosting to 80%");
  });

  retargeting.release();
  await step("E-07-boosting-further", "Boosting to 90%", "Home Assistant has the new target.", async () => {
    await expect(headline).toHaveText("Boosting to 90%");
    await expect(mode("Boost").locator(".spin")).toBeHidden();
    await expect(mode("Auto")).toBeEnabled();
  });

  await mode("Auto").click();
  await step("E-08-back-to-auto", "Back to Auto", "Auto again: it waits for spare sun.", async () => {
    await expect(mode("Auto")).toHaveAttribute("aria-checked", "true");
    await expect(headline).toHaveText("Waiting for tomorrow's sun");
  });

  await app.expectNoSurprises();
});
