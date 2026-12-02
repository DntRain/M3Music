import assert from 'node:assert/strict';
import test from 'node:test';
import type { CloudPlaylistSummary, ProviderId } from '@m3/shared';
import {
  getCloudPlaylistTracks,
  listCloudPlaylists,
} from '../core/aggregator.js';
import type { MusicProvider } from '../providers/base.js';
import type { ProviderRegistry } from '../providers/registry.js';
import { isAllowedImageHost } from '../routes/api.js';
import { M3Database } from '../storage/db.js';

function makeStubProvider(
  id: ProviderId,
  playlists: CloudPlaylistSummary[],
  onList?: () => void,
): MusicProvider {
  return {
    manifest: {
      id,
      name: id,
      shortName: id,
      category: 'global',
      capabilities: ['search'],
      requiresConfig: false,
      defaultEnabled: true,
      accentColor: '#000000',
      description: id,
      configSchema: [],
    },
    isConfigured: () => true,
    async listUserPlaylists() {
      onList?.();
      return playlists;
    },
    async getUserPlaylistTracks(playlistId, _ctx, opts) {
      const page = opts?.page ?? 1;
      const cursorNote = opts?.cursor ?? 'none';
      return {
        title: `${id}-${playlistId}`,
        totalCount: 3,
        hasMore: page === 1,
        nextCursor: page === 1 ? 'cur_next' : undefined,
        items: [
          {
            provider: id,
            providerTrackId: `${id}_p${page}_1`,
            title: `Song ${page} (${cursorNote})`,
            artists: ['Artist A'],
            playbackKind: 'external',
          },
          {
            provider: id,
            providerTrackId: `${id}_p${page}_1`,
            title: `Song ${page} (${cursorNote})`,
            artists: ['Artist A'],
            playbackKind: 'external',
          },
        ],
      };
    },
  };
}

test('listCloudPlaylists orders platforms ytmusic -> qqmusic -> apple -> bilibili and uses cache unless refresh=true', async () => {
  const db = new M3Database(':memory:');
  let callCount = 0;

  const stubs = [
    makeStubProvider(
      'bilibili',
      [{ id: 'b1', provider: 'bilibili', title: 'B站收藏夹' }],
      () => {
        callCount += 1;
      },
    ),
    makeStubProvider('apple', [
      { id: 'a1', provider: 'apple', title: 'Apple 资料库' },
    ]),
    makeStubProvider('qqmusic', [
      { id: 'q1', provider: 'qqmusic', title: 'QQ 我喜欢' },
    ]),
    makeStubProvider('ytmusic', [
      { id: 'VLLM', provider: 'ytmusic', title: '赞过的音乐' },
    ]),
  ];

  const fakeRegistry = {
    getAllProviders: () => stubs,
    getProvider: (id: ProviderId) => stubs.find((s) => s.manifest.id === id),
    getResolvedState: () => ({ enabled: true, configured: true, config: {} }),
  } as unknown as ProviderRegistry;

  const res1 = await listCloudPlaylists(fakeRegistry, db);
  assert.deepEqual(
    res1.playlists.map((p) => p.provider),
    ['ytmusic', 'qqmusic', 'apple', 'bilibili'],
  );
  assert.equal(callCount, 1);

  // Cached hit should not call provider again
  const res2 = await listCloudPlaylists(fakeRegistry, db);
  assert.equal(res2.playlists.length, 4);
  assert.equal(callCount, 1);

  // Refresh bypasses cache
  await listCloudPlaylists(fakeRegistry, db, { refresh: true });
  assert.equal(callCount, 2);
});

test('getCloudPlaylistTracks deduplicates tracks, forwards pagination, and imports batch into DB', async () => {
  const db = new M3Database(':memory:');
  const ytStub = makeStubProvider('ytmusic', []);
  const fakeRegistry = {
    getAllProviders: () => [ytStub],
    getProvider: (id: ProviderId) => (id === 'ytmusic' ? ytStub : undefined),
    getResolvedState: () => ({ enabled: true, configured: true, config: {} }),
  } as unknown as ProviderRegistry;

  const page1 = await getCloudPlaylistTracks(fakeRegistry, db, 'ytmusic', 'VLLM', {
    page: 1,
  });
  assert.ok(page1);
  assert.equal(page1.tracks.length, 1);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.nextCursor, 'cur_next');
  assert.equal(page1.playlist.title, 'ytmusic-VLLM');

  const page2 = await getCloudPlaylistTracks(fakeRegistry, db, 'ytmusic', 'VLLM', {
    page: 2,
    cursor: page1.nextCursor,
  });
  assert.ok(page2);
  assert.equal(page2.tracks[0].title, 'Song 2 (cur_next)');
  assert.equal(page2.hasMore, false);

  const localPl = db.createPlaylist('导入测试');
  const added = db.addPlaylistItemsBatch(localPl.id, [
    ...page1.tracks,
    ...page2.tracks,
  ]);
  assert.equal(added, 2);
  const fetched = db.getPlaylist(localPl.id);
  assert.equal(fetched?.items?.length, 2);
  assert.equal(fetched?.items?.[0].position, 0);
  assert.equal(fetched?.items?.[1].position, 1);
});

test('isAllowedImageHost permits QQ playlist qpic.cn cover domain', () => {
  assert.equal(isAllowedImageHost('p.qpic.cn'), true);
  assert.equal(isAllowedImageHost('qpic.cn'), true);
});
