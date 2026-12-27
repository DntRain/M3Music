import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProviderId, SourceVariant } from '@m3/shared';
import {
  buildFallbackSearchQuery,
  MIN_FALLBACK_SCORE,
  resolveFallbackSources,
  scoreFallbackCandidate,
} from '../core/fallback.js';
import { tracksMatch } from '@m3/shared';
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

test('buildFallbackSearchQuery strips noisy MV/4K tags and generic artist labels', () => {
  assert.equal(
    buildFallbackSearchQuery({
      title: '七里香 (Official MV) 【4K60FPS】',
      artists: ['周杰伦 - Topic'],
    }),
    '七里香 周杰伦',
  );
  assert.equal(
    buildFallbackSearchQuery({
      title: '周杰伦 - 晴天 [Hi-Res]',
      artists: ['Bilibili UP主'],
    }),
    '周杰伦 - 晴天',
  );
});

test('scoreFallbackCandidate prioritizes studio full-length exact matches over covers and 30s previews', () => {
  const req = {
    title: '七里香',
    artists: ['周杰伦'],
    durationMs: 299_000,
  };
  const studioFull: SourceVariant = {
    provider: 'bilibili',
    providerTrackId: 'BV1exact',
    title: '七里香',
    artists: ['周杰倫'],
    durationMs: 298_000,
    playbackKind: 'direct',
    streamUrl: '/api/stream/bilibili/BV1exact',
  };
  const coverFull: SourceVariant = {
    provider: 'bilibili',
    providerTrackId: 'BV1cover',
    title: '七里香 (吉他翻唱)',
    artists: ['某UP主'],
    durationMs: 298_000,
    playbackKind: 'direct',
    streamUrl: '/api/stream/bilibili/BV1cover',
  };
  const previewOnly: SourceVariant = {
    provider: 'deezer',
    providerTrackId: 'dz1',
    title: '七里香',
    artists: ['周杰伦'],
    durationMs: 299_000,
    playbackKind: 'preview',
    previewUrl: 'https://cdns-preview.dzcdn.net/1.mp3',
  };
  const externalOnly: SourceVariant = {
    provider: 'netease',
    providerTrackId: 'ncm1',
    title: '七里香',
    artists: ['周杰伦'],
    playbackKind: 'external',
  };

  const sStudio = scoreFallbackCandidate(req, studioFull);
  const sCover = scoreFallbackCandidate(req, coverFull);
  const sPreview = scoreFallbackCandidate(req, previewOnly);
  const sExternal = scoreFallbackCandidate(req, externalOnly);

  assert.ok(sStudio > sCover, `expected studio (${sStudio}) > cover (${sCover})`);
  assert.ok(
    sStudio > sPreview,
    `expected studio (${sStudio}) > preview (${sPreview})`,
  );
  assert.equal(sExternal, -1000);
});

test('resolveFallbackSources exits early once a fast provider returns a strong match without waiting on slow providers', async () => {
  const db = new M3Database(':memory:');
  try {
    let slowAborted = false;

    const fastBili = makeMockProvider('bilibili', {
      async search() {
        return [
          {
            provider: 'bilibili',
            providerTrackId: 'BV1fastmatch',
            title: '夜曲',
            artists: ['周杰伦'],
            durationMs: 226_000,
            playbackKind: 'direct',
            streamUrl: '/api/stream/bilibili/BV1fastmatch',
          },
        ];
      },
    });

    const slowYt = makeMockProvider('ytmusic', {
      async search(_q, _l, ctx) {
        return await new Promise<SourceVariant[]>((resolve, reject) => {
          const t = setTimeout(() => resolve([]), 5000);
          ctx.signal?.addEventListener('abort', () => {
            slowAborted = true;
            clearTimeout(t);
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      },
    });

    const registry = makeFakeRegistry([fastBili, slowYt]);
    const t0 = Date.now();
    const res = await resolveFallbackSources(
      registry,
      db,
      {
        title: '夜曲',
        artists: ['周杰伦'],
        durationMs: 226_000,
        excludeProviders: ['qqmusic'],
      },
      { timeoutMs: 3000, earlyExitGraceMs: 80 },
    );
    const elapsed = Date.now() - t0;

    assert.equal(res.bestVariant?.provider, 'bilibili');
    assert.equal(res.bestVariant?.providerTrackId, 'BV1fastmatch');
    assert.equal(slowAborted, true);
    assert.ok(elapsed < 1000, `expected fast early exit (<1000ms), got ${elapsed}ms`);

    // Second call should hit cache instantaneously
    const cachedRes = await resolveFallbackSources(registry, db, {
      title: '夜曲',
      artists: ['周杰伦'],
      durationMs: 226_000,
      excludeProviders: ['qqmusic'],
    });
    assert.equal(cachedRes.fromCache, true);
    assert.equal(cachedRes.bestVariant?.providerTrackId, 'BV1fastmatch');
  } finally {
    db.close();
  }
});

test('POST /api/tracks/resolve-fallback resolves matching local track instantly', async () => {
  const db = new M3Database(':memory:');
  try {
    db.upsertLocalTrack({
      id: 'loc_fb_1',
      filePath: '/music/稻香.flac',
      title: '稻香',
      artists: ['周杰伦'],
      durationMs: 223_000,
      hasCover: false,
      mtimeMs: 1,
    });
    const registry = new ProviderRegistry(db);
    const api = createApiRouter(db, registry);

    const res = await api.request('/tracks/resolve-fallback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '稻香',
        artists: ['周杰伦'],
        durationMs: 223_000,
        excludeProviders: ['ytmusic', 'bilibili', 'qqmusic', 'deezer', 'apple'],
      }),
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      bestVariant?: SourceVariant;
      variants: SourceVariant[];
    };
    assert.equal(json.bestVariant?.provider, 'local');
    assert.equal(json.bestVariant?.providerTrackId, 'loc_fb_1');
  } finally {
    db.close();
  }
});

test('scoreFallbackCandidate and tracksMatch reject wrong songs, covers, medleys, and boundary collisions while allowing verified cross-source uploads', () => {
  const qingtianReq = {
    title: '晴天',
    artists: ['周杰伦'],
    durationMs: 269_000,
  };

  // 1) Same artist, completely different song
  const wrongSongSameArtist: SourceVariant = {
    provider: 'bilibili',
    providerTrackId: 'BV_wrong1',
    title: '稻香',
    artists: ['周杰伦'],
    durationMs: 223_000,
    playbackKind: 'direct',
    streamUrl: '/api/stream/bilibili/BV_wrong1',
  };
  assert.ok(
    scoreFallbackCandidate(qingtianReq, wrongSongSameArtist) < MIN_FALLBACK_SCORE,
  );

  // 2) Prefix substring trap ("晴天" vs "晴天娃娃")
  const prefixTrap: SourceVariant = {
    provider: 'bilibili',
    providerTrackId: 'BV_wrong2',
    title: '周杰伦 晴天娃娃',
    artists: ['音乐搬运'],
    durationMs: 265_000,
    playbackKind: 'direct',
    streamUrl: '/api/stream/bilibili/BV_wrong2',
  };
  assert.ok(scoreFallbackCandidate(qingtianReq, prefixTrap) < MIN_FALLBACK_SCORE);
  assert.equal(tracksMatch(qingtianReq, prefixTrap), false);

  // 3) Compilation / medley / tutorial / AI cover on Bilibili
  const medley: SourceVariant = {
    provider: 'bilibili',
    providerTrackId: 'BV_medley',
    title: '【周杰伦】晴天 七里香 稻香 100首经典合集',
    artists: ['合集UP主'],
    durationMs: 270_000,
    playbackKind: 'direct',
    streamUrl: '/api/stream/bilibili/BV_medley',
  };
  assert.ok(scoreFallbackCandidate(qingtianReq, medley) < MIN_FALLBACK_SCORE);

  const tutorial: SourceVariant = {
    provider: 'bilibili',
    providerTrackId: 'BV_tut',
    title: '周杰伦 晴天 吉他教学',
    artists: ['吉他老师'],
    durationMs: 268_000,
    playbackKind: 'direct',
    streamUrl: '/api/stream/bilibili/BV_tut',
  };
  assert.ok(scoreFallbackCandidate(qingtianReq, tutorial) < MIN_FALLBACK_SCORE);

  // 4) Same title, wrong artist on Bilibili (no original singer mention)
  const wrongArtist: SourceVariant = {
    provider: 'bilibili',
    providerTrackId: 'BV_wrongart',
    title: '晴天',
    artists: ['某路人歌手'],
    durationMs: 269_000,
    playbackKind: 'direct',
    streamUrl: '/api/stream/bilibili/BV_wrongart',
  };
  assert.ok(
    scoreFallbackCandidate(qingtianReq, wrongArtist) < MIN_FALLBACK_SCORE,
  );

  // 5) ASCII word-boundary trap ("Love" vs "Lover", "Love Story" vs "Love Someone")
  assert.equal(
    tracksMatch(
      { title: 'Love', artists: ['Taylor Swift'], durationMs: 220_000 },
      { title: 'Lover', artists: ['Taylor Swift'], durationMs: 221_000 },
    ),
    false,
  );
  const partialOverlap: SourceVariant = {
    provider: 'bilibili',
    providerTrackId: 'BV_partial',
    title: 'Love Someone',
    artists: ['Lukas Graham'],
    durationMs: 235_000,
    playbackKind: 'direct',
    streamUrl: '/api/stream/bilibili/BV_partial',
  };
  assert.ok(
    scoreFallbackCandidate(
      { title: 'Love Story', artists: ['Taylor Swift'], durationMs: 235_000 },
      partialOverlap,
    ) < MIN_FALLBACK_SCORE,
  );

  // 6) Legitimate Bilibili bracketed upload with quality tags MUST still match
  const validBiliUpload: SourceVariant = {
    provider: 'bilibili',
    providerTrackId: 'BV_valid',
    title: '【周杰伦】晴天 高清无损完整版 动态歌词',
    artists: ['音乐搬运工'],
    durationMs: 274_000,
    playbackKind: 'direct',
    streamUrl: '/api/stream/bilibili/BV_valid',
  };
  assert.ok(
    scoreFallbackCandidate(qingtianReq, validBiliUpload) >= MIN_FALLBACK_SCORE,
  );
  assert.equal(tracksMatch(qingtianReq, validBiliUpload), true);

  // 7) Bilingual artist alias ("周杰伦" <-> "Jay Chou") MUST still match
  const aliasMatch: SourceVariant = {
    provider: 'ytmusic',
    providerTrackId: 'yt_jay',
    title: '晴天',
    artists: ['Jay Chou'],
    durationMs: 269_000,
    playbackKind: 'youtube',
    videoId: 'yt_jay',
  };
  assert.ok(
    scoreFallbackCandidate(qingtianReq, aliasMatch) >= MIN_FALLBACK_SCORE,
  );
});

test('cached matches respect edition, duration and currently enabled providers', async () => {
  const db = new M3Database(':memory:');
  try {
    const req = { title: 'Daybreak', artists: ['Test'], durationMs: 210_000 };
    const local = makeMockProvider('local', {
      async search() {
        return [{
          ...req, provider: 'local', providerTrackId: 'first',
          playbackKind: 'local', streamUrl: '/api/local/stream/first',
        }];
      },
    });
    const registry = makeFakeRegistry([local]);
    const first = await resolveFallbackSources(registry, db, req);
    assert.equal(first.bestVariant?.provider, 'local');
    const live = await resolveFallbackSources(registry, db, { ...req, versionTag: 'live' });
    assert.deepEqual(live.variants, []);
    const shorter = await resolveFallbackSources(registry, db, { ...req, durationMs: 110_000 });
    assert.deepEqual(shorter.variants, []);
    const disabled = await resolveFallbackSources(makeFakeRegistry([]), db, req);
    assert.deepEqual(disabled.variants, []);
  } finally {
    db.close();
  }
});
