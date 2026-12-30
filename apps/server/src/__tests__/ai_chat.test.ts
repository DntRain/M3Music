import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCanonicalTrack, type ProviderId } from '@m3/shared';
import {
  buildGeminiRequestBody,
  extractGeminiCandidateText,
  getPublicAiChatConfig,
  getStoredAiChatConfig,
  testAiChatConnection,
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
  assert.equal(initial.model, 'deepseek-flash');
  assert.equal(initial.baseUrl, 'https://api.deepseek.com');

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

test('PUT /api/ai/config preserves custom model IDs and routes chat to the selected endpoint', async () => {
  const db = new M3Database(':memory:');
  const registry = new ProviderRegistry(db);
  const api = createApiRouter(db, registry);

  const putRes = await api.request('http://localhost/ai/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      backend: 'openai-compat',
      model: 'vendor/music-chat',
      baseUrl: 'https://custom.example/v1',
      apiKey: 'mock-custom-key',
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
  assert.equal(saved.model, 'vendor/music-chat');
  assert.equal(saved.baseUrl, 'https://custom.example/v1');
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

  assert.equal(seenUrl, 'https://custom.example/v1/chat/completions');
  assert.equal(seenAuth, 'Bearer mock-custom-key');
  assert.equal(seenModel, 'vendor/music-chat');
  assert.equal(chatRes.backend, 'openai-compat');
  assert.equal(chatRes.model, 'vendor/music-chat');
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

test('runAiMusicChat resolves tracks from unstructured responses', async () => {
  const db = new M3Database(':memory:');
  saveAiChatConfig(db, { apiKey: 'mock-prose-key', model: 'music-chat', baseUrl: 'https://custom.example/v1' });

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
  assert.equal(res.model, 'music-chat');
  assert.equal(res.tracks.length, 2);
  assert.equal(res.tracks[0]?.title, '赵雷');
  assert.equal(res.tracks[0]?.artists[0], '南方姑娘');
  assert.equal(res.tracks[1]?.title, '李健');
  assert.equal(res.tracks[1]?.artists[0], '传奇');
  assert.equal(res.action?.type, 'suggest_playlist');

  db.close();
});


test('Provider switches retain separate keys by protocol and endpoint', async (t) => {
  const db = new M3Database(':memory:');
  t.after(() => db.close());
  const api = createApiRouter(db, new ProviderRegistry(db));
  const save = async (body: Record<string, unknown>) => {
    const response = await api.request('/ai/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.doesNotMatch(text, /mock-key|inactiveGateway/);
    return JSON.parse(text);
  };

  const deepSeek = { model: 'deepseek-flash', baseUrl: 'https://api.deepseek.com' };
  const other = { model: 'deepseek-flash', baseUrl: 'https://proxy.example/v1' };
  const flash = await save({ ...deepSeek, apiKey: 'mock-key-deepseek' });
  assert.equal(flash.apiKeyMasked, '••••••••');
  await save({ model: 'deepseek-v4-pro', apiKey: '••••••••' });
  assert.equal(getStoredAiChatConfig(db).apiKey, 'mock-key-deepseek');
  assert.equal((await save({ personaStyle: '简短' })).model, 'deepseek-v4-pro');
  const blank = await save(other);
  assert.equal(blank.baseUrl, other.baseUrl);
  assert.equal(blank.hasApiKey, false);
  assert.equal(blank.savedGateways[0].model, 'deepseek-v4-pro');
  await save({ apiKey: 'mock-key-proxy' });
  const gemini = await save({ backend: 'gemini-api', model: 'gemini-test', apiKey: 'mock-key-google' });
  assert.equal(gemini.backend, 'gemini-api');
  assert.equal(gemini.baseUrl, 'https://generativelanguage.googleapis.com/v1beta');
  await save({ ...deepSeek, backend: 'openai-compat' });
  assert.equal(getStoredAiChatConfig(db).apiKey, 'mock-key-deepseek');
  await save({ clearApiKey: true });
  await save(other);
  assert.equal(getStoredAiChatConfig(db).apiKey, 'mock-key-proxy');
  await save(deepSeek);
  assert.notEqual(getStoredAiChatConfig(db).source, 'db');
});

test('Legacy gateway credentials are never transferred to the default provider', (t) => {
  const db = new M3Database(':memory:');
  t.after(() => db.close());
  db.setAppSetting('ai_chat_config', {
    model: 'fast', baseUrl: 'http://127.0.0.1:3426/v1', apiKey: 'legacy-key', personaStyle: '简短',
  });
  const cfg = getStoredAiChatConfig(db);
  assert.equal(cfg.model, 'deepseek-flash');
  assert.equal(cfg.personaStyle, '简短');
  assert.notEqual(cfg.apiKey, 'legacy-key');
});

test('Configuration rejects unsafe endpoints and CLI selection through HTTP', async (t) => {
  const db = new M3Database(':memory:');
  t.after(() => db.close());
  const api = createApiRouter(db, new ProviderRegistry(db));
  for (const patch of [
    { baseUrl: '/' }, { backend: 'agy-cli' }, { model: '   ' }, { baseUrl: 'http://not-local.example' },
    { baseUrl: 'https://user:secret@api.example/v1' }, { baseUrl: 'https://api.example/v1?key=test' },
  ]) {
    const res = await api.request('/ai/config', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
    });
    assert.equal(res.status, 400);
  }
});

test('OpenAI and Gemini use the selected model and only their own credentials', async (t) => {
  const db = new M3Database(':memory:');
  t.after(() => db.close());
  saveAiChatConfig(db, {
    baseUrl: 'https://api.openai.com/v1', model: 'openai-test', apiKey: 'mock-openai',
  });
  const openai = await testAiChatConnection(db, {
    fetchImpl: async (url, init) => {
      assert.equal(String(url), 'https://api.openai.com/v1/chat/completions');
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer mock-openai');
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.model, 'openai-test');
      assert.equal(payload.max_completion_tokens, 64);
      assert.equal(payload.thinking, undefined);
      return Response.json({ choices: [{ message: { content: 'OK' } }] });
    },
  });
  assert.equal(openai.ok, true, openai.message);
  saveAiChatConfig(db, { backend: 'gemini-api', model: 'gemini-test', apiKey: 'mock-google' });
  const gemini = await testAiChatConnection(db, {
    fetchImpl: async (url, init) => {
      assert.equal(String(url), 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('x-goog-api-key'), 'mock-google');
      assert.equal(headers.has('Authorization'), false);
      return Response.json({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] });
    },
  });
  assert.equal(gemini.ok, true, gemini.message);
});

test('DeepSeek requests JSON for music chat and plain text for the connection check', async (t) => {
  const db = new M3Database(':memory:');
  t.after(() => db.close());
  saveAiChatConfig(db, { model: 'deepseek-flash', apiKey: 'mock-key' });
  const fetchImpl: typeof fetch = async (url, init) => {
    assert.equal(String(url), 'https://api.deepseek.com/chat/completions');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer mock-key');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, 'deepseek-flash');
    assert.deepEqual(body.thinking, { type: 'disabled' });
    const test = body.max_tokens === 64;
    assert.deepEqual(body.response_format, test ? undefined : { type: 'json_object' });
    const content = test ? 'OK' : JSON.stringify({ intent: 'chat', reply: '你好', queries: [] });
    return Response.json({ choices: [{ message: { content } }] });
  };
  assert.equal((await testAiChatConnection(db, { fetchImpl })).ok, true);
  const chat = await runAiMusicChat(new ProviderRegistry(db), db, { message: '你好' }, { fetchImpl });
  assert.equal(chat.reply, '你好');
  assert.equal(chat.intent, 'chat');
});

function completion(content: string | null, finish_reason = 'stop') {
  return Response.json({ choices: [{ finish_reason, message: { content } }] });
}

test('DeepSeek retries blank JSON mode once with the same conversation and deadline, then accepts prose', async (t) => {
  const db = new M3Database(':memory:');
  t.after(() => db.close());
  saveAiChatConfig(db, { apiKey: 'test-key' });
  const registry = new ProviderRegistry(db);
  const calls: RequestInit[] = [];
  const chat = await runAiMusicChat(registry, db, {
    message: '你还在吗',
    history: [{ role: 'user', text: '你好' }, { role: 'assistant', text: '你好呀' }],
  }, {
    fetchImpl: async (url, init) => {
      assert.equal(String(url), 'https://api.deepseek.com/chat/completions');
      calls.push(init!);
      return calls.length === 1 ? completion(' \n\t  ') : completion('我在。');
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].signal, calls[1].signal);
  const { response_format, ...original } = JSON.parse(String(calls[0].body));
  assert.deepEqual(response_format, { type: 'json_object' });
  assert.equal(original.messages.length, 4);
  assert.deepEqual(JSON.parse(String(calls[1].body)), original);
  assert.equal(chat.reply, '我在。');
  assert.equal(chat.intent, 'chat');
  assert.equal(chat.action, undefined);
});

test('DeepSeek discards empty plans before resolving playback and uses only the recovered action', async (t) => {
  const db = new M3Database(':memory:');
  t.after(() => db.close());
  saveAiChatConfig(db, { apiKey: 'test-key', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-v4-pro' });
  const stub = makeSearchStubProvider();
  assert.ok(stub.search);
  const search = t.mock.fn(stub.search);
  stub.search = search;
  const registry = {
    getAllProviders: () => [stub],
    getProvider: () => stub,
    getResolvedState: () => ({ enabled: true, configured: true, config: {} }),
  } as unknown as ProviderRegistry;
  let calls = 0;
  const result = await runAiMusicChat(registry, db, { message: '播放 Fresh Alternative' }, {
    fetchImpl: async () => completion(JSON.stringify(++calls === 1
      ? { reply: '   ', intent: 'play_now', queries: ['unwanted'] }
      : { reply: '好的。', intent: 'play_now', queries: ['Fresh Alternative'] })),
  });
  assert.equal(calls, 2);
  assert.equal(search.mock.callCount(), 1);
  assert.equal(search.mock.calls[0].arguments[0], 'Fresh Alternative');
  assert.equal(result.reply, '好的。');
  assert.deepEqual(result.action, { type: 'play_now', autoExecute: true });
});

test('DeepSeek stops after one retry for empty responses and never displays reasoning as an answer', async (t) => {
  const db = new M3Database(':memory:');
  t.after(() => db.close());
  saveAiChatConfig(db, { apiKey: 'test-key' });
  const registry = new ProviderRegistry(db);
  for (const respond of [
    () => completion(null),
    () => completion('{}'),
    () => completion('{"reply":"cut off', 'length'),
    () => new Response(''),
    () => Response.json({ choices: [] }),
    () => Response.json({ choices: [{ message: { reasoning_content: 'hidden' } }] }),
  ]) {
    let calls = 0;
    await assert.rejects(runAiMusicChat(registry, db, { message: '你好' }, {
      fetchImpl: async () => { calls++; return respond(); },
    }), /^Error: DeepSeek 自动重试后仍未返回有效回复，请稍后重试。$/);
    assert.equal(calls, 2);
  }
});

test('DeepSeek does not retry filtered, failed, canceled, or connection-test requests', async (t) => {
  const db = new M3Database(':memory:');
  t.after(() => db.close());
  saveAiChatConfig(db, { apiKey: 'test-key' });
  const registry = new ProviderRegistry(db);
  const controller = new AbortController();
  for (const respond of [
    () => completion(null, 'content_filter'),
    () => Response.json({ error: { message: 'upstream error' } }),
    () => new Response('test-key', { status: 401 }),
    () => new Response('', { status: 429 }),
    () => { controller.abort(); return completion(''); },
  ]) {
    let calls = 0;
    await assert.rejects(runAiMusicChat(registry, db, { message: '你好' }, {
      signal: controller.signal,
      fetchImpl: async () => { calls++; return respond(); },
    }), (e: Error) => !e.message.includes('test-key'));
    assert.equal(calls, 1);
  }

  let calls = 0;
  const fetchImpl = async () => { calls++; return completion(''); };
  const check = await testAiChatConnection(db, { fetchImpl });
  assert.equal(check.ok, false);
  assert.equal(calls, 1);
  saveAiChatConfig(db, { baseUrl: 'https://custom.example/v1', model: 'deepseek-flash', apiKey: 'other' });
  await assert.rejects(runAiMusicChat(registry, db, { message: '你好' }, { fetchImpl }), /空响应/);
  assert.equal(calls, 2);
});
