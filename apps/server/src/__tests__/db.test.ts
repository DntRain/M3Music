import assert from 'node:assert/strict';
import test from 'node:test';
import type { CanonicalTrack } from '@m3/shared';
import { M3Database } from '../storage/db.js';

const SAMPLE_TRACK: CanonicalTrack = {
  canonicalId: 'm3_test_001',
  title: '七里香',
  artists: ['周杰伦'],
  album: '七里香',
  primarySource: 'ytmusic',
  sources: [
    {
      provider: 'ytmusic',
      providerTrackId: 'U8E3j6y__BA',
      title: '七里香',
      artists: ['周杰伦'],
      playbackKind: 'youtube',
      videoId: 'U8E3j6y__BA',
    },
  ],
};

test('M3Database persists provider configs, saved tracks, playlists, history, and cache TTL', async () => {
  const db = new M3Database(':memory:');

  // Provider config upsert
  db.upsertProviderConfig('spotify', true, { clientId: 'abc', clientSecret: 'xyz' });
  const cfg = db.getProviderConfig('spotify');
  assert.equal(cfg?.enabled, true);
  assert.equal(cfg?.config.clientId, 'abc');

  // Saved tracks
  db.saveTrack(SAMPLE_TRACK);
  assert.equal(db.listSavedTracks().length, 1);
  assert.equal(db.deleteSavedTrack(SAMPLE_TRACK.canonicalId), true);
  assert.equal(db.listSavedTracks().length, 0);

  // Playlists & item ordering
  const pl = db.createPlaylist('华语经典', '测试歌单');
  const item1 = db.addPlaylistItem(pl.id, SAMPLE_TRACK);
  const item2 = db.addPlaylistItem(pl.id, {
    ...SAMPLE_TRACK,
    canonicalId: 'm3_test_002',
    title: '晴天',
  });
  assert.equal(item1?.position, 0);
  assert.equal(item2?.position, 1);
  const fetched = db.getPlaylist(pl.id);
  assert.equal(fetched?.items?.length, 2);
  assert.equal(fetched?.items?.[1].track.title, '晴天');

  assert.equal(db.removePlaylistItem(pl.id, item1!.id), true);
  assert.equal(db.getPlaylist(pl.id)?.items?.length, 1);
  assert.equal(db.deletePlaylist(pl.id), true);
  assert.equal(db.getPlaylist(pl.id), null);

  // Play history
  db.recordPlayHistory(SAMPLE_TRACK, 'ytmusic');
  const hist = db.listPlayHistory(10);
  assert.equal(hist.length, 1);
  assert.equal(hist[0].title, '七里香');

  // Cache TTL
  db.setCache('k1', { hello: 'world' }, 50);
  assert.deepEqual(db.getCache('k1'), { hello: 'world' });
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(db.getCache('k1'), null);

  db.close();
});
