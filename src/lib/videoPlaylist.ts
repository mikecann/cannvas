// The mirror proxies Bruce's private media service so the browser only needs
// access to the same loopback origin as the rest of Cannvas.
export const VIDEO_ROOT = "/videos/";
const LINK_PATTERN = /<a href="([^"]+)"/g;
const VIDEO_FILE = /\.(mp4|m4v|mov|webm)$/i;

/** Split one directory listing page into video files and sub-folders. */
export function parseVideoListing(html: string, folder: string, origin: string) {
  const urls = [...html.matchAll(LINK_PATTERN)]
    .map((match) => match[1])
    .filter((href) => href !== "../" && href !== "./../")
    // Keep proxy URLs relative to Cannvas. `new URL(href, root)` turns them
    // into absolute browser URLs, which then fail the VIDEO_ROOT safety check.
    .map((href) => new URL(href, new URL(folder, origin)))
    // A link to another host is not one of Bruce's files, whatever its path.
    .filter((url) => url.origin === new URL(origin).origin && url.pathname.startsWith(VIDEO_ROOT))
    .map((url) => url.pathname);
  return {
    videos: urls.filter((url) => VIDEO_FILE.test(url)),
    folders: urls.filter((url) => url.endsWith("/") && url !== folder),
  };
}

/** After this many failed clips in a row, say so on screen. */
export const VIDEO_OFFLINE_AFTER_ERRORS = 3;
const FIRST_RETRY_MS = 2_000;
const MAX_RETRY_MS = 60_000;

/**
 * How long to wait before trying the next clip after `consecutiveErrors`
 * failures in a row. Doubles from 2 seconds up to a minute, so an offline
 * video server isn't asked for a new clip many times a second.
 */
export function videoRetryDelayMs(consecutiveErrors: number) {
  if (consecutiveErrors <= 0) return 0;
  return Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** (consecutiveErrors - 1));
}

// Mike's own YouTube videos. They run more than twice as long as the family
// clips, so each one sits out every second round.
const YOUTUBE_ROOT = `${VIDEO_ROOT}YouTube/`;

/**
 * Where the wall is up to. A round plays every clip that is due once, in an
 * order worked out from `salt` and the round number, so this is all there is
 * to remember between restarts: no list of what has been played.
 * `clip` is null before the first clip of a round.
 */
export type PlaylistPlace = { round: number; clip: string | null };

/** A well-spread whole number from 0 to 2^53 - 1 for a piece of text (cyrb53). */
function hashText(text: string) {
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    high = Math.imul(high ^ code, 2654435761);
    low = Math.imul(low ^ code, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  return 4294967296 * (2097151 & low) + (high >>> 0);
}

function isDueInRound(clip: string, round: number) {
  return !clip.startsWith(YOUTUBE_ROOT) || ((hashText(clip) % 2) + round) % 2 === 0;
}

type RankedClip = { clip: string; rank: number };

function rankClip(clip: string, round: number, salt: string): RankedClip {
  return { clip, rank: hashText(`${salt}:${round}:${clip}`) };
}

function compareRanked(left: RankedClip, right: RankedClip) {
  return left.rank - right.rank || (left.clip < right.clip ? -1 : Number(left.clip > right.clip));
}

function rankRound(videos: readonly string[], round: number, salt: string) {
  const due = videos.filter((clip) => isDueInRound(clip, round));
  // With only YouTube videos to play, a round could have nothing due.
  return (due.length > 0 ? due : videos).map((clip) => rankClip(clip, round, salt)).sort(compareRanked);
}

/** Every clip that plays in a round, in the order it plays. */
export function listRoundClips(videos: readonly string[], round: number, salt: string) {
  return rankRound(videos, round, salt).map(({ clip }) => clip);
}

/**
 * The place one clip on from `from`, or one back. Runs into the next or
 * previous round at either end. `from` can be a clip that has since been
 * deleted: its spot in the order still counts.
 */
export function findNeighbourPlace(videos: readonly string[], from: PlaylistPlace, direction: 1 | -1, salt: string): PlaylistPlace | null {
  if (videos.length === 0) return null;
  const order = rankRound(videos, from.round, salt);
  const here = from.clip === null ? null : rankClip(from.clip, from.round, salt);
  const ahead = order.filter((entry) => (here ? compareRanked(entry, here) * direction > 0 : direction > 0));
  if (ahead.length > 0) return { round: from.round, clip: ahead.at(direction > 0 ? 0 : -1)?.clip ?? null };
  const round = from.round + direction;
  return { round, clip: rankRound(videos, round, salt).at(direction > 0 ? 0 : -1)?.clip ?? null };
}

/** Whether `place` comes later in the running order than `other`. */
export function isPlaceAfter(place: PlaylistPlace, other: PlaylistPlace, salt: string) {
  if (place.round !== other.round) return place.round > other.round;
  if (place.clip === null || other.clip === null) return place.clip !== null;
  return compareRanked(rankClip(place.clip, place.round, salt), rankClip(other.clip, other.round, salt)) > 0;
}
