import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCanonicalTrack, type ProviderId, type SourceVariant } from '@m3/shared';
import { getRadioFeed } from '../core/radio.js';
import type { MusicProvider } from '../providers/base.js';
import { ProviderRegistry } from '../providers/registry.js';
import { createApiRouter } from '../routes/api.js';
import { M3Database } from '../storage/db.js';

function makeMockProvider(
  id: ProviderId,
  overrides: Partial<MusicProvider>,
): MusicProvider {
  return {
    manifest: {
      id,
      name: id,
      shortName: id,
      category: 'global',
      capabilities: ['search', 'stream'],
      requiresConfig: false,
      defaultEnabled: true,
      accentColor: '#ffffff',
      description: 'mock',
      configSchema: [],
    },
    isConfigured: () => true,
    ...overrides,
  };
}

function makeFakeRegistry(providers: MusicProvider[]): ProviderRegistry {
  const map = new Map<ProviderId, MusicProvider>(
    providers.map((p) => [p.manifest.id, p]),
  );
  return {
    getProvider: (id: ProviderId) => map.get(id),
    getAllProviders: () => providers,
    getResolvedState: () => ({
      enabled: true,
      configured: true,
      config: {},
    }),
  } as unknown as ProviderRegistry;
}

test('M3Database persists radio dislikes and returns random local tracks', () => {
  const db = new M3Database(':memory:');
  try {
    db.addRadioDislike('track_a', 'Song A', ['Artist A']);
    db.addRadioDislike('track_b', 'Song B', ['Artist B']);

    const ids = db.listRadioDislikeIds();
    assert.equal(ids.has('track_a'), true);
    assert.equal(ids.has('track_b'), true);

    db.removeRadioDislike('track_a');
    assert.equal(db.listRadioDislikeIds().has('track_a'), false);
    assert.equal(db.listRadioDislikeIds().has('track_b'), true);

    db.clearRadioDislikes();
    assert.equal(db.listRadioDislikeIds().size, 0);

    db.upsertLocalTrack({
      id: 'loc_1',
      filePath: '/music/1.flac',
      title: 'Local One',
      artists: ['Tester'],
      hasCover: false,
      mtimeMs: 1,
    });
    db.upsertLocalTrack({
      id: 'loc_2',
      filePath: '/music/2.flac',
      title: 'Local Two',
      artists: ['Tester'],
      hasCover: false,
      mtimeMs: 2,
    });
    const picked = db.listRandomLocalTracks(1, new Set(['loc_1']));
    assert.equal(picked.length, 1);
    assert.equal(picked[0]?.id, 'loc_2');
  } finally {
    db.close();
  }
});

test('getRadioFeed runs single-platform, filters dislikes & seed, derives taste from saved tracks, and cross-source enriches NetEase', async () => {
  const db = new M3Database(':memory:');
  try {
    const dislikedVariant: SourceVariant = {
      provider: 'ytmusic',
      providerTrackId: 'yt_disliked',
      title: 'Skip Me Forever',
      artists: ['Bad Singer'],
      playbackKind: 'youtube',
      videoId: 'yt_disliked',
    };
    const dislikedCanonical = buildCanonicalTrack([dislikedVariant]);
    db.addRadioDislike(
      dislikedCanonical.canonicalId,
      dislikedCanonical.title,
      dislikedCanonical.artists,
    );

    // Save a user favorite track for taste-driven roaming
    const favTrack = buildCanonicalTrack([
      {
        provider: 'netease',
        providerTrackId: 'ncm_fav',
        title: '富士山下',
        artists: ['陈奕迅'],
        playbackKind: 'external',
      },
    ]);
    db.saveTrack(favTrack);

    let capturedTasteSeedTitle: string | undefined;
    let capturedStyle: string | undefined;

    const ytProvider = makeMockProvider('ytmusic', {
      async getRadioFeed(_ctx, opts) {
        capturedStyle = opts.style;
        return {
          items: [
            dislikedVariant,
            {
              provider: 'ytmusic',
              providerTrackId: 'yt_seed',
              title: 'Seed Song',
              artists: ['Seed Artist'],
              playbackKind: 'youtube',
              videoId: 'yt_seed',
            },
            {
              provider: 'ytmusic',
              providerTrackId: 'yt_ok_1',
              title: 'Midnight Sky',
              artists: ['Skyline'],
              playbackKind: 'youtube',
              videoId: 'yt_ok_1',
            },
          ],
          nextCursor: 'yt_next_tok',
          reason: opts.style ? `风格 · ${opts.style}` : '相似电台',
        };
      },
      async search(query) {
        if (query.includes('云村独享')) {
          return [
            {
              provider: 'ytmusic',
              providerTrackId: 'yt_match_ncm',
              title: '云村独享',
              artists: ['云村歌手'],
              playbackKind: 'youtube',
              videoId: 'yt_match_ncm',
            },
          ];
        }
        return [];
      },
    });

    const neteaseMock = makeMockProvider('netease', {
      async getRadioFeed(_ctx, opts) {
        capturedTasteSeedTitle = opts.seedTrack?.title;
        return {
          items: [
            {
              provider: 'netease',
              providerTrackId: 'ncm_1',
              title: '云村独享',
              artists: ['云村歌手'],
              playbackKind: 'external',
              externalUrl: 'https://music.163.com/#/song?id=ncm_1',
            },
          ],
          nextCursor: 'ncm_simi:ncm_1',
          reason: '相似漫游',
        };
      },
    });

    const registry = makeFakeRegistry([ytProvider, neteaseMock]);

    // 1) Seed mode on single provider ytmusic
    const seedRes = await getRadioFeed(registry, db, {
      source: 'ytmusic',
      mode: 'seed',
      seedTrack: {
        title: 'Seed Song',
        artists: ['Seed Artist'],
        provider: 'ytmusic',
        providerTrackId: 'yt_seed',
      },
      limit: 10,
    });

    assert.equal(seedRes.source, 'ytmusic');
    assert.equal(seedRes.mode, 'seed');
    assert.equal(seedRes.cursors.ytmusic, 'yt_next_tok');
    assert.equal(seedRes.tracks.every((t) => t.sourceProvider === 'ytmusic'), true);
    const titles = seedRes.tracks.map((t) => t.track.title);
    assert.equal(titles.includes('Skip Me Forever'), false);
    assert.equal(titles.includes('Seed Song'), false);
    assert.equal(titles.includes('Midnight Sky'), true);

    // 2) Taste mode on netease -> automatically picks user's saved favorite as seed & cross-source enriches
    const tasteRes = await getRadioFeed(registry, db, {
      source: 'netease',
      mode: 'taste',
      limit: 10,
    });
    assert.equal(tasteRes.source, 'netease');
    assert.equal(tasteRes.mode, 'taste');
    assert.equal(capturedTasteSeedTitle, '富士山下');
    const ncmEntry = tasteRes.tracks[0];
    assert.ok(ncmEntry);
    assert.equal(
      ncmEntry.track.sources.some(
        (s) => s.provider === 'ytmusic' && s.playbackKind === 'youtube',
      ),
      true,
    );
    assert.match(ncmEntry.reason ?? '', /跨源播放/);

    // 3) Style mode on ytmusic
    const styleRes = await getRadioFeed(registry, db, {
      source: 'ytmusic',
      mode: 'style',
      style: 'City Pop',
      limit: 10,
    });
    assert.equal(styleRes.mode, 'style');
    assert.equal(styleRes.style, 'City Pop');
    assert.equal(capturedStyle, 'City Pop');
  } finally {
    db.close();
  }
});

test('Radio API routes handle sources, local radio feed, and dislikes', async () => {
  const db = new M3Database(':memory:');
  try {
    db.upsertLocalTrack({
      id: 'loc_radio_1',
      filePath: '/music/radio1.mp3',
      title: 'Ambient Rain',
      artists: ['Cloud Nine'],
      durationMs: 210_000,
      hasCover: false,
      mtimeMs: 10,
    });
    const registry = new ProviderRegistry(db);
    const api = createApiRouter(db, registry);

    registry.updateConfig('qqmusic', true, { apiKey: 'test-key' });
    const sourcesRes = await api.request('/radio/sources');
    assert.equal(sourcesRes.status, 200);
    const sourcesJson = (await sourcesRes.json()) as {
      sources: Array<{ id: string }>;
    };
    assert.equal(sourcesJson.sources.some((s) => s.id === 'ytmusic'), true);
    assert.equal(sourcesJson.sources.some((s) => s.id === 'qqmusic'), true);
    assert.equal(sourcesJson.sources.some((s) => s.id === 'local'), true);

    const feedRes = await api.request('/radio/feed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'local', mode: 'taste', limit: 5 }),
    });
    assert.equal(feedRes.status, 200);
    const feedJson = (await feedRes.json()) as {
      source: string;
      tracks: Array<{ track: { canonicalId: string; title: string } }>;
    };
    assert.equal(feedJson.source, 'local');
    assert.equal(feedJson.tracks.length, 1);
    assert.equal(feedJson.tracks[0]?.track.title, 'Ambient Rain');

    const cid = feedJson.tracks[0]!.track.canonicalId;
    const dislikeRes = await api.request('/radio/dislike', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ canonicalId: cid, title: 'Ambient Rain' }),
    });
    assert.equal(dislikeRes.status, 200);

    const feedRes2 = await api.request('/radio/feed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'local', mode: 'taste', limit: 5 }),
    });
    const feedJson2 = (await feedRes2.json()) as { tracks: unknown[] };
    assert.equal(feedJson2.tracks.length, 0);
  } finally {
    db.close();
  }
});

test('getRadioFeed never attaches unrelated cross-source tracks to NetEase items when no accurate match exists', async () => {
  const db = new M3Database(':memory:');
  try {
    const neteaseMock = makeMockProvider('netease', {
      async getRadioFeed() {
        return {
          items: [
            {
              provider: 'netease',
              providerTrackId: 'ncm_target',
              title: '晴天',
              artists: ['周杰伦'],
              durationMs: 269_000,
              playbackKind: 'external',
              externalUrl: 'https://music.163.com/#/song?id=ncm_target',
            },
          ],
          reason: '相似漫游',
        };
      },
    });

    const noisyBili = makeMockProvider('bilibili', {
      async search() {
        return [
          {
            provider: 'bilibili',
            providerTrackId: 'BV_wrong_song',
            title: '完全无关的热门翻唱合集',
            artists: ['随机UP主'],
            durationMs: 268_000,
            playbackKind: 'direct',
            streamUrl: '/api/stream/bilibili/BV_wrong_song',
          },
        ];
      },
    });

    const registry = makeFakeRegistry([neteaseMock, noisyBili]);
    const res = await getRadioFeed(registry, db, {
      source: 'netease',
      mode: 'taste',
      limit: 5,
    });

    assert.equal(res.tracks.length, 1);
    assert.equal(res.tracks[0]?.track.sources.length, 1);
    assert.equal(res.tracks[0]?.track.sources[0]?.provider, 'netease');
  } finally {
    db.close();
  }
});

test('radio honors exclusions even with one track and never changes a requested source silently', async () => {
  const db = new M3Database(':memory:');
  try {
    const item: SourceVariant = {
      provider: 'local', providerTrackId: 'one', title: 'One', artists: ['Test'],
      playbackKind: 'local', streamUrl: '/api/local/stream/one',
    };
    let calls = 0;
    const registry = makeFakeRegistry([makeMockProvider('local', {
      async getRadioFeed() {
        calls++;
        return { items: [item] };
      },
    })]);
    const result = await getRadioFeed(registry, db, {
      source: 'local', excludeIds: [buildCanonicalTrack([item]).canonicalId],
    });
    assert.deepEqual(result.tracks, []);
    const missing = await getRadioFeed(registry, db, { source: 'subsonic' });
    assert.equal(missing.providerStatus.subsonic?.ok, false);
    assert.deepEqual(missing.tracks, []);
    assert.equal(calls, 1);
  } finally {
    db.close();
  }
});
