import assert from 'node:assert/strict';
import test from 'node:test';
import type { CanonicalTrack, RecommendationShelf } from '@m3/shared';
import { dailySpotlight, localDay, recommendationFeed } from '../src/lib/recommendations';

function song(id: string, releaseDate?: string): CanonicalTrack {
  const metadata = { title: id, artists: ['Artist'], coverUrl: id + '.jpg' };
  return {
    ...metadata,
    canonicalId: id,
    primarySource: 'qqmusic',
    sources: [{
      ...metadata,
      provider: 'qqmusic',
      providerTrackId: id,
      playbackKind: 'direct',
      releaseDate,
    }],
  };
}

function chart(id: string, ...tracks: CanonicalTrack[]): RecommendationShelf {
  return { id, title: id, provider: 'mixed', tracks };
}

const today = localDay(new Date(2026, 11, 27, 23, 59));

test('daily picks interleave charts and leave the original ranks intact', () => {
  const a = song('a'), b = song('b'), c = song('c'), d = song('d');
  const charts = [chart('one', a, b), chart('two', c, d)];
  assert.deepEqual(recommendationFeed(charts, 2).picks, [a, c, b, d]);
  assert.deepEqual(recommendationFeed(charts, 3).picks, [b, d, a, c]);
  assert.deepEqual(charts[0].tracks, [a, b]);
  assert.equal(localDay(new Date(2026, 11, 28, 0, 1)), today + 1);
});

test('the same song on two charts gets one in-app pick and both chart entries', () => {
  const external = song('r');
  external.sources[0].playbackKind = 'external';
  const direct = song('r');
  const result = recommendationFeed([chart('one', external), chart('two', direct)], today);
  assert.deepEqual(result.picks, [direct]);
  assert.equal(result.shelves[0].tracks[0], external);
});

test('new releases keep chart order, then add recent dated songs, newest first', () => {
  const one = song('one'), two = song('two', '2026-12-27');
  const recent = song('recent', '2026-12-23'), newest = song('newest', '2026-12-26');
  const result = recommendationFeed([
    chart('qq_new', one, two),
    chart('hot', recent, two, newest, song('old', '2020-01-01'), song('future', '2027-01-02')),
  ], today);
  assert.deepEqual(result.newTracks, [one, two, newest, recent]);
  assert.ok(!result.newTracks.includes(result.picks[0]));
});

test('empty and single-track responses need no placeholder songs', () => {
  assert.deepEqual(recommendationFeed([chart('empty')], today), {
    picks: [], shelves: [], newTracks: [],
  });
  const lone = song('lone');
  const result = recommendationFeed([chart('hot', lone)], today);
  assert.deepEqual(result.picks, [lone]);
  assert.deepEqual(result.newTracks, []);
});

test('Daily spotlight samples five unique songs across Daily 30 without changing the feed', () => {
  const daily = Array.from({ length: 30 }, (_, i) => song(String(i + 1)));
  const original = [...daily];
  assert.deepEqual(dailySpotlight(daily), [daily[0], daily[6], daily[12], daily[18], daily[24]]);
  assert.deepEqual(daily, original);
  assert.deepEqual(dailySpotlight([daily[1], daily[1], daily[2]]), [daily[1], daily[2]]);
  assert.deepEqual(dailySpotlight([]), []);
});
