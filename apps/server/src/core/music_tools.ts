import { z } from 'zod/v4';
import type { AiChatRequest, CanonicalTrack } from '@m3/shared';
import type { ProviderRegistry } from '../providers/registry.js';
import type { M3Database } from '../storage/db.js';
import { getRecommendations, unifiedSearch } from './aggregator.js';
import { qqInsights } from './qq_insights.js';
import { getQQPersonalTracks } from './qq_personal.js';

function tool<T extends z.ZodObject>(
  name: string, label: string, description: string, params: T,
  run: (input: z.output<T>, signal: AbortSignal) => Promise<unknown>,
) {
  const { $schema, ...parameters } = z.toJSONSchema(params);
  return {
    label,
    spec: { type: 'function', function: { name, description, parameters } },
    execute(raw: unknown, signal: AbortSignal) {
      const args = params.safeParse(raw);
      if (!args.success) return { error: '参数不符合工具定义，请检查后再试。' };
      return run(args.data, signal);
    },
  };
}

export function createMusicTools(
  registry: ProviderRegistry, db: M3Database, req: AiChatRequest, fetchImpl: typeof fetch,
) {
  const qq = qqInsights(registry, fetchImpl);
  const used = new Set<string>();
  const pool = new Map<string, CanonicalTrack>();
  const results = new Map<string, string>();
  const lists = new Map<string, string>();
  let last: CanonicalTrack[] = [];
  let selected: CanonicalTrack[] | undefined;
  let selectionAttempted = false;

  // Only compact metadata and per-turn references cross the model boundary.
  function present(tracks: CanonicalTrack[]) {
    last = tracks.slice(0, 30);
    return last.map(t => {
      const ref = 't' + (pool.size + 1);
      pool.set(ref, t);
      return { ref, title: t.title.slice(0, 120), artists: t.artists.slice(0, 5).map(a => a.slice(0, 60)),
        provider: t.primarySource, durationMs: t.durationMs };
    });
  }

  function resolve(refs: string[]) {
    const tracks = new Map<string, CanonicalTrack>();
    for (const ref of refs) {
      const track = pool.get(ref);
      if (!track) return [];
      tracks.set(track.canonicalId, track);
    }
    return [...tracks.values()];
  }

  const tools = [
    tool('search_music', '跨平台搜索', '按歌名、歌手或关键词查找真实歌曲，每次输入一个搜索词。',
      z.strictObject({ query: z.string().trim().min(1).max(120) }), async ({ query }, signal) => {
        const res = await unifiedSearch(registry, db, query, {
          providers: req.context?.preferredProviders?.length ? req.context.preferredProviders : undefined,
          limitPerProvider: 5, timeoutMs: 6000, signal,
        });
        return present(res.tracks.slice(0, 8));
      }),
    tool('music_charts', '音乐榜单', '查询热门榜单或新歌榜。', z.strictObject({
      kind: z.enum(['hot', 'new']),
      provider: z.enum(['qqmusic', 'apple', 'ytmusic', 'netease', 'bilibili', 'deezer']).optional(),
    }), async ({ provider, kind }) => {
      const rec = await getRecommendations(registry, db, { providers: provider ? [provider] : undefined });
      const shelves = rec.shelves.filter(s => (!provider || s.provider === provider) &&
        /新歌|新曲|new releases|new music/i.test(s.title) === (kind === 'new'));
      return present(shelves.flatMap(s => s.tracks.slice(0, 8)));
    }),
    tool('select_tracks', '选取歌曲', '按顺序选取之前查询的歌曲，用于展示、播放或加入队列。只选择一次，不直接控制播放器。',
      z.strictObject({ refs: z.array(z.string().regex(/^t\d+$/)).min(1).max(30) }), async ({ refs }) => {
        const tracks = resolve(refs);
        if (!tracks.length) return { error: '仅可选用本轮查询返回的 ref。' };
        selected = tracks;
        return { selected: tracks.length };
      }),
  ];

  if (/收藏|最近听|最近播放|听歌记录|历史|听过|favorites?|recent|history/i.test(req.message)) {
    tools.push(tool('my_library', '本地听歌记录', '查询 Aoko 最近播放或收藏。', z.strictObject({
      source: z.enum(['history', 'saved']),
    }), async ({ source }) => present((source === 'saved' ? db.listSavedTracks() : db.listPlayHistory(20))
      .slice(0, 20).map(row => row.track))));
  }

  if (qq.available) {
    tools.push(
      tool('qq_feed', 'QQ音乐推荐', '读取 QQ 音乐每日推荐 daily 或猜你喜欢 radio。', z.strictObject({
        kind: z.enum(['daily', 'radio']), refresh: z.boolean().optional(),
      }), async ({ kind, refresh }) => present(await getQQPersonalTracks(registry, kind, { refresh, fetchImpl }))),
      tool('qq_ai_playlists', 'QQ音乐 AI 歌单', '查询用户的 QQ 音乐 AI 歌单列表。', z.strictObject({}), async (_, signal) => {
        const rows = await qqInsights(registry, fetchImpl, signal).playlists();
        for (const row of rows) lists.set(row.id, row.name);
        return rows;
      }),
      tool('qq_playlist_tracks', 'QQ音乐歌单详情', '获取本轮 AI 歌单列表中一张歌单的歌曲。page 从 0 开始。', z.strictObject({
        id: z.string().regex(/^\d{1,16}$/), page: z.number().int().min(0).max(9).optional(),
      }), async ({ id, page }, signal) => {
        if (!lists.has(id)) return { error: '请先调用 qq_ai_playlists，选择其中的 id。' };
        return present(await qqInsights(registry, fetchImpl, signal).playlist(id, page ?? 0));
      }),
    );
    if (/听歌|听了|听过|听得|报告|周报|月报|日报|品味|私藏|画像|listening|report/i.test(req.message)) {
      tools.push(tool('qq_report', 'QQ音乐听歌报告', '查看今日、本周或月度 QQ 音乐听歌报告。', z.strictObject({
        period: z.enum(['d','w','m']),
      }), async ({ period }, signal) => qqInsights(registry, fetchImpl, signal).report(period)));
    }
    if (wantsInterpretation(req.message)) {
      tools.push(tool('qq_interpret', 'QQ音乐偏好解读', '解读我的 QQ 音乐听歌偏好。仅发送本次用户问题。', z.strictObject({}),
        async (_, signal) => qqInsights(registry, fetchImpl, signal).interpret(req.message)));
    }
  }

  return {
    used,
    specs: tools.map(t => t.spec),
    get tracks() { return selected ?? last; },
    get selectionFailed() { return selectionAttempted && !selected; },
    async execute(name: string, args: string, signal: AbortSignal) {
      signal.throwIfAborted();
      const entry = tools.find(t => t.spec.function.name === name);
      if (!entry) return '{"error":"工具不可用"}';
      if (name === 'select_tracks') {
        if (selected) return '{"error":"本轮已选好歌曲。"}';
        selectionAttempted = true;
      }
      let parsed: unknown;
      try { parsed = JSON.parse(args); } catch { return '{"error":"参数必须是 JSON 对象"}'; }
      const key = name + ':' + JSON.stringify(parsed);
      const cached = results.get(key);
      if (cached) return cached;
      let output: string;
      try {
        const value = await entry.execute(parsed, signal);
        signal.throwIfAborted();
        output = JSON.stringify(value);
        if (!(value && typeof value === 'object' && 'error' in value)) used.add(entry.label);
      } catch {
        signal.throwIfAborted();
        output = '{"error":"本次查询失败，请勿编造结果。"}';
      }
      results.set(key, output);
      return output;
    },
  };
}

function wantsInterpretation(text: string) {
  return /分析|解读|画像|什么样的听众|analy[sz]e|profile/i.test(text) &&
    /听歌|听众|品味|音乐偏好|listening|music taste/i.test(text) &&
    !/不要|不用|别|don't|do not/i.test(text);
}

export async function quickQQInsight(registry: ProviderRegistry, req: AiChatRequest, fetchImpl: typeof fetch, signal?: AbortSignal) {
  const text = req.message.trim().replace(/[。！!？?]+$/, '');
  if (!/QQ\s*(?:音乐|music)/i.test(text)) return;
  const compact = text.replace(/\s/g, '').replace(/^(?:请|帮我|看看|查看)/, '').replace(/QQ音乐|QQMusic/ig, '');
  const qq = qqInsights(registry, fetchImpl, signal);
  const period = compact.match(/^(?:我的)?(今天|今日|本周|这周|本月|月度|daily|weekly|monthly)?(?:的)?(?:听歌报告|听了什么|listeningreport)$/i);
  if (period) {
    const key = /今天|今日|daily/i.test(period[1]) ? 'd' : /本周|这周|weekly/i.test(period[1]) ? 'w' : 'm';
    return { label: 'QQ音乐听歌报告', reply: await qq.report(key), followUps: ['QQ音乐今日听歌报告', 'QQ音乐本周听歌报告', 'QQ音乐月度听歌报告'] };
  }
  if (/^(?:我的)?AI歌单$|^AIplaylists$/i.test(compact)) {
    const entries = await qq.playlists();
    return { label: 'QQ音乐 AI 歌单', reply: '**QQ音乐 · AI 歌单**\n\n' + entries.map((e, i) => `${i+1}. ${e.name}`).join('\n'),
      followUps: entries.slice(0, 3).map(e => `查看QQ音乐AI歌单《${e.name}》`) };
  }
  const list = text.match(/^查看QQ音乐AI歌单《(.+)》$/);
  if (list) {
    const match = (await qq.playlists()).find(e => e.name === list[1]);
    if (!match) throw new Error('QQ音乐 AI 歌单已更新，请重新选择。');
    const tracks = await qq.playlist(match.id, 0);
    return { label: 'QQ音乐歌单详情', reply: `《${match.name}》 · ${tracks.length} 首`, tracks, followUps: [] };
  }
  if (wantsInterpretation(text) && /^(?:分析|解读)我的听歌(?:风格|偏好|画像)$|^analy[sz]emymusictaste$/i.test(compact)) {
    return { label: 'QQ音乐偏好解读', reply: await qq.interpret(text), followUps: ['QQ音乐月度听歌报告'] };
  }
}
