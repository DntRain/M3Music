import assert from 'node:assert/strict';
import test from 'node:test';
import { runAiMusicChat, saveAiChatConfig } from '../core/ai_chat.js';
import { getRadioFeed } from '../core/radio.js';
import { getQQPersonalTracks } from '../core/qq_personal.js';
import { ProviderRegistry } from '../providers/registry.js';
import { createApiRouter } from '../routes/api.js';
import { M3Database } from '../storage/db.js';

const apiKey = 'test-secret';
function setup() {
  const db = new M3Database(':memory:');
  const registry = new ProviderRegistry(db);
  registry.updateConfig('qqmusic', true, { apiKey });
  return { db, registry };
}

function feeds() {
  const paths: string[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body));
    if (String(url) === 'https://u.y.qq.com/cgi-bin/musicu.fcg') {
      assert.equal(headers.has('Authorization'), false);
      assert.equal(headers.has('Cookie'), false);
      return Response.json({
        s0: { data: { track_info: {
          mid: body.s0.param.song_mid, name: 'Lead', interval: 220, album: { mid: 'album' },
          singer: [{ name: 'Artist' }],
        } } },
      });
    }
    assert.equal(new URL(String(url)).origin, 'https://a.y.qq.com');
    assert.equal(init?.redirect, 'error');
    assert.equal(headers.get('Authorization'), 'Bearer ' + apiKey);
    assert.deepEqual(body, { params: {}, comm: { skill_version: '0.0.5' } });
    paths.push(new URL(String(url)).pathname);
    return Response.json({ songlist: [
      { songMid: 'first', songName: 'Lead', playUrl: apiKey },
      { songMid: 'second', songName: 'Second', singerName: 'A / B', albumName: 'Album' },
      { songMid: 'invalid/id', songName: 'Invalid' },
      { songMid: 'first', songName: 'Lead' },
    ] });
  };
  return { paths, fetchImpl };
}

test('QQ personal feeds preserve order, strip secrets and separate playback login from the key', async (t) => {
  const { registry, db } = setup();
  t.after(() => db.close());
  const { paths, fetchImpl } = feeds();
  t.mock.method(globalThis, 'fetch', fetchImpl);
  const router = createApiRouter(db, registry);
  const state = registry.listPublicStates().find((s) => s.manifest.id === 'qqmusic')!;
  assert.equal(state.account?.hasPersonalRecommendations, true);
  assert.equal(state.config.apiKey, '••••••••');
  assert.equal((await router.request('/recommendations/qqmusic/other')).status, 400);
  const res = await router.request('/recommendations/qqmusic/daily');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('Cache-Control')!, /no-store/);
  const data = await res.json();
  assert.equal(JSON.stringify(data).includes(apiKey), false);
  assert.equal(data.tracks.length, 2);
  assert.equal(data.tracks[0].durationMs, 220000);
  assert.equal(data.tracks[0].sources[0].playbackKind, 'external');
  assert.deepEqual(data.tracks[1].artists, ['A', 'B']);
  assert.equal(data.tracks[1].album, 'Album');
  const chat = await (await router.request('/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: '看看每日推荐' }),
  })).json();
  assert.deepEqual(chat.tracks, data.tracks);
  assert.equal(chat.action?.autoExecute, false);
  assert.deepEqual(paths, ['/discover/daily-mix']);
  registry.updateConfig('qqmusic', true, { cookie: 'qm_keyst=fake' });
  const play = await runAiMusicChat(registry, db, { message: '播放QQ音乐每日推荐' });
  assert.equal(play.action?.type, 'play_now');
  assert.equal(play.tracks[0].sources[0].playbackKind, 'direct');
  assert.equal(paths.length, 2);
});

test('QQ Music radio shares concurrent requests and refreshes on explicit chat commands', async (t) => {
  const { registry, db } = setup();
  t.after(() => db.close());
  const { paths, fetchImpl } = feeds();
  const ask = (message: string) => runAiMusicChat(registry, db, { message }, { fetchImpl });
  const [first, second] = await Promise.all([ask('QQ Music For You'), ask('看看猜你喜欢')]);
  assert.deepEqual(first.tracks, second.tracks);
  assert.equal(first.action?.autoExecute, false);
  assert.deepEqual(paths, ['/discover/radio']);
  await ask('猜你喜欢换一批');
  assert.deepEqual(paths, ['/discover/radio', '/discover/radio']);
  registry.updateConfig('qqmusic', false, {});
  await assert.rejects(ask('播放猜你喜欢'), /启用/);
});

test('QQ recommendations discard raw errors, recover on retry and invalidate after key changes', async (t) => {
  const { registry, db } = setup();
  t.after(() => db.close());
  const failure = () => getQQPersonalTracks(registry, 'daily', {
    fetchImpl: async () => Response.json({ ret: 12, msg: apiKey, songlist: [] }),
  });
  await assert.rejects(failure(), (err: Error) => !err.message.includes(apiKey));
  assert.equal((await getQQPersonalTracks(registry, 'daily', feeds())).length, 2);
  registry.updateConfig('qqmusic', true, { apiKey: 'other-key' });
  await assert.rejects(failure(), /暂时无法/);
});

test('Aoko uses real QQ results for model-selected queue requests without sending the key to the LLM', async (t) => {
  const { registry, db } = setup();
  t.after(() => db.close());
  saveAiChatConfig(db, { apiKey: 'model-key' });
  const { fetchImpl, paths } = feeds();
  const result = await runAiMusicChat(registry, db, { message: '把今天 QQ 给我挑的歌都加到队列里' }, {
    fetchImpl: async (url, init) => {
      if (!String(url).endsWith('/chat/completions')) return fetchImpl(url, init);
      assert.ok(!JSON.stringify(init).includes(apiKey));
      const content = JSON.stringify({
        reply: 'invented', intent: 'add_to_queue', qqFeed: 'daily', queries: ['invented'],
      });
      return Response.json({ choices: [{ message: { content } }] });
    },
  });
  assert.equal(result.action?.type, 'add_to_queue');
  assert.equal(result.tracks.length, 2);
  assert.ok(!result.reply.includes('invented'));
  assert.deepEqual(paths, ['/discover/daily-mix']);
});

test('Aoko keeps previews silent on negated playback, and exact queue commands work offline from the LLM', async (t) => {
  const { registry, db } = setup();
  t.after(() => db.close());
  const { fetchImpl, paths } = feeds();
  const queued = await runAiMusicChat(registry, db, { message: '把每日推荐加入队列' }, { fetchImpl });
  assert.equal(queued.action?.type, 'add_to_queue');
  saveAiChatConfig(db, { apiKey: 'model-key' });
  const result = await runAiMusicChat(registry, db, { message: '先别播放，看看每日推荐' }, {
    fetchImpl: async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ reply: '播放', intent: 'play_now', qqFeed: 'daily' }),
    } }] }),
  });
  assert.equal(result.intent, 'recommend');
  assert.equal(result.action?.autoExecute, false);
  assert.deepEqual(paths, ['/discover/daily-mix']);
});

test('QQ taste radio requests fresh Skills batches instead of artist or style seeds and filters skips', async (t) => {
  const { registry, db } = setup();
  t.after(() => db.close());
  registry.updateConfig('qqmusic', true, { cookie: 'qm_keyst=fake' });
  const { paths, fetchImpl } = feeds();
  t.mock.method(globalThis, 'fetch', fetchImpl);
  const first = await getRadioFeed(registry, db, { source: 'qqmusic' });
  assert.equal(first.mode, 'taste');
  assert.equal(first.style, undefined);
  assert.equal(first.tracks.length, 2);
  assert.equal(first.tracks[0].reason, 'QQ音乐 · 猜你喜欢');
  db.saveTrack(first.tracks[1].track);
  db.addRadioDislike(first.tracks[0].track.canonicalId, 'Lead', ['Artist']);
  const next = await getRadioFeed(registry, db, { source: 'qqmusic', mode: 'taste' });
  assert.deepEqual(next.tracks.map(t => t.track.title), ['Second']);
  const excluded = await getRadioFeed(registry, db, {
    source: 'qqmusic', mode: 'taste', excludeIds: [first.tracks[1].track.canonicalId],
  });
  assert.equal(excluded.tracks.length, 0);
  assert.deepEqual(paths, Array(3).fill('/discover/radio'));
});

test('QQ style and artist roaming use paginated Skills search without sending playback cookies', async (t) => {
  const { registry, db } = setup();
  t.after(() => db.close());
  registry.updateConfig('qqmusic', true, { cookie: 'qm_keyst=fake' });
  const searches: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith('https://u.y.qq.com/')) return Response.json({});
    assert.equal(url, 'https://a.y.qq.com/discover/search');
    assert.equal(new Headers(init.headers).has('Cookie'), false);
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer ' + apiKey);
    const body = JSON.parse(String(init.body));
    searches.push(body.params);
    return Response.json({ songs: [
      { songMid: 'seed', songName: 'Start', singerName: 'Artist' },
      { songMid: 'next', songName: 'Other', singerName: 'Artist' },
    ], hasMore: body.params.page === 0 });
  });
  const seed = await getRadioFeed(registry, db, {
    source: 'qqmusic', mode: 'seed', seedTrack: { title: 'Start', artists: ['Artist'] },
  });
  assert.deepEqual(seed.tracks.map(t => t.track.title), ['Other']);
  const style = await getRadioFeed(registry, db, { source: 'qqmusic', mode: 'style', style: 'Jazz' });
  const next = await getRadioFeed(registry, db, {
    source: 'qqmusic', mode: 'style', style: 'Jazz', cursors: style.cursors,
  });
  assert.equal(next.cursors.qqmusic, undefined);
  assert.deepEqual(searches, [
    { keyword: 'Artist', page: 0, type: '0' },
    { keyword: 'Jazz', page: 0, type: '0' },
    { keyword: 'Jazz', page: 1, type: '0' },
  ]);
});
