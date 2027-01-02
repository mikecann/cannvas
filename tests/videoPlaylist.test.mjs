import assert from "node:assert/strict";
import test from "node:test";
import { findNeighbourPlace, isPlaceAfter, listRoundClips, parseVideoListing, videoRetryDelayMs } from "../src/lib/videoPlaylist.ts";

const FAMILY = Array.from({ length: 200 }, (_, index) => `/videos/2024/01/IMG_${index}.mp4`);
const YOUTUBE = Array.from({ length: 40 }, (_, index) => `/videos/YouTube/2024-01-${index} Dive.mp4`);
const LIBRARY = [...FAMILY, ...YOUTUBE];
const SALT = "salt";

/** The next `count` places after `place`, one step at a time as the wall takes them. */
function walk(videos, place, count, direction = 1) {
  const places = [];
  for (let step = 0; step < count; step += 1) {
    place = findNeighbourPlace(videos, place, direction, SALT);
    places.push(place);
  }
  return places;
}

test("plays every family video once before any repeats", () => {
  const roundLength = listRoundClips(LIBRARY, 0, SALT).length;
  const round = walk(LIBRARY, { round: 0, clip: null }, roundLength).map(({ clip }) => clip);

  assert.equal(new Set(round).size, roundLength);
  assert.deepEqual(round.filter((clip) => FAMILY.includes(clip)).sort(), [...FAMILY].sort());
});

test("plays each YouTube video in every second round", () => {
  const [first, second, third] = [0, 1, 2].map((round) => listRoundClips(LIBRARY, round, SALT).filter((clip) => YOUTUBE.includes(clip)).sort());

  assert.deepEqual([...first, ...second].sort(), [...YOUTUBE].sort());
  assert.deepEqual(third, first);
  assert.ok(first.length > 10 && second.length > 10);
});

test("shuffles each round differently, and differently for each salt", () => {
  const first = listRoundClips(FAMILY, 0, SALT);
  assert.notDeepEqual(first, FAMILY);
  assert.notDeepEqual(listRoundClips(FAMILY, 1, SALT), first);
  assert.notDeepEqual(listRoundClips(FAMILY, 0, "other"), first);
});

test("still plays when only YouTube videos are there", () => {
  for (const round of [0, 1]) assert.equal(listRoundClips(YOUTUBE.slice(0, 1), round, SALT).length, 1);
});

test("carries on into the next round, and back again when swiping back", () => {
  const places = walk(LIBRARY, { round: 0, clip: null }, 300);
  assert.deepEqual([places[0].round, places.at(-1).round], [0, 1]);
  assert.deepEqual(walk(LIBRARY, places.at(-1), 299, -1), places.slice(0, -1).reverse());
  // Swiping back from the very first clip goes to an earlier round.
  assert.equal(findNeighbourPlace(LIBRARY, places[0], -1, SALT).round, -1);
});

test("keeps its place when clips are added or the last one shown is deleted", () => {
  const order = listRoundClips(FAMILY, 0, SALT);
  const place = { round: 0, clip: order[99] };
  const shown = new Set(order.slice(0, 100));

  const withoutLast = FAMILY.filter((clip) => clip !== place.clip);
  assert.equal(findNeighbourPlace(withoutLast, place, 1, SALT).clip, order[100]);

  const added = Array.from({ length: 50 }, (_, index) => `/videos/2025/02/NEW_${index}.mp4`);
  const bigger = [...added, ...FAMILY];
  const left = listRoundClips(bigger, 0, SALT).length - listRoundClips(bigger, 0, SALT).indexOf(place.clip) - 1;
  const rest = walk(bigger, place, left).map(({ clip }) => clip);
  assert.ok(rest.every((clip) => !shown.has(clip)));
  assert.ok(order.slice(100).every((clip) => rest.includes(clip)));
});

test("has nowhere to go without videos", () => {
  assert.equal(findNeighbourPlace([], { round: 0, clip: null }, 1, SALT), null);
});

test("knows which of two places comes later", () => {
  const [first, second] = listRoundClips(FAMILY, 0, SALT);
  const at = (round, clip) => ({ round, clip });
  assert.equal(isPlaceAfter(at(0, second), at(0, first), SALT), true);
  assert.equal(isPlaceAfter(at(0, first), at(0, second), SALT), false);
  assert.equal(isPlaceAfter(at(0, first), at(0, first), SALT), false);
  assert.equal(isPlaceAfter(at(0, first), at(0, null), SALT), true);
  assert.equal(isPlaceAfter(at(1, first), at(0, second), SALT), true);
  assert.equal(isPlaceAfter(at(-1, second), at(0, first), SALT), false);
});

test("reads video files and sub-folders from a listing", () => {
  const html = '<ul><li><a href="../">..</a></li><li><a href="2024%20Trip/">2024 Trip/</a></li><li><a href="beach.mp4">beach.mp4</a></li><li><a href="notes.txt">notes.txt</a></li></ul>';
  assert.deepEqual(parseVideoListing(html, "/videos/", "http://127.0.0.1:4173"), {
    videos: ["/videos/beach.mp4"],
    folders: ["/videos/2024%20Trip/"],
  });
});

test("ignores links that escape the video root", () => {
  const html = '<a href="/assets/app.js">x</a><a href="../../secret.mp4">y</a><a href="http://elsewhere.example/videos/a.mp4">z</a>';
  assert.deepEqual(parseVideoListing(html, "/videos/", "http://127.0.0.1:4173"), { videos: [], folders: [] });
});

test("backs off between failed clips, up to a minute", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7, 20].map(videoRetryDelayMs),
    [0, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000],
  );
});
