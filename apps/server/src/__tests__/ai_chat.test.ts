import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCanonicalTrack, type ProviderId } from '@m3/shared';
import {
  buildGeminiRequestBody,
  extractGeminiCandidateText,
  getPublicAiChatConfig,
  parseStructuredAiPlan,
  runAiMusicChat,
  saveAiChatConfig,
} from '../core/ai_chat.js';
import { createApiRouter } from '../routes/api.js';
import type { MusicProvider } from '../providers/base.js';
import { ProviderRegistry } from '../providers/registry.js';
import { M3Database } from '../storage/db.js';

function makeSearchStubProvider(): MusicProvider {
  return {
    manifest: {
      id: 'ytmusic',
      name: 'YouTube Music',
      shortName: 'YTM',
      category: 'global',
      capabilities: ['search', 'stream'],
      requiresConfig: false,
      defaultEnabled: true,
      accentColor: '#ff0000',
      description: 'Stub',
      configSchema: [],
    },
    isConfigured: () => true,
    async search(query) {
      if (query.includes('Current Song')) {
        return {
          items: [
            {
              provider: 'ytmusic',
              providerTrackId: 'yt_cur',
              title: 'Current Song',
              artists: ['Artist A'],
              playbackKind: 'youtube',
              videoId: 'yt_cur',
            },
            {
              provider: 'ytmusic',
              providerTrackId: 'yt_alt',
              title: 'Fresh Alternative',
              artists: ['Artist B'],
              playbackKind: 'youtube',
              videoId: 'yt_alt',
            },
          ],
          hasMore: false,
        };
      }
      return {
        items: [
          {
            provider: 'ytmusic',
            providerTrackId: `yt_${query}`,
            title: query.split(' ')[0] || query,
            artists: [query.split(' ')[1] || 'Indie Artist'],
            playbackKind: 'youtube',
            videoId: `yt_${query}`,
          },
        ],
        hasMore: false,
      };
    },
  };
}

test('M3Database app_settings + saveAiChatConfig redacts API keys and preserves masked values', () => {
  const db = new M3Database(':memory:');
  db.setAppSetting('ui_probe', { ok: true });
  assert.deepEqual(db.getAppSetting('ui_probe'), { ok: true });

  const initial = getPublicAiChatConfig(db);
  assert.equal(initial.backend, 'openai-compat');
  assert.equal(initial.model, 'fast');
  assert.equal(initial.baseUrl, 'http://127.0.0.1:3426/v1');

  const saved = saveAiChatConfig(db, {
    backend: 'gemini-api',
    model: 'gemini-4-hydrogen',
    thinkingLevel: 'high',
    apiKey: 'AIzaTestSecretKey123456',
  });
  assert.equal(saved.hasApiKey, true);
  assert.equal(saved.apiKeyMasked, '••••••••');
  assert.equal(saved.configured, true);
  assert.equal(saved.source, 'db');
  assert.equal(saved.thinkingLevel, 'high');
  assert.equal('apiKey' in saved, false);

  // Submitting the masked placeholder preserves existing stored API key
  const updated = saveAiChatConfig(db, {
    thinkingLevel: 'low',
    apiKey: '••••••••',
  });
  assert.equal(updated.hasApiKey, true);
  assert.equal(updated.thinkingLevel, 'low');

  const cleared = saveAiChatConfig(db, { clearApiKey: true });
  assert.equal(cleared.hasApiKey, false);

  assert.throws(
    () => saveAiChatConfig(db, { baseUrl: 'ftp://bad.example.com' }),
    /协议|HTTP/i,
  );
  db.close();
});

test('buildGeminiRequestBody builds valid gemini-4-hydrogen payload without legacy fields', () => {
  const body = buildGeminiRequestBody({
    systemPrompt: 'sys',
    contents: [
      { role: 'user', text: 'hi' },
      { role: 'model', text: 'hello' },
    ],
    model: 'gemini-4-hydrogen',
    thinkingLevel: 'high',
    structured: true,
  }) as {
    systemInstruction: { parts: Array<{ text: string }> };
    contents: Array<{ role: string; parts: Array<{ text: string }> }>;
    generationConfig: Record<string, unknown>;
  };

  assert.equal(body.systemInstruction.parts[0].text, 'sys');
  assert.deepEqual(body.contents, [
    { role: 'user', parts: [{ text: 'hi' }] },
    { role: 'model', parts: [{ text: 'hello' }] },
  ]);
  assert.deepEqual(body.generationConfig.thinkingConfig, {
    thinkingLevel: 'high',
  });
  assert.equal('thinkingBudget' in body.generationConfig, false);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.ok(body.generationConfig.responseSchema);
});

test('extractGeminiCandidateText skips thought parts and parseStructuredAiPlan handles JSON & plain text', () => {
  const text = extractGeminiCandidateText({
    candidates: [
      {
        content: {
          parts: [
            { text: 'internal reasoning...', thought: true },
            { text: '{"reply":"今晚试试这两首","intent":"recommend","queries":["Nights Frank Ocean"],"followUps":["再来点氛围感更强的"]}' },
          ],
        },
      },
    ],
  });
  assert.ok(text.startsWith('{'));

  const parsed = parseStructuredAiPlan(`\`\`\`json\n${text}\n\`\`\``);
  assert.equal(parsed.intent, 'recommend');
  assert.deepEqual(parsed.queries, ['Nights Frank Ocean']);
  assert.deepEqual(parsed.followUps, ['再来点氛围感更强的']);

  const fallback = parseStructuredAiPlan('纯文本回复，没有 JSON。');
  assert.equal(fallback.intent, 'chat');
  assert.equal(fallback.reply, '纯文本回复，没有 JSON。');
  assert.deepEqual(fallback.queries, []);
});

test('runAiMusicChat resolves recommend panels with autoExecute:false and play_now skipping active track', async () => {
  const db = new M3Database(':memory:');
  saveAiChatConfig(db, {
    backend: 'gemini-api',
    model: 'gemini-4-hydrogen',
    apiKey: 'AIzaMockKeyForUnitTest',
  });

  const stub = makeSearchStubProvider();
  const fakeRegistry = {
    getAllProviders: () => [stub],
    getProvider: (id: ProviderId) => (id === 'ytmusic' ? stub : undefined),
    getResolvedState: () => ({ enabled: true, configured: true, config: {} }),
  } as unknown as ProviderRegistry;

  // 1) Recommendation intent: resolves queries[] into CanonicalTrack[] with autoExecute: false
  const recRes = await runAiMusicChat(
    fakeRegistry,
    db,
    { message: '推荐适合深夜工作的氛围音乐' },
    {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        reply: '这两首很适合凌晨工作时铺底。',
                        intent: 'recommend',
                        queries: ['Midnight City M83', 'Intro Thexx'],
                        playlistName: '凌晨专注轻雾',
                        followUps: ['节奏更慢一点', '全换纯音乐'],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    },
  );

  assert.equal(recRes.intent, 'recommend');
  assert.equal(recRes.model, 'gemini-4-hydrogen');
  assert.equal(recRes.tracks.length, 2);
  assert.equal(recRes.action?.type, 'suggest_playlist');
  assert.equal(recRes.action?.autoExecute, false);
  assert.equal(recRes.action?.playlistName, '凌晨专注轻雾');

  // 2) Explicit play_now intent asking to switch away from currently playing song
  const activeTrack = buildCanonicalTrack([
    {
      provider: 'ytmusic',
      providerTrackId: 'yt_cur',
      title: 'Current Song',
      artists: ['Artist A'],
      playbackKind: 'youtube',
      videoId: 'yt_cur',
    },
  ]);

  const playRes = await runAiMusicChat(
    fakeRegistry,
    db,
    {
      message: '换一首播放',
      context: { activeTrack, isPlaying: true },
    },
    {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        reply: '换一首更有空气感的给你。',
                        intent: 'play_now',
                        queries: ['Current Song Artist A'],
                        followUps: [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    },
  );

  assert.equal(playRes.intent, 'play_now');
  assert.equal(playRes.action?.type, 'play_now');
  assert.equal(playRes.action?.autoExecute, true);
  assert.equal(playRes.tracks.length, 1);
  assert.equal(playRes.tracks[0].title, 'Fresh Alternative');

  db.close();
});

test('PUT /api/ai/config locks backend/model to fast and runAiMusicChat works with openai-compat gateway', async () => {
  const db = new M3Database(':memory:');
  const registry = new ProviderRegistry(db);
  const api = createApiRouter(db, registry);

  const putRes = await api.request('http://localhost/ai/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      backend: 'gemini-api',
      model: 'smart',
      baseUrl: 'http://127.0.0.1:3426/v1',
      apiKey: 'qk_mock_test_key',
    }),
  });
  assert.equal(putRes.status, 200);
  const saved = (await putRes.json()) as {
    backend: string;
    model: string;
    baseUrl: string;
    hasApiKey: boolean;
    configured: boolean;
  };
  assert.equal(saved.backend, 'openai-compat');
  assert.equal(saved.model, 'fast');
  assert.equal(saved.baseUrl, 'http://127.0.0.1:3426/v1');
  assert.equal(saved.hasApiKey, true);
  assert.equal(saved.configured, true);

  let seenAuth = '';
  let seenModel = '';
  let seenUrl = '';
  const stub = makeSearchStubProvider();
  const fakeRegistry = {
    getAllProviders: () => [stub],
    getProvider: (id: ProviderId) => (id === 'ytmusic' ? stub : undefined),
    getResolvedState: () => ({ enabled: true, configured: true, config: {} }),
  } as unknown as ProviderRegistry;

  const chatRes = await runAiMusicChat(
    fakeRegistry,
    db,
    { message: '推荐适合夜晚的歌' },
    {
      fetchImpl: (async (url, init) => {
        seenUrl = String(url);
        const headers = new Headers(init?.headers);
        seenAuth = headers.get('Authorization') || '';
        const parsed = JSON.parse(String(init?.body || '{}')) as { model?: string };
        seenModel = parsed.model || '';
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    reply: '试试这首《Midnight City》。',
                    intent: 'recommend',
                    queries: ['Midnight City M83'],
                    followUps: ['再推荐几首'],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    },
  );

  assert.equal(seenUrl, 'http://127.0.0.1:3426/v1/chat/completions');
  assert.equal(seenAuth, 'Bearer qk_mock_test_key');
  assert.equal(seenModel, 'fast');
  assert.equal(chatRes.backend, 'openai-compat');
  assert.equal(chatRes.model, 'fast');
  assert.equal(chatRes.tracks.length, 1);

  db.close();
});

test('parseStructuredAiPlan extracts track queries and infers intent from non-JSON prose lists', () => {
  const prose = [
    '为你挑了两首适合深夜听的安静华语歌：',
    '',
    '1. **赵雷《南方姑娘》**：温柔干净的民谣，非常适合夜深人静时单曲循环。',
    '2. **陈奕迅《葡萄成熟时》** - 深夜听很有质感，越听越有味道。',
    '- 《夜空中最亮的星》 - 逃跑计划：温柔又有力量',
    '- "Midnight City" - M83',
    '',
    '看你最近听了不少周蕙的《事到如今》，这几首会很合胃口。',
  ].join('\n');

  const recPlan = parseStructuredAiPlan(prose, '推荐两首适合深夜听的安静华语歌');
  assert.equal(recPlan.intent, 'recommend');
  assert.equal(recPlan.reply, prose);
  assert.deepEqual(recPlan.queries, [
    '赵雷 南方姑娘',
    '陈奕迅 葡萄成熟时',
    '夜空中最亮的星 逃跑计划',
    'Midnight City M83',
  ]);
  assert.ok(recPlan.followUps.length > 0);

  const playProse = [
    '好的，马上为你播放这首：',
    '1. **周杰伦《晴天》**：经典校园民谣风',
    '2. **周杰伦《七里香》**：也可以顺便听听',
  ].join('\n');
  const playPlan = parseStructuredAiPlan(playProse, '帮我播放周杰伦的《晴天》');
  assert.equal(playPlan.intent, 'play_now');
  assert.deepEqual(playPlan.queries, ['周杰伦 晴天']);
});

test('runAiMusicChat resolves tracks from awsquick-2api prose recommendations', async () => {
  const db = new M3Database(':memory:');
  saveAiChatConfig(db, { apiKey: 'qk_mock_prose_key' });

  const stub = makeSearchStubProvider();
  const fakeRegistry = {
    getAllProviders: () => [stub],
    getProvider: (id: ProviderId) => (id === 'ytmusic' ? stub : undefined),
    getResolvedState: () => ({ enabled: true, configured: true, config: {} }),
  } as unknown as ProviderRegistry;

  const proseReply = [
    '深夜适合听这两首安静的歌：',
    '1. **赵雷《南方姑娘》**：娓娓道来的温暖民谣。',
    '2. **李健《传奇》** - 细腻克制，很适合夜晚。',
  ].join('\n');

  const res = await runAiMusicChat(
    fakeRegistry,
    db,
    { message: '推荐两首适合深夜听的安静华语歌' },
    {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: proseReply } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    },
  );

  assert.equal(res.intent, 'recommend');
  assert.equal(res.backend, 'openai-compat');
  assert.equal(res.model, 'fast');
  assert.equal(res.tracks.length, 2);
  assert.equal(res.tracks[0]?.title, '赵雷');
  assert.equal(res.tracks[0]?.artists[0], '南方姑娘');
  assert.equal(res.tracks[1]?.title, '李健');
  assert.equal(res.tracks[1]?.artists[0], '传奇');
  assert.equal(res.action?.type, 'suggest_playlist');

  db.close();
});
