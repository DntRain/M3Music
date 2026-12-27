import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseFile } from 'music-metadata';
import {
  mergeLyricLayers,
  type CanonicalTrack,
  type LocalTrackRecord,
  type LyricBundle,
  type SourceVariant,
} from '@m3/shared';
import type { M3Database } from '../storage/db.js';
import type {
  MusicProvider,
  ProviderRadioFeedResult,
  ProviderRadioOptions,
  ProviderRuntimeContext,
  ProviderSearchOptions,
  ProviderSearchPageResult,
} from './base.js';

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.flac',
  '.m4a',
  '.aac',
  '.ogg',
  '.oga',
  '.opus',
  '.wav',
  '.wma',
  '.aiff',
  '.aif',
  '.ape',
  '.wv',
  '.mka',
  '.webm',
  '.mp4',
]);

/**
 * Normalize a pasted/saved local folder path (handles quotes, file:// URIs, and ~/ expansion).
 */
export function normalizeLocalFolderPath(raw: string): string {
  let s = raw.trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    s = s.slice(1, -1).trim();
  }
  if (/^file:\/\//i.test(s)) {
    try {
      const parsed = new URL(s);
      s = decodeURIComponent(parsed.pathname);
    } catch {
      // Keep original string if URL parsing fails
    }
  }
  if (s === '~') {
    s = os.homedir();
  } else if (s.startsWith('~/') || s.startsWith('~\\')) {
    s = path.join(os.homedir(), s.slice(2));
  }
  return s ? path.resolve(s) : '';
}

export function getDefaultLocalFolders(): string[] {
  return [path.join(os.homedir(), 'Music')];
}

export function resolveConfiguredFolders(config: Record<string, unknown>): string[] {
  const raw = config.folders;
  const rawList = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/\r?\n/)
      : [];
  const seen = new Set<string>();
  const list: string[] = [];
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const norm = normalizeLocalFolderPath(item);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      list.push(norm);
    }
  }
  if (list.length > 0) return list;
  return getDefaultLocalFolders();
}

function makeLocalId(filePath: string): string {
  return (
    'loc_' +
    crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 16)
  );
}

async function collectAudioFiles(
  dir: string,
  acc: string[],
  visitedDirs: Set<string>,
): Promise<void> {
  let canonicalDir = dir;
  try {
    canonicalDir = await fs.realpath(dir);
  } catch {
    return;
  }
  if (visitedDirs.has(canonicalDir)) return;
  visitedDirs.add(canonicalDir);

  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    let isDir = entry.isDirectory();
    let isFile = entry.isFile();
    if (entry.isSymbolicLink()) {
      try {
        const st = await fs.stat(full);
        isDir = st.isDirectory();
        isFile = st.isFile();
      } catch {
        continue;
      }
    }
    if (isDir) {
      await collectAudioFiles(full, acc, visitedDirs);
    } else if (
      isFile &&
      AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
    ) {
      acc.push(full);
    }
  }
}

function parseFilenameFallback(filePath: string): {
  title: string;
  artists: string[];
} {
  const base = path.basename(filePath, path.extname(filePath)).trim();
  const dashIdx = base.indexOf(' - ');
  if (dashIdx > 0 && dashIdx < base.length - 3) {
    const artist = base.slice(0, dashIdx).trim();
    const title = base.slice(dashIdx + 3).trim();
    if (artist && title) {
      return { title, artists: [artist] };
    }
  }
  return { title: base || path.basename(filePath), artists: ['本地音频'] };
}

export interface LocalFolderScanIssue {
  path: string;
  reason: string;
}

export interface LocalFolderScanSummary {
  folders: string[];
  accessibleFolders: string[];
  missingFolders: LocalFolderScanIssue[];
  scanned: number;
  addedOrUpdated: number;
  removed: number;
}

function isPathInsideFolder(filePath: string, folderPath: string): boolean {
  const rel = path.relative(folderPath, filePath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export async function scanLocalFolders(
  db: M3Database,
  rawFolders: string[],
): Promise<LocalFolderScanSummary> {
  const folders: string[] = [];
  const seenFolders = new Set<string>();
  for (const raw of rawFolders) {
    const norm = normalizeLocalFolderPath(raw);
    if (norm && !seenFolders.has(norm)) {
      seenFolders.add(norm);
      folders.push(norm);
    }
  }

  const accessibleFolders: string[] = [];
  const missingFolders: LocalFolderScanIssue[] = [];
  const files: string[] = [];
  const visitedDirs = new Set<string>();

  for (const folder of folders) {
    try {
      const st = await fs.stat(folder);
      if (!st.isDirectory()) {
        missingFolders.push({ path: folder, reason: '路径不是文件夹' });
        continue;
      }
      accessibleFolders.push(folder);
      await collectAudioFiles(folder, files, visitedDirs);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const reason =
        code === 'ENOENT'
          ? '目录不存在或磁盘未挂载'
          : code === 'EACCES' || code === 'EPERM'
            ? '无读取权限'
            : err instanceof Error
              ? err.message
              : '无法访问目录';
      missingFolders.push({ path: folder, reason });
    }
  }

  const seen = new Set<string>();
  let updated = 0;

  for (const filePath of files) {
    seen.add(filePath);
    try {
      const stat = await fs.stat(filePath);
      const id = makeLocalId(filePath);
      const existing = db.getLocalTrackById(id);
      if (existing && existing.mtimeMs === Math.floor(stat.mtimeMs)) {
        continue;
      }

      const fallback = parseFilenameFallback(filePath);
      let meta: Awaited<ReturnType<typeof parseFile>> | null = null;
      try {
        meta = await parseFile(filePath, { duration: true });
      } catch {
        meta = null;
      }

      const title = meta?.common.title?.trim() || fallback.title;
      const artistsRaw =
        meta?.common.artists && meta.common.artists.length > 0
          ? meta.common.artists
          : meta?.common.artist
            ? [meta.common.artist]
            : fallback.artists;
      const album = meta?.common.album?.trim() || undefined;
      const durationMs = meta?.format.duration
        ? Math.round(meta.format.duration * 1000)
        : undefined;
      const bitrate = meta?.format.bitrate
        ? Math.round(meta.format.bitrate / 1000)
        : undefined;
      const sampleRate = meta?.format.sampleRate || undefined;
      const codec =
        meta?.format.codec ||
        path.extname(filePath).slice(1).toUpperCase() ||
        undefined;
      const hasCover = Boolean(
        meta?.common.picture && meta.common.picture.length > 0,
      );

      const candidateLrc = filePath.replace(/\.[^.]+$/, '.lrc');
      let lrcPath: string | undefined;
      try {
        await fs.access(candidateLrc);
        lrcPath = candidateLrc;
      } catch {
        lrcPath = undefined;
      }

      const record: LocalTrackRecord = {
        id,
        filePath,
        title,
        artists: artistsRaw,
        album,
        durationMs,
        bitrate,
        sampleRate,
        codec,
        hasCover,
        lrcPath,
        mtimeMs: Math.floor(stat.mtimeMs),
      };
      db.upsertLocalTrack(record);
      updated += 1;
    } catch {
      // Skip unreadable file stat
    }
  }

  let removed = 0;
  if (accessibleFolders.length > 0) {
    if (missingFolders.length > 0) {
      // Protect tracks located inside temporarily unmounted/missing folders
      const allExisting = db.listLocalTracks(undefined, 10000);
      for (const rec of allExisting) {
        if (
          missingFolders.some((m) => isPathInsideFolder(rec.filePath, m.path))
        ) {
          seen.add(rec.filePath);
        }
      }
    }
    removed = db.removeMissingLocalTracks(seen);
  }

  return {
    folders,
    accessibleFolders,
    missingFolders,
    scanned: files.length,
    addedOrUpdated: updated,
    removed,
  };
}

export function localRecordToVariant(record: LocalTrackRecord): SourceVariant {
  const parts: string[] = [];
  if (record.codec) parts.push(record.codec.toUpperCase());
  if (record.sampleRate) {
    parts.push(`${(record.sampleRate / 1000).toFixed(1)}kHz`);
  } else if (record.bitrate) {
    parts.push(`${record.bitrate}kbps`);
  }

  return {
    provider: 'local',
    providerTrackId: record.id,
    title: record.title,
    artists: record.artists,
    album: record.album,
    coverUrl: record.hasCover ? `/api/local/cover/${record.id}` : undefined,
    durationMs: record.durationMs,
    playbackKind: 'local',
    streamUrl: `/api/local/stream/${record.id}`,
    qualityLabel: parts.length > 0 ? parts.join(' ') : '本地无损/音频',
    extra: {
      filePath: record.filePath,
      hasLrc: Boolean(record.lrcPath),
    },
  };
}

export const localProvider: MusicProvider = {
  manifest: {
    id: 'local',
    name: '本地曲库',
    shortName: '本地',
    category: 'local',
    capabilities: ['search', 'stream', 'lyrics', 'library'],
    requiresConfig: false,
    defaultEnabled: true,
    accentColor: '#10b981',
    description:
      '扫描本地 FLAC / MP3 / M4A / WAV / OPUS 音频与同目录 .lrc 歌词文件，支持 HTTP Range 无损直出播放。',
    configSchema: [
      {
        key: 'folders',
        label: '本地扫描目录',
        type: 'stringList',
        placeholder: path.join(os.homedir(), 'Music'),
        helpText: '每行一个文件夹路径，默认扫描 ~/Music',
      },
    ],
  },

  isConfigured() {
    return true;
  },

  async search(
    query,
    limit,
    ctx,
    opts?: ProviderSearchOptions,
  ): Promise<ProviderSearchPageResult> {
    if ((opts?.page ?? 1) > 1) {
      return { items: [], hasMore: false };
    }
    const records = ctx.db.listLocalTracks(query, limit);
    return {
      items: records.map(localRecordToVariant),
      hasMore: false,
    };
  },

  async getRadioFeed(
    ctx: ProviderRuntimeContext,
    opts: ProviderRadioOptions,
  ): Promise<ProviderRadioFeedResult> {
    const limit = Math.min(Math.max(opts.limit, 1), 30);
    const exclude = opts.excludeProviderIds;

    let seedMatches: SourceVariant[] = [];
    if (opts.style?.trim()) {
      const matched = ctx.db
        .listLocalTracks(opts.style.trim(), limit)
        .filter((r) => !exclude?.has(r.id))
        .sort(() => Math.random() - 0.5)
        .map(localRecordToVariant);
      seedMatches = matched.slice(0, limit);
    } else if (opts.seedTrack) {
      const artist = opts.seedTrack.artists[0]?.trim();
      if (artist) {
        const matched = ctx.db
          .listLocalTracks(artist, limit)
          .filter(
            (r) =>
              r.id !== opts.seedTrack?.providerTrackId &&
              !exclude?.has(r.id),
          )
          .sort(() => Math.random() - 0.5)
          .map(localRecordToVariant);
        seedMatches = matched.slice(0, Math.ceil(limit / 2));
      }
    }

    const randomRecords = ctx.db.listRandomLocalTracks(limit, exclude);
    const seen = new Set(seedMatches.map((x) => x.providerTrackId));
    const merged: SourceVariant[] = [
      ...seedMatches,
      ...randomRecords
        .map(localRecordToVariant)
        .filter((x) => !seen.has(x.providerTrackId)),
    ];

    return {
      items: merged.slice(0, limit),
      reason: opts.style?.trim()
        ? `风格 · ${opts.style.trim()}`
        : seedMatches.length > 0
          ? '相似漫游'
          : '随机漫游',
    };
  },

  async getLyrics(
    _track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<LyricBundle[]> {
    if (!variant) return [];
    const record = ctx.db.getLocalTrackById(variant.providerTrackId);
    if (!record) return [];

    let rawLrc: string | undefined;
    if (record.lrcPath) {
      try {
        rawLrc = await fs.readFile(record.lrcPath, 'utf8');
      } catch {
        rawLrc = undefined;
      }
    }

    if (!rawLrc) {
      try {
        const meta = await parseFile(record.filePath, { duration: false });
        const embedded = meta.common.lyrics?.[0];
        if (embedded?.syncText && embedded.syncText.length > 0) {
          const lines = embedded.syncText.map((s) => ({
            timeMs: s.timestamp,
            text: s.text,
          }));
          return [
            {
              id: `local_${record.id}`,
              provider: 'local',
              providerLabel: '本地内嵌歌词',
              sourceTrackId: record.id,
              synced: true,
              offsetMs: 0,
              hasTranslation: false,
              hasRomaji: false,
              lines,
            },
          ];
        }
        if (embedded?.text) {
          rawLrc = embedded.text;
        }
      } catch {
        // ignore metadata read errors
      }
    }

    if (!rawLrc) return [];
    const merged = mergeLyricLayers(rawLrc);
    if (merged.lines.length === 0) return [];

    return [
      {
        id: `local_${record.id}`,
        provider: 'local',
        providerLabel: merged.synced ? '本地 .lrc' : '本地文本歌词',
        sourceTrackId: record.id,
        synced: merged.synced,
        offsetMs: merged.offsetMs,
        hasTranslation: merged.hasTranslation,
        hasRomaji: merged.hasRomaji,
        lines: merged.lines,
        rawOriginal: rawLrc,
      },
    ];
  },

  async healthCheck(ctx) {
    const folders = resolveConfiguredFolders(ctx.config);
    const missing: string[] = [];
    for (const folder of folders) {
      try {
        const st = await fs.stat(folder);
        if (!st.isDirectory()) missing.push(folder);
      } catch {
        missing.push(folder);
      }
    }
    const total = ctx.db.listLocalTracks(undefined, 1000).length;
    if (missing.length > 0) {
      return {
        ok: false,
        message: `目录不可访问或磁盘未挂载: ${missing.join(', ')}（已索引 ${total} 首）`,
      };
    }
    return {
      ok: true,
      message: `监控 ${folders.length} 个目录，已索引 ${total} 首本地曲目`,
    };
  },
};
