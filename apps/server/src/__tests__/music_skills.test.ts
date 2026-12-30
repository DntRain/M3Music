import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { runAiMusicChat, saveAiChatConfig } from '../core/ai_chat.js';
import { createMusicTools } from '../core/music_tools.js';
import { formatReport, readInterpretation } from '../core/qq_insights.js';
import { ProviderRegistry } from '../providers/registry.js';
import { createApiRouter } from '../routes/api.js';
import { M3Database } from '../storage/db.js';

function setup(t: TestContext) {
  const db = new M3Database(':memory:');
  t.after(() => db.close());
  const registry = new ProviderRegistry(db);
  registry.updateConfig('qqmusic', true, { apiKey: 'test-qq-secret' });
  saveAiChatConfig(db, { apiKey: 'test-model-key' });
  return { db, registry };
}

function call(name: string, args: unknown, id = name) {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}
function tools(...calls: ReturnType<typeof call>[]) {
  return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: calls } }] });
}
function answer(intent = 'chat') {
  return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: 'OK', intent, queries: [] }) } }] });
}
const songs = [
  { songMid: 'first', songName: 'First', singerName: 'Artist', playUrl: 'private-stream' },
  { songMid: 'second', songName: 'Second', singerName: 'Artist' },
];

test('QQ AI playlists support multi-step selection and a blank final reply retry without replaying lookups', async t => {
  const { db, registry } = setup(t);
  const paths: string[] = [];
  let step = 0;
  const result = await runAiMusicChat(registry, db, { message: '播放QQ音乐AI歌单里最安静的两首' }, {
    fetchImpl: async (url, init) => {
      const path = new URL(String(url)).pathname;
      const body = JSON.parse(String(init?.body));
      if (!path.endsWith('/chat/completions')) {
        paths.push(path);
        if (path === '/discover/ai-playlists') return Response.json({ playlists: [{ dissId: 123, dissName: 'Morning' }] });
        if (path === '/playlists/detail') {
          assert.deepEqual(body.params, { dissId: 123, page: 0 });
          return Response.json({ trackList: songs });
        }
        return Response.json({});
      }
      assert.doesNotMatch(String(init?.body), /test-qq-secret|test-model-key|private-stream/);
      const prev = body.messages.at(-1);
      switch (++step) {
        case 1:
          assert.ok(body.tools.some((v: { function: { name: string } }) => v.function.name === 'qq_ai_playlists'));
          return tools(call('qq_ai_playlists', {}));
        case 2:
          assert.equal(prev.tool_call_id, 'qq_ai_playlists');
          assert.deepEqual(JSON.parse(prev.content), [{ id: '123', name: 'Morning' }]);
          return tools(call('qq_playlist_tracks', { id: '123' }));
        case 3:
          assert.equal(JSON.parse(prev.content)[1].ref, 't2');
          return tools(call('select_tracks', { refs: ['t2', 't1'] }));
        case 4:
          assert.equal(body.tools, undefined);
          assert.equal(JSON.parse(prev.content).selected, 2);
          return Response.json({ choices: [{ message: { content: ' ' } }] });
        default:
          assert.equal(body.response_format, undefined);
          return answer('play_now');
      }
    },
  });
  assert.deepEqual(paths, ['/discover/ai-playlists', '/playlists/detail', '/cgi-bin/musicu.fcg']);
  assert.equal(step, 5);
  assert.deepEqual(result.tracks.map(v => v.title), ['Second', 'First']);
  assert.deepEqual(result.skillsUsed, ['QQ音乐 AI 歌单', 'QQ音乐歌单详情', '选取歌曲']);
  assert.deepEqual(result.action, { type: 'play_now', autoExecute: true });
});

test('QQ shortcuts expose only report summaries and visible interpretation text', async t => {
  const { db, registry } = setup(t);
  const paths: string[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    paths.push(path);
    const { params } = JSON.parse(String(init?.body));
    if (path === '/me/report') {
      assert.equal(params.timeKey, 'w');
      return Response.json({ weekData: {
        listenTime: 3660, floatNumber: -0.125, songListen: [{ songName: 'First' }], city: 'private-city',
      } });
    }
    assert.deepEqual(params, { query: '分析我的QQ音乐听歌风格' });
    return new Response('data: {"content":"温柔"}\n\ndata: {"data":{"text":"清新"}}\n\ndata: [DONE]\n');
  };
  const week = await runAiMusicChat(registry, db, { message: 'QQ Music weekly listening report' }, { fetchImpl });
  assert.match(week.reply, /日均听歌 1 小时 1 分钟/);
  assert.match(week.reply, /-12.5%/);
  assert.match(week.reply, /First/);
  assert.doesNotMatch(week.reply, /private-city/);
  const profile = await runAiMusicChat(registry, db, { message: '分析我的QQ音乐听歌风格' }, { fetchImpl });
  assert.equal(profile.reply, '温柔清新');
  assert.deepEqual(paths, ['/me/report', '/assistant/ai_interpretation']);
  assert.throws(() => readInterpretation('data: {"error":"bad"}\n'), /没有返回/);
  assert.match(formatReport('m', { topSinger: [{ singerName: 'Artist' }] }), /Artist/);
});

test('unrequested history, taste analysis, malformed arguments and arbitrary playlists never reach a provider', async t => {
  const { db, registry } = setup(t);
  let count = 0;
  const session = createMusicTools(registry, db, { message: '推荐三首歌' }, async () => { count++; return Response.json({}); });
  const signal = new AbortController().signal;
  for (const [name, args] of [
    ['my_library', '{"source":"saved"}'], ['qq_interpret', '{}'], ['qq_report', '{"period":"d"}'],
    ['qq_playlist_tracks', '{"id":"999"}'], ['qq_feed', '{"kind":"daily","url":"bad"}'], ['qq_feed', '{'],
  ]) {
    assert.ok(JSON.parse(await session.execute(name, args, signal)).error);
  }
  await assert.rejects(session.execute('qq_feed', '{"kind":"daily"}', AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(count, 0);
  assert.equal(session.used.size, 0);
});

test('only the requested playback operation can run and invalid selections cannot play the fallback list', async t => {
  const { db, registry } = setup(t);
  for (const [message, intent, ref] of [
    ['我最近播放过什么', 'play_now', 't1'],
    ['把这首歌加入播放队列', 'play_now', 't1'],
    ['先不要播放，给我推荐几首', 'play_now', 't1'],
    ['播放第一首歌', 'add_to_queue', 't1'],
    ['播放第一首歌', 'play_now', 't999'],
  ]) {
    let step = 0;
    const result = await runAiMusicChat(registry, db, { message }, {
      fetchImpl: async url => {
        if (!String(url).endsWith('/chat/completions')) return Response.json({ songlist: songs });
        if (++step === 1) return tools(call('qq_feed', { kind: 'daily' }));
        if (step === 2) return tools(call('select_tracks', { refs: [ref] }));
        return answer(intent);
      },
    });
    assert.equal(result.intent, 'recommend');
    assert.equal(result.tracks.length, ref === 't999' ? 0 : 1);
    assert.ok(!result.action?.autoExecute);
  }
});

test('imported Markdown is previewable, explicit per request, removable and cannot authorize playback', async t => {
  const { db, registry } = setup(t);
  const api = createApiRouter(db, registry);
  const post = (markdown: string) => api.request('/ai/skills', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ markdown }),
  });
  const markdown = '---\nname: play\ndescription: Test\n---\nprivate-instruction 播放歌曲';
  assert.equal((await post('bad')).status, 400);
  assert.equal((await post(markdown)).status, 201);
  assert.equal((await post(markdown)).status, 400);
  assert.match(await (await api.request('/ai/skills')).text(), /private-instruction/);
  for (const message of ['/play 安静的歌曲', '你好']) {
    const active = message.startsWith('/');
    const result = await runAiMusicChat(registry, db, { message }, {
      fetchImpl: async (_url, init) => {
        assert.equal(String(init?.body).includes('private-instruction'), active);
        return answer('play_now');
      },
    });
    assert.deepEqual(result.skillsUsed, active ? ['/play'] : undefined);
    assert.equal(result.intent, 'recommend');
  }
  assert.deepEqual(await (await api.request('/ai/skills/play', { method: 'DELETE' })).json(), []);
  await assert.rejects(runAiMusicChat(registry, db, { message: '/play' }), /找不到这个技能/);
});

test('unsupported tools downgrade once and over-budget tool loops stop', async t => {
  const { db, registry } = setup(t);
  let attempts = 0;
  const result = await runAiMusicChat(registry, db, { message: '你好' }, {
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (++attempts === 1) return new Response('tools are unsupported', { status: 400 });
      assert.equal(body.tools, undefined);
      return answer();
    },
  });
  assert.equal(result.reply, 'OK');
  assert.equal(attempts, 2);
  let rounds = 0;
  await assert.rejects(runAiMusicChat(registry, db, { message: '你好' }, {
    fetchImpl: async () => tools(call('unknown', {}, String(++rounds))),
  }), /上限/);
  assert.equal(rounds, 4);
});
