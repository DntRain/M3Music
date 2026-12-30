import { buildCanonicalTrack } from '@m3/shared';
import { z } from 'zod';
import { hasQQAuth, qqMusicProvider, qqPersonalKey, qqSkillSongs, requestQQSkill } from '../providers/qqmusic.js';
import type { ProviderRegistry } from '../providers/registry.js';

const song = z.object({
  songName: z.string().nullish(),
  singerName: z.string().nullish(),
});
const report = z.object({
  listenTime: z.number().nonnegative().nullish(),
  activeHour: z.number().min(0).max(23).nullish(),
  floatNumber: z.number().nullish(),
  songListen: song.array().nullish(),
  singerListen: song.array().nullish(),
  topSinger: song.array().nullish(),
  topSong: song.array().nullish(),
  consDays: z.object({ conDays: z.number().nullish() }).nullish(),
  preferHour: z.object({ preferHour: z.number().nullish() }).nullish(),
  newSongs: z.object({ newSongCount: z.number().nullish() }).nullish(),
  topGenre: z.object({ genre2Count: z.array(z.object({ name: z.string() })).nullish() }).nullish(),
});

export function formatReport(period: 'd' | 'w' | 'm', raw: unknown): string {
  const data = report.parse(raw);
  const label = { d: '今日', w: '本周', m: '月度' }[period];
  const lines: string[] = [];
  if (data.listenTime != null) {
    const minutes = Math.floor(data.listenTime / 60);
    const hours = Math.floor(minutes / 60);
    const duration = hours ? `${hours} 小时 ${minutes % 60} 分钟` : `${minutes} 分钟`;
    lines.push(`${period === 'w' ? '日均' : ''}听歌 ${duration}`);
  }
  if (period === 'w' && data.floatNumber != null) {
    const change = data.floatNumber * 100;
    lines.push(`较上周 ${change > 0 ? '+' : ''}${Number(change.toFixed(1))}%`);
  }
  const hour = data.activeHour ?? data.preferHour?.preferHour;
  if (hour != null) lines.push(`常听时段 · ${hour} 点`);
  const singers = (data.singerListen ?? data.topSinger ?? []).map(s => s.singerName).filter(Boolean);
  const songs = (data.songListen ?? data.topSong ?? []).filter(s => s.songName)
    .slice(0, 3).map(s => `《${s.songName}》${s.singerName || ''}`);
  if (singers.length) lines.push('常听歌手 · ' + singers.slice(0, 3).join('、'));
  if (songs.length) lines.push('常听歌曲 · ' + songs.join('、'));
  if (data.consDays?.conDays != null) lines.push(`连续听歌 ${data.consDays.conDays} 天`);
  if (data.newSongs?.newSongCount != null) lines.push(`新听了 ${data.newSongs.newSongCount} 首歌`);
  const genres = data.topGenre?.genre2Count?.map(g => g.name).filter(Boolean);
  if (genres?.length) lines.push('近半年偏好 · ' + genres.slice(0, 3).join('、'));
  return `**QQ音乐 · ${label}听歌报告**\n\n${lines.join('\n') || '暂无听歌记录。'}`;
}

// QQ returns SSE. Extract only visible text, without forwarding events or account metadata.
export function readInterpretation(body: string): string {
  const parts: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const value = line.slice(5).trimStart();
    if (value.trim() === '[DONE]') break;
    if (!value) continue;
    if (!value.startsWith('{') && !value.startsWith('"')) {
      parts.push(value);
      continue;
    }
    try {
      const event = JSON.parse(value);
      if (event?.error || Number(event?.ret ?? 0)) continue;
      const data = event?.data ?? event;
      const text = typeof data === 'string' ? data :
        data?.choices?.[0]?.delta?.content ?? data?.delta?.content ?? data?.content ?? data?.text ?? data?.answer;
      if (typeof text === 'string') parts.push(text);
    } catch { /* Ignore malformed events. */ }
  }
  const result = parts.join('').trim();
  if (!result) throw new Error('QQ音乐暂时没有返回解读，请稍后重试。');
  return result.slice(0, 4000);
}

export function qqInsights(registry: ProviderRegistry, fetchImpl: typeof fetch, signal?: AbortSignal) {
  const { config, enabled } = registry.getResolvedState(qqMusicProvider);
  const key = enabled && qqPersonalKey(config);
  async function call(path: Parameters<typeof requestQQSkill>[0], params: Record<string, unknown>) {
    if (!key) throw new Error('请在音源设置中启用 QQ音乐并配置个性化推荐密钥。');
    return requestQQSkill(path, params, key, fetchImpl, signal);
  }
  async function json(path: Parameters<typeof requestQQSkill>[0], params: Record<string, unknown>) {
    const response = await call(path, params);
    const data = await response.json().catch(() => null);
    if (!data || Number(data.ret ?? 0) || Number(data.sub_ret ?? 0)) {
      throw new Error('QQ音乐暂时无法提供这项数据。');
    }
    return data;
  }
  return {
    available: Boolean(key),
    async report(period: 'd' | 'w' | 'm') {
      const data = await json('/me/report', { timeKey: period, deviceList: [1, 2, 3] });
      return formatReport(period, data[{ d: 'dayData', w: 'weekData', m: 'monthData' }[period]] ?? {});
    },
    async playlists() {
      const data = await json('/discover/ai-playlists', { reqType: 'all' });
      const rows = z.array(z.object({
        dissId: z.union([z.number().int().positive().safe(), z.string().regex(/^\d{1,16}$/)]),
        dissName: z.string().trim().min(1),
      })).safeParse(data.playlists);
      if (!rows.success || !rows.data.length) throw new Error('QQ音乐暂时没有 AI 歌单。');
      return rows.data.slice(0, 20).map(row => ({ id: String(row.dissId), name: row.dissName.slice(0, 80) }));
    },
    async playlist(id: string, page: number) {
      const data = await json('/playlists/detail', { dissId: Number(id), page });
      if (!Array.isArray(data.trackList)) throw new Error('QQ音乐歌单暂时不可用。');
      const songs = await qqSkillSongs(data.trackList, hasQQAuth(config), fetchImpl, signal);
      return songs.map(item => buildCanonicalTrack([item]));
    },
    async interpret(query: string) {
      const res = await call('/assistant/ai_interpretation', { query });
      return readInterpretation(await res.text());
    },
  };
}
