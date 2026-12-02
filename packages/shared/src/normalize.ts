import type {
  CanonicalTrack,
  ProviderId,
  ProviderSearchStatus,
  SourceVariant,
  TrackVersionTag,
  UnifiedSearchResponse,
} from './types.js';

const TRAD_TO_SIMP: Record<string, string> = {
  倫: '伦',
  傑: '杰',
  師: '师',
  樂: '乐',
  愛: '爱',
  夢: '梦',
  風: '风',
  裡: '里',
  妳: '你',
  這: '这',
  為: '为',
  說: '说',
  時: '时',
  間: '间',
  點: '点',
  電: '电',
  國: '国',
  華: '华',
  語: '语',
  單: '单',
  專: '专',
  輯: '辑',
  歲: '岁',
  雲: '云',
  聽: '听',
  聲: '声',
  誰: '谁',
  讓: '让',
  離: '离',
  開: '开',
  還: '还',
  過: '过',
  來: '来',
  後: '后',
  見: '见',
  對: '对',
  錯: '错',
  無: '无',
  盡: '尽',
  紅: '红',
  藍: '蓝',
  黃: '黄',
  陳: '陈',
  張: '张',
  鄧: '邓',
  劉: '刘',
  謝: '谢',
  楊: '杨',
  許: '许',
  蘇: '苏',
  孫: '孙',
  韓: '韩',
  趙: '赵',
  飛: '飞',
  鳥: '鸟',
  淚: '泪',
  歌: '歌',
  夜: '夜',
  長: '长',
  門: '门',
  東: '东',
  車: '车',
  馬: '马',
  書: '书',
  寫: '写',
  畫: '画',
  動: '动',
  機: '机',
  會: '会',
  經: '经',
  邊: '边',
  萬: '万',
  千: '千',
  與: '与',
  心: '心',
  情: '情',
  天: '天',
  空: '空',
  舊: '旧',
  新: '新',
  憶: '忆',
  忘: '忘',
  戀: '恋',
  島: '岛',
  橋: '桥',
  燈: '灯',
  火: '火',
  星: '星',
  葉: '叶',
  樹: '树',
  花: '花',
  草: '草',
  詩: '诗',
  詞: '词',
  曲: '曲',
  奏: '奏',
  彈: '弹',
  唱: '唱',
  響: '响',
  靜: '静',
  默: '默',
  孤: '孤',
  獨: '独',
  雙: '双',
  影: '影',
  光: '光',
  陽: '阳',
  月: '月',
  亮: '亮',
  海: '海',
  浪: '浪',
  岸: '岸',
  船: '船',
  遠: '远',
  近: '近',
  高: '高',
  低: '低',
  深: '深',
  淺: '浅',
  濃: '浓',
  淡: '淡',
  甜: '甜',
  苦: '苦',
  笑: '笑',
  哭: '哭',
  問: '问',
  答: '答',
  等: '等',
  待: '待',
  追: '追',
  尋: '寻',
  找: '找',
  歸: '归',
  去: '去',
  留: '留',
  走: '走',
  停: '停',
  起: '起',
  落: '落',
  終: '终',
  始: '始',
  春: '春',
  夏: '夏',
  秋: '秋',
  冬: '冬',
  現: '现',
  場: '场',
  歲月: '岁月',
};

export function toSimplifiedQuick(input: string): string {
  let out = '';
  for (const ch of input) {
    out += TRAD_TO_SIMP[ch] ?? ch;
  }
  return out;
}

export function stripHtmlTags(input: string): string {
  return input.replace(/<[^>]+>/g, '');
}

export function normalizeTrackText(input: string): string {
  const cleaned = toSimplifiedQuick(stripHtmlTags(input))
    .normalize('NFKC')
    .toLowerCase()
    .replace(/【[^】]*】/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/《([^》]*)》/g, ' $1 ')
    .replace(
      /\((?:official[^)]*|music video[^)]*|mv[^)]*|lyrics?[^)]*|audio[^)]*|hd[^)]*|4k[^)]*|remaster(?:ed)?[^)]*|live[^)]*|unplugged[^)]*|acoustic[^)]*|instrumental[^)]*|inst\.?|karaoke[^)]*|off[\s-]*vocal[^)]*|cover[^)]*|remix[^)]*|feat\.?[^)]*|ft\.?[^)]*|explicit[^)]*|合作音乐人[^)]*|[^)]*(?:现场|演唱会)版?[^)]*|伴奏[^)]*|纯音乐版[^)]*|翻唱[^)]*|不插电[^)]*|混音版?[^)]*|钢琴版[^)]*|木吉他版[^)]*)\)/gi,
      ' ',
    )
    .replace(
      /\b(?:official video|official audio|music video|remastered|live|mv|4k|60fps|hi-res|feat\.?|ft\.?)\b/gi,
      ' ',
    )
    .replace(/[·•・\-–—_:：/\\|"'`~!?！？.,，。()（）]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned;
}

export function normalizeArtistList(artists: string[]): string[] {
  const out: string[] = [];
  for (const raw of artists) {
    const parts = raw.split(/[,/&、，]+|feat\.|ft\./i);
    for (const p of parts) {
      const norm = normalizeTrackText(p);
      if (norm && !out.includes(norm)) {
        out.push(norm);
      }
    }
  }
  return out;
}

export function detectTrackVersion(
  title: string,
  album?: string,
): TrackVersionTag | undefined {
  const rawTitle = stripHtmlTags(title).trim();
  if (
    /\b(?:instrumental|inst\.?|karaoke|off[\s-]*vocal|minus[\s-]*one)\b|伴奏|纯音乐版|消音版?/i.test(
      rawTitle,
    )
  ) {
    return 'instrumental';
  }
  if (/\b(?:cover|tribute)\b|翻唱/i.test(rawTitle)) {
    return 'cover';
  }
  if (
    /\b(?:remix|bootleg|mashup|club\s+mix|dj\s+ver(?:sion)?|sped\s*up|slowed(?:\s*\+\s*reverb)?|nightcore)\b|混音版?|电音版|DJ版/i.test(
      rawTitle,
    )
  ) {
    return 'remix';
  }
  if (/\b(?:live|unplugged|in\s+concert)\b|现场版?|演唱会版?/i.test(rawTitle)) {
    return 'live';
  }
  if (
    /\b(?:acoustic|piano\s+ver(?:sion)?|guitar\s+ver(?:sion)?)\b|不插电|钢琴版|木吉他版/i.test(
      rawTitle,
    )
  ) {
    return 'acoustic';
  }

  if (album) {
    const rawAlbum = stripHtmlTags(album).trim();
    if (
      /\((?:[^)]*\b(?:instrumental|karaoke|off[\s-]*vocal)\b[^)]*)\)|伴奏|纯音乐版/i.test(
        rawAlbum,
      )
    ) {
      return 'instrumental';
    }
    if (
      /\((?:[^)]*\b(?:live|unplugged)\b[^)]*)\)|\b(?:live\s+at|in\s+concert|unplugged)\b|现场版?|演唱会版?/i.test(
        rawAlbum,
      )
    ) {
      return 'live';
    }
    if (
      /\((?:[^)]*\bacoustic\b[^)]*)\)|不插电/i.test(rawAlbum)
    ) {
      return 'acoustic';
    }
  }

  return undefined;
}

export function tokenizeSearchQuery(query: string): string[] {
  const norm = normalizeTrackText(query);
  if (!norm) return [];
  return norm.split(/\s+/).filter(Boolean);
}

export interface DetectedMusicUrl {
  provider: ProviderId;
  kind: 'track' | 'album' | 'playlist';
  id: string;
  storefront?: string;
  rawUrl: string;
}

export function detectMusicUrl(input: string): DetectedMusicUrl | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Bare Bilibili BV id
  const bareBv = trimmed.match(/^(BV[0-9A-Za-z]{10})$/);
  if (bareBv) {
    return {
      provider: 'bilibili',
      kind: 'track',
      id: bareBv[1],
      rawUrl: `https://www.bilibili.com/video/${bareBv[1]}`,
    };
  }

  // Must look like a URL or known domain
  const withScheme =
    /^https?:\/\//i.test(trimmed)
      ? trimmed
      : /^(?:[\w-]+\.)?(?:youtube\.com|youtu\.be|bilibili\.com|y\.qq\.com|music\.163\.com|music\.apple\.com)\//i.test(
            trimmed,
          )
        ? `https://${trimmed}`
        : null;

  if (!withScheme) return null;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();

  // YouTube / YouTube Music
  if (
    host === 'youtu.be' ||
    host.endsWith('.youtu.be') ||
    host === 'youtube.com' ||
    host.endsWith('.youtube.com')
  ) {
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      const seg = url.pathname.split('/').filter(Boolean)[0];
      if (seg) {
        return {
          provider: 'ytmusic',
          kind: 'track',
          id: seg,
          rawUrl: trimmed,
        };
      }
    }
    const v = url.searchParams.get('v')?.trim();
    if (v) {
      return {
        provider: 'ytmusic',
        kind: 'track',
        id: v,
        rawUrl: trimmed,
      };
    }
    const shortsMatch = url.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{6,})/);
    if (shortsMatch) {
      return {
        provider: 'ytmusic',
        kind: 'track',
        id: shortsMatch[1],
        rawUrl: trimmed,
      };
    }
  }

  // Bilibili
  if (host === 'bilibili.com' || host.endsWith('.bilibili.com')) {
    const bvMatch = url.pathname.match(/\/video\/(BV[0-9A-Za-z]{10})/i);
    if (bvMatch) {
      return {
        provider: 'bilibili',
        kind: 'track',
        id: bvMatch[1],
        rawUrl: trimmed,
      };
    }
  }

  // QQ Music
  if (host === 'y.qq.com' || host.endsWith('.y.qq.com')) {
    const songMatch = url.pathname.match(/\/songDetail\/([0-9A-Za-z]+)/);
    if (songMatch) {
      return {
        provider: 'qqmusic',
        kind: 'track',
        id: songMatch[1],
        rawUrl: trimmed,
      };
    }
    const albumMatch = url.pathname.match(/\/albumDetail\/([0-9A-Za-z]+)/);
    if (albumMatch) {
      return {
        provider: 'qqmusic',
        kind: 'album',
        id: albumMatch[1],
        rawUrl: trimmed,
      };
    }
    const plMatch = url.pathname.match(/\/playlist\/(\d+)/);
    if (plMatch) {
      return {
        provider: 'qqmusic',
        kind: 'playlist',
        id: plMatch[1],
        rawUrl: trimmed,
      };
    }
    const songmid = url.searchParams.get('songmid')?.trim();
    if (songmid) {
      return {
        provider: 'qqmusic',
        kind: 'track',
        id: songmid,
        rawUrl: trimmed,
      };
    }
  }

  // NetEase Cloud Music (handles /#/song?id=..., /song?id=..., etc.)
  if (host === 'music.163.com' || host.endsWith('.music.163.com')) {
    const targetPath = url.hash.startsWith('#/') ? url.hash.slice(1) : `${url.pathname}${url.search}`;
    const qMatch = targetPath.match(/(song|album|playlist)\?[^#]*\bid=(\d+)/i);
    if (qMatch) {
      const k = qMatch[1].toLowerCase() as 'album' | 'playlist' | 'song';
      return {
        provider: 'netease',
        kind: k === 'song' ? 'track' : k,
        id: qMatch[2],
        rawUrl: trimmed,
      };
    }
  }

  // Apple Music
  if (host === 'music.apple.com') {
    const parts = url.pathname.split('/').filter(Boolean);
    const storefront =
      parts[0] && /^[a-z]{2}$/i.test(parts[0]) ? parts[0].toLowerCase() : 'us';
    const trackParam = url.searchParams.get('i')?.trim();
    if (parts.includes('album')) {
      const albumId = parts[parts.length - 1]?.trim();
      if (trackParam && /^\d+$/.test(trackParam)) {
        return {
          provider: 'apple',
          kind: 'track',
          id: trackParam,
          storefront,
          rawUrl: trimmed,
        };
      }
      if (albumId && /^\d+$/.test(albumId)) {
        return {
          provider: 'apple',
          kind: 'album',
          id: albumId,
          storefront,
          rawUrl: trimmed,
        };
      }
    }
    if (parts.includes('song')) {
      const songId = parts[parts.length - 1]?.trim();
      if (songId && /^\d+$/.test(songId)) {
        return {
          provider: 'apple',
          kind: 'track',
          id: songId,
          storefront,
          rawUrl: trimmed,
        };
      }
    }
  }

  return null;
}

export function looksLikeNaturalLanguageQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed || detectMusicUrl(trimmed)) return false;
  if (/[?？]$/.test(trimmed) && trimmed.length >= 6) return true;
  if (trimmed.length < 8) return false;
  return /(?:适合|推荐|类似|风格|歌单|深夜|雨天|写代码|学习|开车|心情|治愈|好听的|帮我找|想听点|有没有|曲风|氛围感|recommend|similar to|playlist|songs for|vibe|mood|chill music)/i.test(
    trimmed,
  );
}

export function makeCanonicalId(
  title: string,
  artists: string[],
  versionTag?: TrackVersionTag,
): string {
  const normTitle = normalizeTrackText(title) || 'untitled';
  const normArtists = normalizeArtistList(artists).sort().join('+') || 'unknown';
  const versionSuffix = versionTag ? `__${versionTag}` : '';
  const base = `${normTitle}__${normArtists}${versionSuffix}`;
  // Deterministic FNV-1a 64-bit style hex suffix + safe prefix
  let hash = 2166136261;
  for (let i = 0; i < base.length; i += 1) {
    hash ^= base.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const slug = normTitle
    .replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff]+/gi, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return `m3_${slug || 'track'}_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export interface MatchableTrack {
  title: string;
  artists: string[];
  album?: string;
  durationMs?: number;
  isrc?: string;
  versionTag?: TrackVersionTag;
}

export function tracksMatch(a: MatchableTrack, b: MatchableTrack): boolean {
  if (a.isrc && b.isrc && a.isrc.toUpperCase() === b.isrc.toUpperCase()) {
    return true;
  }

  const verA = a.versionTag ?? detectTrackVersion(a.title, a.album);
  const verB = b.versionTag ?? detectTrackVersion(b.title, b.album);
  if (verA !== verB) {
    return false;
  }

  const titleA = normalizeTrackText(a.title);
  const titleB = normalizeTrackText(b.title);
  if (!titleA || !titleB) return false;

  const artistsA = normalizeArtistList(a.artists);
  const artistsB = normalizeArtistList(b.artists);

  let titleMatches = titleA === titleB;
  if (!titleMatches && titleA.length >= 2 && titleB.length >= 2) {
    const contains = titleA.includes(titleB) || titleB.includes(titleA);
    if (contains) {
      const minLen = Math.min(titleA.length, titleB.length);
      const maxLen = Math.max(titleA.length, titleB.length);
      const longer = titleA.length >= titleB.length ? titleA : titleB;
      const otherArtists = titleA.length >= titleB.length ? artistsB : artistsA;
      const artistInLonger = otherArtists.some(
        (art) => art.length >= 2 && longer.includes(art),
      );
      if (minLen / maxLen >= 0.55 || artistInLonger) {
        titleMatches = true;
      }
    }
  }

  if (!titleMatches) return false;

  if (
    a.durationMs &&
    b.durationMs &&
    Math.abs(a.durationMs - b.durationMs) > 20_000
  ) {
    return false;
  }

  if (artistsA.length === 0 || artistsB.length === 0) {
    return titleA === titleB;
  }

  for (const aa of artistsA) {
    for (const bb of artistsB) {
      if (aa === bb || aa.includes(bb) || bb.includes(aa)) {
        return true;
      }
    }
  }

  // Fallback for video titles like "周杰伦《七里香》..." where uploader != artist
  const titleBlobA = normalizeTrackText(`${a.title} ${a.artists.join(' ')}`);
  const titleBlobB = normalizeTrackText(`${b.title} ${b.artists.join(' ')}`);
  const artistHitInBlob =
    artistsA.some((aa) => aa.length >= 2 && titleBlobB.includes(aa)) ||
    artistsB.some((bb) => bb.length >= 2 && titleBlobA.includes(bb));

  return artistHitInBlob;
}

export const PLAYBACK_PRIORITY: ProviderId[] = [
  'local',
  'subsonic',
  'ytmusic',
  'qqmusic',
  'apple',
  'netease',
  'deezer',
  'spotify',
  'bilibili',
  'lrclib',
  'musicbrainz',
  'lastfm',
];

export function pickPrimarySource(sources: SourceVariant[]): ProviderId {
  let best = sources[0]?.provider ?? 'qqmusic';
  let bestScore = -1;

  for (const s of sources) {
    const kindBonus =
      s.playbackKind === 'local'
        ? 500
        : s.playbackKind === 'direct'
          ? 400
          : s.playbackKind === 'musickit'
            ? 350
            : s.playbackKind === 'youtube'
              ? 300
              : s.playbackKind === 'preview'
                ? 200
                : 100;
    const idx = PLAYBACK_PRIORITY.indexOf(s.provider);
    const providerBonus = idx >= 0 ? PLAYBACK_PRIORITY.length - idx : 0;
    const score = kindBonus + providerBonus;
    if (score > bestScore) {
      bestScore = score;
      best = s.provider;
    }
  }
  return best;
}

export function buildCanonicalTrack(sources: SourceVariant[]): CanonicalTrack {
  const sorted = [...sources].sort((a, b) => {
    const idxA = PLAYBACK_PRIORITY.indexOf(a.provider);
    const idxB = PLAYBACK_PRIORITY.indexOf(b.provider);
    return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
  });

  // Prefer cleaner metadata from music platforms over video uploaders for display title/artists
  const metaPreferred =
    sorted.find(
      (s) =>
        s.provider === 'qqmusic' ||
        s.provider === 'apple' ||
        s.provider === 'netease' ||
        s.provider === 'ytmusic' ||
        s.provider === 'deezer' ||
        s.provider === 'local',
    ) ?? sorted[0];

  const coverUrl =
    sorted.find((s) => s.provider === 'apple' && s.coverUrl)?.coverUrl ??
    sorted.find((s) => s.provider === 'qqmusic' && s.coverUrl)?.coverUrl ??
    sorted.find((s) => s.provider === 'deezer' && s.coverUrl)?.coverUrl ??
    sorted.find((s) => Boolean(s.coverUrl))?.coverUrl;

  const durationMs =
    metaPreferred?.durationMs ??
    sorted.find((s) => typeof s.durationMs === 'number' && s.durationMs > 0)?.durationMs;

  const album =
    metaPreferred?.album ?? sorted.find((s) => Boolean(s.album))?.album;

  const isrc = sorted.find((s) => Boolean(s.isrc))?.isrc;

  const title = stripHtmlTags(metaPreferred?.title ?? 'Unknown Track');
  const artists =
    metaPreferred?.artists && metaPreferred.artists.length > 0
      ? metaPreferred.artists
      : ['Unknown Artist'];
  const versionTag =
    metaPreferred?.versionTag ??
    sorted.find((s) => Boolean(s.versionTag))?.versionTag ??
    detectTrackVersion(title, album);

  return {
    canonicalId: makeCanonicalId(title, artists, versionTag),
    title,
    artists,
    album,
    coverUrl,
    durationMs,
    isrc,
    ...(versionTag ? { versionTag } : {}),
    primarySource: pickPrimarySource(sorted),
    sources: sorted,
  };
}

export function mergeSearchPages(
  prev: UnifiedSearchResponse,
  next: UnifiedSearchResponse,
): UnifiedSearchResponse {
  const mergedTracks: CanonicalTrack[] = prev.tracks.map((t) => ({
    ...t,
    sources: [...t.sources],
  }));
  const byId = new Map<string, CanonicalTrack>(
    mergedTracks.map((t) => [t.canonicalId, t]),
  );

  for (const incoming of next.tracks) {
    let existing = byId.get(incoming.canonicalId);
    if (!existing) {
      existing = mergedTracks.find((m) => tracksMatch(m, incoming));
    }
    if (!existing) {
      const copy: CanonicalTrack = {
        ...incoming,
        sources: [...incoming.sources],
      };
      mergedTracks.push(copy);
      byId.set(copy.canonicalId, copy);
      continue;
    }

    for (const v of incoming.sources) {
      const seen = existing.sources.some(
        (s) =>
          s.provider === v.provider && s.providerTrackId === v.providerTrackId,
      );
      if (!seen) {
        existing.sources.push(v);
      }
    }
    existing.primarySource = pickPrimarySource(existing.sources);
    if (!existing.coverUrl && incoming.coverUrl) {
      existing.coverUrl = incoming.coverUrl;
    }
    if (!existing.album && incoming.album) {
      existing.album = incoming.album;
    }
    if (!existing.durationMs && incoming.durationMs) {
      existing.durationMs = incoming.durationMs;
    }
    if (!existing.isrc && incoming.isrc) {
      existing.isrc = incoming.isrc;
    }
  }

  const mergedStatus: Record<string, ProviderSearchStatus> = {
    ...prev.providerStatus,
  };
  for (const [id, st] of Object.entries(next.providerStatus)) {
    const old = mergedStatus[id];
    mergedStatus[id] = {
      ...st,
      count: (old?.count ?? 0) + st.count,
    };
  }

  return {
    query: next.query || prev.query,
    tracks: mergedTracks,
    rawVariantsCount: prev.rawVariantsCount + next.rawVariantsCount,
    providerStatus: mergedStatus,
    elapsedMs: next.elapsedMs,
    page: next.page,
    hasMore: next.hasMore,
    nextCursors: next.nextCursors,
  };
}
