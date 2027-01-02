import type { Page } from "@playwright/test";
import { dock, FakeHouse, goHome, startCannvas } from "./cannvas";
import { expect, flow } from "./flow";

const FAMILY = Array.from({ length: 8 }, (_, index) => `2026/11/IMG_${index}.webm`);
const YOUTUBE = Array.from({ length: 4 }, (_, index) => `YouTube/2026-11-0${index + 1} Dive.webm`);

/** Notes each clip as it starts on screen, across reloads. */
async function notePlayedVideos(page: Page) {
  const played: string[] = [];
  await page.exposeFunction("notePlayedVideo", (path: string) => { played.push(path); });
  await page.addInitScript(() => {
    // Media events don't bubble, so catch them on the way down.
    document.addEventListener("playing", ({ target }) => {
      if (!(target instanceof HTMLVideoElement) || target.classList.contains("is-next")) return;
      const path = decodeURIComponent(new URL(target.currentSrc).pathname).replace("/videos/", "");
      (window as unknown as { notePlayedVideo: (path: string) => void }).notePlayedVideo(path);
    }, true);
  });
  return played;
}

flow("P", "The home screen's videos take turns", async ({ page, step }) => {
  const house = new FakeHouse();
  house.videos = [...FAMILY, ...YOUTUBE];
  const played = await notePlayedVideos(page);
  const app = await startCannvas(page, { house });

  await goHome(page);
  await expect.poll(() => played.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(4);
  // The Pi turns off every night, which used to start the shuffle again.
  await page.reload();
  await expect(dock(page)).toBeVisible();
  await goHome(page);
  await step("P-01-videos", "Videos behind the home screen", "Every family video plays once before any comes round again, even after a restart. YouTube ones come up half as often.", async () => {
    await expect.poll(() => played.length, { timeout: 60_000, message: "clips played" }).toBeGreaterThanOrEqual(45);
    const family = played.filter((clip) => FAMILY.includes(clip));
    for (let start = 0; start + FAMILY.length <= family.length; start += FAMILY.length) {
      expect(new Set(family.slice(start, start + FAMILY.length)).size, `family videos in round ${start / FAMILY.length}`).toBe(FAMILY.length);
    }
    for (const clip of YOUTUBE) {
      const turns = played.flatMap((path, index) => (path === clip ? [index] : []));
      expect(turns.length, `${clip} plays`).toBeGreaterThan(0);
      for (const [index, turn] of turns.slice(1).entries()) {
        const between = played.slice(turns[index], turn).filter((path) => FAMILY.includes(path));
        expect(between.length, `family videos between plays of ${clip}`).toBeGreaterThanOrEqual(FAMILY.length);
      }
    }
  });

  house.videosDown = true;
  const offline = page.getByRole("status").filter({ hasText: "Can't reach the videos on Bruce" });
  const askedBefore = house.videoRequests.length;
  await step("P-02-bruce-off", "Bruce is off", "The wall says so, and keeps trying the same video instead of using up everyone's turn.", async () => {
    for (let minute = 0; minute < 10; minute += 1) {
      const asked = house.videoRequests.length;
      await expect(async () => {
        await page.clock.fastForward(60_000);
        expect(house.videoRequests.length).toBeGreaterThan(asked);
      }).toPass({ timeout: 10_000, intervals: [100] });
    }
    await expect(offline).toBeVisible();
    // Two tries at moving on, the one it settles on, and the one loading ahead.
    expect(new Set(house.videoRequests.slice(askedBefore)).size).toBeLessThanOrEqual(5);
  });

  house.videosDown = false;
  const playedBefore = played.length;
  await expect(async () => {
    await page.clock.fastForward(60_000);
    expect(played.length).toBeGreaterThan(playedBefore);
  }).toPass({ timeout: 10_000, intervals: [200] });
  await expect(offline).toBeHidden();

  await app.expectNoSurprises();
});
