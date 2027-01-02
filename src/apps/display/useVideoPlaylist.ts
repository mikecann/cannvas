import { useCallback, useMemo, useState } from "react";
import { findNeighbourPlace, isPlaceAfter, type PlaylistPlace, VIDEO_ROOT } from "../../lib/videoPlaylist";

const PLACE_KEY = "cannvas-video-place-v1";

/** The furthest clip the wall has shown, and the salt that fixes the order. */
type SavedPlace = { salt: string; place: PlaylistPlace };

function readSavedPlace(): SavedPlace {
  try {
    const value = JSON.parse(localStorage.getItem(PLACE_KEY) ?? "null") as { salt?: unknown; round?: unknown; clip?: unknown } | null;
    if (value && typeof value.salt === "string" && Number.isSafeInteger(value.round) && typeof value.clip === "string" && value.clip.startsWith(VIDEO_ROOT)) {
      return { salt: value.salt, place: { round: value.round as number, clip: value.clip } };
    }
  } catch {
    // Start a fresh shuffle below.
  }
  return { salt: Math.random().toString(36).slice(2), place: { round: 0, clip: null } };
}

function writeSavedPlace({ salt, place }: SavedPlace) {
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify({ salt, ...place }));
  } catch {
    // Without storage the wall only loses its place on a restart.
  }
}

// Shared by every visit to the home screen in this page load.
let saved = readSavedPlace();

/**
 * Which clip is on and which is next. Every clip that is due plays once
 * before any repeats, carrying on from the last one shown after a restart,
 * a visit to another app or a change to the library.
 */
export function useVideoPlaylist(videos: readonly string[]) {
  const [{ salt, place: start }] = useState(() => saved);
  // null until the first clip plays or someone swipes.
  const [place, setPlace] = useState<PlaylistPlace | null>(null);

  const current = useMemo(() => {
    // A new listing mustn't cut off the clip on screen, unless it has gone.
    if (place?.clip && videos.includes(place.clip)) return place;
    return findNeighbourPlace(videos, place ?? start, 1, salt);
  }, [place, salt, start, videos]);
  const next = useMemo(() => current && findNeighbourPlace(videos, current, 1, salt), [current, salt, videos]);

  const step = useCallback((direction: 1 | -1) => {
    if (current) setPlace(findNeighbourPlace(videos, current, direction, salt));
  }, [current, salt, videos]);

  // A clip counts as shown once it starts, so touching the wall part way
  // through doesn't bring the same one straight back. Swiping back to an
  // earlier clip doesn't lose the furthest place.
  const markShown = useCallback(() => {
    if (!current) return;
    setPlace(current);
    if (!isPlaceAfter(current, saved.place, salt)) return;
    saved = { salt, place: current };
    writeSavedPlace(saved);
  }, [current, salt]);

  return { current, next, step, markShown };
}
