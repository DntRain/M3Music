import type { CanonicalTrack, RecommendationShelf } from '@m3/shared';

const DAY_MS = 86_400_000;
export const PREVIEW_SIZE = 5;

export function localDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

function uniqueTracks(tracks: CanonicalTrack[]) {
  const seen = new Set<string>();
  return tracks.filter(({ canonicalId }) => {
    if (seen.has(canonicalId)) return false;
    seen.add(canonicalId);
    return true;
  });
}

// Sample across the full Daily 30 without reordering its list or repeating the preview.
export function dailySpotlight(daily: CanonicalTrack[]): CanonicalTrack[] {
  const pool = uniqueTracks(daily);
  const count = Math.min(5, pool.length);
  return Array.from({ length: count }, (_, i) => pool[Math.floor(i * pool.length / count)]);
}

function newReleases(shelves: RecommendationShelf[], day: number) {
  const charts = shelves.filter((s) =>
    s.id === 'qq_new' || /新歌|新曲|new releases|new music/i.test(s.title),
  );
  const recent = shelves.flatMap((shelf) => shelf.tracks)
    .map((track) => ({
      track,
      released: Math.max(...track.sources.map((source) =>
        Date.parse(source.releaseDate ?? '') || 0,
      )),
    }))
    .filter(({ released }) =>
      released > 0 && released >= (day - 90) * DAY_MS && released < (day + 1) * DAY_MS,
    )
    .sort((a, b) => b.released - a.released)
    .map(({ track }) => track);

  return uniqueTracks([...charts.flatMap((s) => s.tracks), ...recent]);
}

export function recommendationFeed(input: RecommendationShelf[], day: number) {
  const shelves = input.filter((shelf) => shelf.tracks.length > 0);
  const newTracks = newReleases(shelves, day);

  // Rotate within each chart without changing its actual ranking.
  const mixed: CanonicalTrack[] = [];
  const rounds = Math.max(0, ...shelves.map((shelf) => shelf.tracks.length));
  for (let i = 0; i < rounds; i++) {
    for (const { tracks } of shelves) {
      if (i < tracks.length) mixed.push(tracks[(day + i) % tracks.length]);
    }
  }

  // Leave the first few releases for their own section when there is enough choice.
  const preview = new Set(newTracks.slice(0, PREVIEW_SIZE).map((t) => t.canonicalId));
  const priority = (track: CanonicalTrack) => {
    const playable = track.sources.some((source) => source.playbackKind !== 'external');
    return (playable ? 4 : 0) + (track.coverUrl ? 2 : 0) + (preview.has(track.canonicalId) ? 0 : 1);
  };
  const picks = uniqueTracks(mixed.sort((a, b) => priority(b) - priority(a))).slice(0, 25);
  return { shelves, picks, newTracks };
}
