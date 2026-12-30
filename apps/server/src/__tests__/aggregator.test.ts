import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  buildCanonicalTrack,
  detectMusicUrl,
  detectTrackVersion,
  looksLikeNaturalLanguageQuery,
  mergeSearchPages,
  normalizeTrackText,
  tracksMatch,
  type SearchStreamEvent,
  type SourceVariant,
  type UnifiedSearchResponse,
} from '@m3/shared';
import {
  clusterVariants,
  unifiedSearch,
  unifiedSearchStream,
} from '../core/aggregator.js';
import {
  parseYtmEntitySearchResponse,
  searchEntities,
} from '../core/search_extras.js';
import type { MusicProvider } from '../providers/base.js';
import {
  normalizeLocalFolderPath,
  scanLocalFolders,
} from '../providers/local.js';
import { ProviderRegistry } from '../providers/registry.js';
import { M3Database } from '../storage/db.js';

test('normalizeTrackText strips HTML tags, brackets, and converts common traditional chars', () => {
  const raw = '<em>周杰倫</em>《七里香》(Official MV) 【4K60FPS】';
  assert.equal(normalizeTrackText(raw), '周杰伦 七里香');
});

test('tracksMatch matches Traditional and Simplified artist/title variants', () => {
  const a = {
    title: '七里香',
    artists: ['周杰倫'],
    durationMs: 298_000,
  };
  const b = {
    title: '七里香 (Remastered)',
    artists: ['周杰伦'],
    durationMs: 299_000,
  };
  assert.equal(tracksMatch(a, b), true);
});

test('tracksMatch matches via ISRC even if titles differ slightly', () => {
  const a = {
    title: 'Bohemian Rhapsody',
    artists: ['Queen'],
    isrc: 'GBUM71029604',
  };
  const b = {
    title: 'Bohemian Rhapsody - Remastered 2011',
    artists: ['Queen'],
    isrc: 'gbum71029604',
  };
  assert.equal(tracksMatch(a, b), true);
});

test('clusterVariants groups cross-platform variants and picks primary playback source', () => {
  const variants: SourceVariant[] = [
    {
      provider: 'qqmusic',
      providerTrackId: '004Z8Ihr0JIu5s',
      title: '七里香',
      artists: ['周杰伦'],
      album: '七里香',
      durationMs: 299_000,
      playbackKind: 'external',
    },
    {
      provider: 'ytmusic',
      providerTrackId: 'U8E3j6y__BA',
      title: '七里香',
      artists: ['周杰倫'],
      album: '七里香',
      durationMs: 298_000,
      playbackKind: 'youtube',
      videoId: 'U8E3j6y__BA',
    },
    {
      provider: 'apple',
      providerTrackId: '536115195',
      title: '七里香',
      artists: ['周杰倫'],
      album: '七里香',
      coverUrl: 'https://is1-ssl.mzstatic.com/example/600x600bb.jpg',
      durationMs: 299_000,
      playbackKind: 'preview',
      previewUrl: 'https://audio-ssl.itunes.apple.com/preview.m4a',
    },
  ];

  const clustered = clusterVariants(variants, '七里香');
  assert.equal(clustered.length, 1);
  assert.equal(clustered[0].sources.length, 3);
  assert.equal(clustered[0].primarySource, 'ytmusic');
  assert.equal(
    clustered[0].coverUrl,
    'https://is1-ssl.mzstatic.com/example/600x600bb.jpg',
  );
});

test('mergeSearchPages preserves page-1 order, merges variants without duplicates, and updates cursors', () => {
  const qqTrackA: SourceVariant = {
    provider: 'qqmusic',
    providerTrackId: 'qq_1',
    title: 'Fortnight',
    artists: ['Taylor Swift'],
    playbackKind: 'external',
  };
  const ytTrackA: SourceVariant = {
    provider: 'ytmusic',
    providerTrackId: 'yt_1',
    title: 'Fortnight',
    artists: ['Taylor Swift'],
    playbackKind: 'youtube',
    videoId: 'yt_1',
    coverUrl: 'https://i.ytimg.com/vi/yt_1/hqdefault.jpg',
  };
  const qqTrackB: SourceVariant = {
    provider: 'qqmusic',
    providerTrackId: 'qq_2',
    title: 'Cruel Summer',
    artists: ['Taylor Swift'],
    playbackKind: 'direct',
    streamUrl: '/api/stream/qqmusic/qq_2',
  };

  const track1 = buildCanonicalTrack([qqTrackA]);
  const track2 = buildCanonicalTrack([qqTrackB]);

  const page1: UnifiedSearchResponse = {
    query: 'Taylor Swift',
    tracks: [track1, track2],
    rawVariantsCount: 2,
    providerStatus: {
      qqmusic: { ok: true, count: 2, ms: 120, hasMore: true },
    },
    elapsedMs: 130,
    page: 1,
    hasMore: true,
    nextCursors: { ytmusic: 'cursor_1' },
  };

  const ytTrackC: SourceVariant = {
    provider: 'ytmusic',
    providerTrackId: 'yt_3',
    title: 'Style',
    artists: ['Taylor Swift'],
    playbackKind: 'youtube',
    videoId: 'yt_3',
  };

  const page2: UnifiedSearchResponse = {
    query: 'Taylor Swift',
    tracks: [buildCanonicalTrack([qqTrackA, ytTrackA]), buildCanonicalTrack([ytTrackC])],
    rawVariantsCount: 2,
    providerStatus: {
      ytmusic: { ok: true, count: 2, ms: 90, hasMore: true, nextCursor: 'cursor_2' },
    },
    elapsedMs: 95,
    page: 2,
    hasMore: true,
    nextCursors: { ytmusic: 'cursor_2' },
  };

  const merged = mergeSearchPages(page1, page2);
  assert.equal(merged.page, 2);
  assert.equal(merged.hasMore, true);
  assert.deepEqual(merged.nextCursors, { ytmusic: 'cursor_2' });
  assert.equal(merged.rawVariantsCount, 4);
  assert.deepEqual(
    merged.tracks.map((t) => t.title),
    ['Fortnight', 'Cruel Summer', 'Style'],
  );
  assert.equal(merged.tracks[0].sources.length, 2);
  assert.equal(merged.tracks[0].primarySource, 'ytmusic');
  assert.equal(
    merged.tracks[0].coverUrl,
    'https://i.ytimg.com/vi/yt_1/hqdefault.jpg',
  );
  assert.equal(merged.providerStatus.qqmusic.count, 2);
  assert.equal(merged.providerStatus.ytmusic.count, 2);
});

test('unifiedSearch honors limitPerProvider up to 50', async () => {
  const db = new M3Database(':memory:');
  for (let i = 1; i <= 35; i += 1) {
    db.upsertLocalTrack({
      id: `loc_${i}`,
      filePath: `/music/track_${String(i).padStart(2, '0')}.flac`,
      title: `Track ${String(i).padStart(2, '0')}`,
      artists: ['Artist'],
      hasCover: false,
      mtimeMs: 1_700_000_000 + i,
    });
  }
  const registry = new ProviderRegistry(db);

  const page1 = await unifiedSearch(registry, db, 'Track', {
    providers: ['local'],
    limitPerProvider: 35,
  });
  assert.equal(page1.tracks.length, 35);
  assert.equal(page1.page, 1);
  assert.equal(page1.hasMore, false);

  const page2 = await unifiedSearch(registry, db, 'Track', {
    providers: ['local'],
    limitPerProvider: 35,
    page: 2,
  });
  assert.equal(page2.tracks.length, 0);
  assert.equal(page2.hasMore, false);
});

test('detectTrackVersion classifies live, instrumental, cover, remix, acoustic and skips Remastered', () => {
  assert.equal(detectTrackVersion('稻香 (Live)'), 'live');
  assert.equal(detectTrackVersion('七里香 (演唱会版)'), 'live');
  assert.equal(detectTrackVersion('晴天 (伴奏)'), 'instrumental');
  assert.equal(detectTrackVersion('Blinding Lights (Instrumental)'), 'instrumental');
  assert.equal(detectTrackVersion('夜曲 (翻唱)'), 'cover');
  assert.equal(detectTrackVersion('Summertime Sadness (Club Remix)'), 'remix');
  assert.equal(detectTrackVersion('Yellow (Acoustic Version)'), 'acoustic');
  assert.equal(detectTrackVersion('七里香 (Remastered 2022)'), undefined);
  assert.equal(detectTrackVersion('Bohemian Rhapsody (Official MV)'), undefined);
});

test('tracksMatch keeps studio original separate from live/instrumental/cover versions', () => {
  const studio = { title: '十年', artists: ['陈奕迅'], durationMs: 205_000 };
  const live = { title: '十年 (Live)', artists: ['陈奕迅'], durationMs: 215_000 };
  const inst = { title: '十年 (伴奏)', artists: ['陈奕迅'], durationMs: 205_000 };
  const cover = { title: '十年 (Cover)', artists: ['路人甲'], durationMs: 205_000 };

  assert.equal(tracksMatch(studio, live), false);
  assert.equal(tracksMatch(studio, inst), false);
  assert.equal(tracksMatch(studio, cover), false);

  const liveB = { title: '十年 (演唱会现场版)', artists: ['陳奕迅'], durationMs: 216_000 };
  assert.equal(tracksMatch(live, liveB), true);
});

test('clusterVariants handles token-order independence, RRF rank preservation, and unrequested version penalties', () => {
  const variants: SourceVariant[] = [
    {
      provider: 'qqmusic',
      providerTrackId: 'q_cover',
      title: '十年 (伴奏)',
      artists: ['陈奕迅'],
      playbackKind: 'direct',
    },
    {
      provider: 'qqmusic',
      providerTrackId: 'q_other',
      title: '十年人间',
      artists: ['老干妈'],
      playbackKind: 'direct',
    },
    {
      provider: 'qqmusic',
      providerTrackId: 'q_studio',
      title: '十年',
      artists: ['陈奕迅'],
      playbackKind: 'direct',
    },
  ];

  const ranked = clusterVariants(variants, '陈奕迅 十年');
  assert.equal(ranked.length, 3);
  assert.equal(ranked[0].title, '十年');
  assert.equal(ranked[0].artists[0], '陈奕迅');
  assert.equal(ranked[1].title, '十年 (伴奏)');
  assert.equal(ranked[1].versionTag, 'instrumental');
  assert.equal(ranked[2].title, '十年人间');
});

test('detectMusicUrl parses YouTube, Bilibili, QQ Music, NetEase, and Apple Music links', () => {
  assert.deepEqual(
    detectMusicUrl('https://music.youtube.com/watch?v=dQw4w9WgXcQ'),
    {
      provider: 'ytmusic',
      kind: 'track',
      id: 'dQw4w9WgXcQ',
      rawUrl: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
    },
  );
  assert.deepEqual(detectMusicUrl('https://youtu.be/U8E3j6y__BA'), {
    provider: 'ytmusic',
    kind: 'track',
    id: 'U8E3j6y__BA',
    rawUrl: 'https://youtu.be/U8E3j6y__BA',
  });
  assert.deepEqual(
    detectMusicUrl('https://www.bilibili.com/video/BV1xx411c7mD'),
    {
      provider: 'bilibili',
      kind: 'track',
      id: 'BV1xx411c7mD',
      rawUrl: 'https://www.bilibili.com/video/BV1xx411c7mD',
    },
  );
  assert.equal(detectMusicUrl('BV1xx411c7mD')?.provider, 'bilibili');
  assert.deepEqual(
    detectMusicUrl('https://y.qq.com/n/ryqq/songDetail/004Z8Ihr0JIu5s'),
    {
      provider: 'qqmusic',
      kind: 'track',
      id: '004Z8Ihr0JIu5s',
      rawUrl: 'https://y.qq.com/n/ryqq/songDetail/004Z8Ihr0JIu5s',
    },
  );
  assert.deepEqual(
    detectMusicUrl('https://music.163.com/#/song?id=186016'),
    {
      provider: 'netease',
      kind: 'track',
      id: '186016',
      rawUrl: 'https://music.163.com/#/song?id=186016',
    },
  );
  assert.deepEqual(
    detectMusicUrl('https://music.apple.com/tw/album/some-album/123456?i=789012'),
    {
      provider: 'apple',
      kind: 'track',
      id: '789012',
      storefront: 'tw',
      rawUrl: 'https://music.apple.com/tw/album/some-album/123456?i=789012',
    },
  );
  assert.equal(detectMusicUrl('周杰伦 七里香'), null);
});

test('looksLikeNaturalLanguageQuery detects conversational prompts but not song queries or URLs', () => {
  assert.equal(
    looksLikeNaturalLanguageQuery('适合深夜写代码听的后摇与轻电子'),
    true,
  );
  assert.equal(
    looksLikeNaturalLanguageQuery('recommend chill songs for night drive?'),
    true,
  );
  assert.equal(looksLikeNaturalLanguageQuery('周杰伦 七里香'), false);
  assert.equal(
    looksLikeNaturalLanguageQuery('https://music.youtube.com/watch?v=12345'),
    false,
  );
});

test('listLocalTracks supports multi-word unordered queries and Trad/Simp normalization', () => {
  const db = new M3Database(':memory:');
  db.upsertLocalTrack({
    id: 'loc_qilixiang',
    filePath: '/music/qilixiang.flac',
    title: '七里香',
    artists: ['周杰伦'],
    album: '七里香',
    hasCover: false,
    mtimeMs: 1_700_000_001,
  });

  const hits = db.listLocalTracks('周杰倫 七里香', 10);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'loc_qilixiang');
});

test('unifiedSearchStream emits init, incremental partial events, topMatchId, and caches results', async () => {
  const db = new M3Database(':memory:');
  db.upsertLocalTrack({
    id: 'loc_qingtian',
    filePath: '/music/qingtian.flac',
    title: '晴天',
    artists: ['周杰伦'],
    hasCover: false,
    mtimeMs: 1_700_000_010,
  });

  let remoteCallCount = 0;
  const mockRemote: MusicProvider = {
    manifest: {
      id: 'qqmusic',
      name: 'QQ音乐',
      shortName: 'QQ',
      category: 'cn',
      capabilities: ['search'],
      requiresConfig: false,
      defaultEnabled: true,
      accentColor: '#22c55e',
      description: 'mock',
      configSchema: [],
    },
    isConfigured: () => true,
    async search() {
      remoteCallCount += 1;
      await new Promise((r) => setTimeout(r, 20));
      return {
        items: [
          {
            provider: 'qqmusic',
            providerTrackId: 'qq_qt',
            title: '晴天',
            artists: ['周杰伦'],
            playbackKind: 'direct',
          },
        ],
        hasMore: false,
      };
    },
  };

  class MockRegistry extends ProviderRegistry {
    override getAllProviders(): MusicProvider[] {
      const local = super.getProvider('local')!;
      return [local, mockRemote];
    }
    override getResolvedState(provider: MusicProvider) {
      if (provider.manifest.id === 'qqmusic') {
        return { enabled: true, configured: true, config: {} };
      }
      return super.getResolvedState(provider);
    }
  }

  const registry = new MockRegistry(db);
  const events: SearchStreamEvent[] = [];

  const final1 = await unifiedSearchStream(
    registry,
    db,
    '晴天',
    { providers: ['local', 'qqmusic'] },
    (ev) => {
      events.push(ev);
    },
  );

  assert.equal(events[0]?.type, 'init');
  const partials = events.filter((e) => e.type === 'partial');
  assert.equal(partials.length, 2);
  assert.equal(events[events.length - 1]?.type, 'done');
  assert.equal(final1.tracks.length, 1);
  assert.equal(final1.tracks[0].sources.length, 2);
  assert.equal(final1.topMatchId, final1.tracks[0].canonicalId);
  assert.equal(remoteCallCount, 1);

  // Second call for remote provider only should hit cache without calling search() again
  const cachedRes = await unifiedSearch(registry, db, '晴天', {
    providers: ['qqmusic'],
  });
  assert.equal(remoteCallCount, 1);
  assert.equal(cachedRes.fromCache, true);
});

test('parseYtmEntitySearchResponse parses YTMusic artist, album, and playlist items with upgraded covers', () => {
  const artistPayload = {
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              navigationEndpoint: {
                                browseEndpoint: {
                                  browseId: 'UCL2MDNdwEtV6aYUgNjFQGZA',
                                  browseEndpointContextSupportedConfigs: {
                                    browseEndpointContextMusicConfig: {
                                      pageType: 'MUSIC_PAGE_TYPE_ARTIST',
                                    },
                                  },
                                },
                              },
                              flexColumns: [
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: '周杰倫' }] },
                                  },
                                },
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: '音乐人 • 每月听众：1180万' }] },
                                  },
                                },
                              ],
                              thumbnail: {
                                musicThumbnailRenderer: {
                                  thumbnail: {
                                    thumbnails: [
                                      {
                                        url: 'https://yt3.googleusercontent.com/abc=w120-h120-p-l90-rj',
                                      },
                                    ],
                                  },
                                },
                              },
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };

  const parsedArtist = parseYtmEntitySearchResponse(artistPayload, 'artist');
  assert.equal(parsedArtist.artists.length, 1);
  assert.equal(parsedArtist.artists[0].id, 'UCL2MDNdwEtV6aYUgNjFQGZA');
  assert.equal(parsedArtist.artists[0].name, '周杰倫');
  assert.equal(parsedArtist.artists[0].provider, 'ytmusic');
  assert.equal(
    parsedArtist.artists[0].coverUrl,
    'https://yt3.googleusercontent.com/abc=w400-h400-p-l90-rj',
  );

  const albumPayload = {
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              navigationEndpoint: {
                                browseEndpoint: {
                                  browseId: 'MPREb_ScDJHCiomAo',
                                  browseEndpointContextSupportedConfigs: {
                                    browseEndpointContextMusicConfig: {
                                      pageType: 'MUSIC_PAGE_TYPE_ALBUM',
                                    },
                                  },
                                },
                              },
                              flexColumns: [
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: '七里香' }] },
                                  },
                                },
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: '专辑 • 周杰倫 • 2004年' }] },
                                  },
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };

  const parsedAlbum = parseYtmEntitySearchResponse(albumPayload, 'album');
  assert.equal(parsedAlbum.albums.length, 1);
  assert.equal(parsedAlbum.albums[0].title, '七里香');
  assert.deepEqual(parsedAlbum.albums[0].artists, ['周杰倫']);
  assert.equal(parsedAlbum.albums[0].releaseDate, '2004');

  const playlistPayload = {
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              navigationEndpoint: {
                                browseEndpoint: {
                                  browseId: 'VLPLH7hGda8pqVd_G9cqDPBc8e60KZjMsEnj',
                                  browseEndpointContextSupportedConfigs: {
                                    browseEndpointContextMusicConfig: {
                                      pageType: 'MUSIC_PAGE_TYPE_PLAYLIST',
                                    },
                                  },
                                },
                              },
                              flexColumns: [
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: '周杰倫精選60首' }] },
                                  },
                                },
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: 'Steve L • 1401万次观看' }] },
                                  },
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };

  const parsedPlaylist = parseYtmEntitySearchResponse(playlistPayload, 'playlist');
  assert.equal(parsedPlaylist.playlists.length, 1);
  assert.equal(parsedPlaylist.playlists[0].creator, 'Steve L');
  assert.equal(
    parsedPlaylist.playlists[0].externalUrl,
    'https://music.youtube.com/playlist?list=PLH7hGda8pqVd_G9cqDPBc8e60KZjMsEnj',
  );
});

test('searchEntities falls back to local/enabled entity providers when non-entity provider is selected', async () => {
  const db = new M3Database(':memory:');
  db.upsertLocalTrack({
    id: 'loc_jay_1',
    filePath: '/music/qingtian.flac',
    title: '晴天',
    artists: ['周杰伦'],
    album: '叶惠美',
    hasCover: false,
    mtimeMs: 1_700_000_002,
  });

  class LocalOnlyFallbackRegistry extends ProviderRegistry {
    override getResolvedState(provider: MusicProvider) {
      if (provider.manifest.id === 'local') {
        return { enabled: true, configured: true, config: {} };
      }
      if (provider.manifest.id === 'bilibili') {
        return { enabled: true, configured: true, config: {} };
      }
      return { enabled: false, configured: false, config: {} };
    }
  }

  const registry = new LocalOnlyFallbackRegistry(db);
  const res = await searchEntities(registry, db, '周杰伦', 'artist', {
    providers: ['bilibili'],
    refresh: true,
  });

  assert.equal(res.artists?.length, 1);
  assert.equal(res.artists?.[0].name, '周杰伦');
  assert.equal(res.artists?.[0].provider, 'local');
});

test('normalizeLocalFolderPath expands home tildes, file URLs, and quotes', () => {
  assert.equal(
    normalizeLocalFolderPath(' "~/Music/Lossless/" '),
    path.join(os.homedir(), 'Music', 'Lossless'),
  );
  const folder = path.join(os.tmpdir(), '音乐 #1');
  assert.equal(normalizeLocalFolderPath(pathToFileURL(folder).href), folder);
  if (process.platform === 'win32') {
    assert.equal(normalizeLocalFolderPath('file:///D:/My%20Music'), 'D:\\My Music');
    assert.equal(normalizeLocalFolderPath('file://nas/share/music'), '\\\\nas\\share\\music');
  }
});

test('scanLocalFolders imports dummy files on metadata failure, follows symlinks, and protects tracks on unmounted dirs', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-local-scan-'));
  try {
    const musicDir = path.join(tmpRoot, 'music');
    const targetDir = path.join(tmpRoot, 'external');
    fs.mkdirSync(musicDir);
    fs.mkdirSync(targetDir);

    const file1 = path.join(musicDir, '周杰伦 - 晴天.flac');
    fs.writeFileSync(file1, 'not a real flac header');
    const file2 = path.join(targetDir, 'track_symlink.mp3');
    fs.writeFileSync(file2, 'dummy mp3');
    if (process.platform === 'win32') {
      // Directory junctions don't require the Windows symlink privilege.
      fs.symlinkSync(targetDir, path.join(musicDir, 'linked'), 'junction');
    } else {
      fs.symlinkSync(file2, path.join(musicDir, 'link_song.mp3'));
    }

    const missingDir = path.join(tmpRoot, 'unmounted_drive');

    const db = new M3Database(':memory:');
    const first = await scanLocalFolders(db, [musicDir, missingDir]);
    assert.equal(first.scanned, 2);
    assert.equal(first.addedOrUpdated, 2);
    assert.equal(first.missingFolders.length, 1);
    assert.equal(first.missingFolders[0].path, missingDir);

    const tracks = db.listLocalTracks(undefined, 20);
    assert.equal(tracks.length, 2);
    const jay = tracks.find((t) => t.title === '晴天');
    assert.ok(jay);
    assert.deepEqual(jay.artists, ['周杰伦']);

    // When all folders are inaccessible, existing DB tracks must not be wiped
    const second = await scanLocalFolders(db, [missingDir]);
    assert.equal(second.scanned, 0);
    assert.equal(second.removed, 0);
    assert.equal(second.missingFolders.length, 1);
    assert.equal(db.listLocalTracks(undefined, 20).length, 2);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
