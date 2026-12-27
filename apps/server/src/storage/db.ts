import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  normalizeTrackText,
  tokenizeSearchQuery,
  type CanonicalTrack,
  type LocalTrackRecord,
  type Playlist,
  type PlaylistItem,
  type PlayHistoryEntry,
  type ProviderId,
} from '@m3/shared';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(MODULE_DIR, '..', '..', '..', '..');

export interface ProviderConfigRow {
  providerId: ProviderId;
  enabled: boolean;
  config: Record<string, unknown>;
  updatedAt: string;
}

export class M3Database {
  private readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolved =
      dbPath ??
      process.env.M3_DB_PATH ??
      path.resolve(DEFAULT_REPO_ROOT, 'data', 'm3.db');

    if (resolved !== ':memory:') {
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
    }

    this.db = new DatabaseSync(resolved);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS provider_configs (
        provider_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1,
        config_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saved_tracks (
        canonical_id TEXT PRIMARY KEY,
        track_json TEXT NOT NULL,
        saved_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playlists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playlist_items (
        id TEXT PRIMARY KEY,
        playlist_id TEXT NOT NULL,
        canonical_id TEXT NOT NULL,
        track_json TEXT NOT NULL,
        position INTEGER NOT NULL,
        added_at TEXT NOT NULL,
        FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS play_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical_id TEXT NOT NULL,
        title TEXT NOT NULL,
        artists_json TEXT NOT NULL,
        provider TEXT NOT NULL,
        cover_url TEXT,
        track_json TEXT NOT NULL,
        played_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_tracks (
        id TEXT PRIMARY KEY,
        file_path TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        artists_json TEXT NOT NULL,
        album TEXT,
        duration_ms INTEGER,
        bitrate INTEGER,
        sample_rate INTEGER,
        codec TEXT,
        has_cover INTEGER NOT NULL DEFAULT 0,
        lrc_path TEXT,
        mtime_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS response_cache (
        cache_key TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS radio_dislikes (
        canonical_id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        artists_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  // --- Provider Configs ---
  getProviderConfig(providerId: ProviderId): ProviderConfigRow | null {
    const row = this.db
      .prepare(
        'SELECT provider_id, enabled, config_json, updated_at FROM provider_configs WHERE provider_id = ?',
      )
      .get(providerId) as
      | {
          provider_id: string;
          enabled: number;
          config_json: string;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      providerId: row.provider_id as ProviderId,
      enabled: Boolean(row.enabled),
      config: JSON.parse(row.config_json) as Record<string, unknown>,
      updatedAt: row.updated_at,
    };
  }

  upsertProviderConfig(
    providerId: ProviderId,
    enabled: boolean,
    config: Record<string, unknown>,
  ): ProviderConfigRow {
    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO provider_configs (provider_id, enabled, config_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET
           enabled = excluded.enabled,
           config_json = excluded.config_json,
           updated_at = excluded.updated_at`,
      )
      .run(providerId, enabled ? 1 : 0, JSON.stringify(config), updatedAt);

    return { providerId, enabled, config, updatedAt };
  }

  // --- Saved Tracks ---
  listSavedTracks(): Array<{ track: CanonicalTrack; savedAt: string }> {
    const rows = this.db
      .prepare(
        'SELECT track_json, saved_at FROM saved_tracks ORDER BY saved_at DESC',
      )
      .all() as Array<{ track_json: string; saved_at: string }>;

    return rows.map((r) => ({
      track: JSON.parse(r.track_json) as CanonicalTrack,
      savedAt: r.saved_at,
    }));
  }

  saveTrack(track: CanonicalTrack): { track: CanonicalTrack; savedAt: string } {
    const savedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO saved_tracks (canonical_id, track_json, saved_at)
         VALUES (?, ?, ?)
         ON CONFLICT(canonical_id) DO UPDATE SET
           track_json = excluded.track_json,
           saved_at = excluded.saved_at`,
      )
      .run(track.canonicalId, JSON.stringify(track), savedAt);
    return { track, savedAt };
  }

  deleteSavedTrack(canonicalId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM saved_tracks WHERE canonical_id = ?')
      .run(canonicalId);
    return Number(res.changes) > 0;
  }

  // --- Playlists ---
  listPlaylists(includeItems = false): Playlist[] {
    const rows = this.db
      .prepare(
        `SELECT p.id, p.name, p.description, p.created_at, p.updated_at,
                COUNT(pi.id) AS item_count
         FROM playlists p
         LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
         GROUP BY p.id
         ORDER BY p.updated_at DESC`,
      )
      .all() as Array<{
      id: string;
      name: string;
      description: string;
      created_at: string;
      updated_at: string;
      item_count: number;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      itemCount: Number(r.item_count),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      items: includeItems ? this.listPlaylistItems(r.id) : undefined,
    }));
  }

  getPlaylist(id: string): Playlist | null {
    const row = this.db
      .prepare(
        'SELECT id, name, description, created_at, updated_at FROM playlists WHERE id = ?',
      )
      .get(id) as
      | {
          id: string;
          name: string;
          description: string;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    const items = this.listPlaylistItems(row.id);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      itemCount: items.length,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      items,
    };
  }

  listPlaylistItems(playlistId: string): PlaylistItem[] {
    const rows = this.db
      .prepare(
        `SELECT id, playlist_id, canonical_id, track_json, position, added_at
         FROM playlist_items
         WHERE playlist_id = ?
         ORDER BY position ASC, added_at ASC`,
      )
      .all(playlistId) as Array<{
      id: string;
      playlist_id: string;
      canonical_id: string;
      track_json: string;
      position: number;
      added_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      playlistId: r.playlist_id,
      canonicalId: r.canonical_id,
      track: JSON.parse(r.track_json) as CanonicalTrack,
      position: Number(r.position),
      addedAt: r.added_at,
    }));
  }

  createPlaylist(name: string, description = ''): Playlist {
    const now = new Date().toISOString();
    const id = `pl_${randomUUID().slice(0, 12)}`;
    this.db
      .prepare(
        'INSERT INTO playlists (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, name.trim(), description.trim(), now, now);

    return {
      id,
      name: name.trim(),
      description: description.trim(),
      itemCount: 0,
      createdAt: now,
      updatedAt: now,
      items: [],
    };
  }

  updatePlaylist(
    id: string,
    patch: { name?: string; description?: string },
  ): Playlist | null {
    const existing = this.getPlaylist(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
    const nextDesc =
      patch.description !== undefined
        ? patch.description.trim()
        : existing.description;

    this.db
      .prepare(
        'UPDATE playlists SET name = ?, description = ?, updated_at = ? WHERE id = ?',
      )
      .run(nextName, nextDesc, now, id);

    return this.getPlaylist(id);
  }

  deletePlaylist(id: string): boolean {
    const res = this.db.prepare('DELETE FROM playlists WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  addPlaylistItem(playlistId: string, track: CanonicalTrack): PlaylistItem | null {
    const playlist = this.getPlaylist(playlistId);
    if (!playlist) return null;

    const maxRow = this.db
      .prepare(
        'SELECT COALESCE(MAX(position), -1) AS max_pos FROM playlist_items WHERE playlist_id = ?',
      )
      .get(playlistId) as { max_pos: number };
    const nextPos = Number(maxRow.max_pos) + 1;
    const id = `pli_${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO playlist_items (id, playlist_id, canonical_id, track_json, position, added_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, playlistId, track.canonicalId, JSON.stringify(track), nextPos, now);

    this.db
      .prepare('UPDATE playlists SET updated_at = ? WHERE id = ?')
      .run(now, playlistId);

    return {
      id,
      playlistId,
      canonicalId: track.canonicalId,
      track,
      position: nextPos,
      addedAt: now,
    };
  }

  addPlaylistItemsBatch(playlistId: string, tracks: CanonicalTrack[]): number {
    const playlist = this.getPlaylist(playlistId);
    if (!playlist) return -1;
    if (tracks.length === 0) return 0;

    const maxRow = this.db
      .prepare(
        'SELECT COALESCE(MAX(position), -1) AS max_pos FROM playlist_items WHERE playlist_id = ?',
      )
      .get(playlistId) as { max_pos: number };
    const startPos = Number(maxRow.max_pos) + 1;
    const now = new Date().toISOString();
    const insertStmt = this.db.prepare(
      `INSERT INTO playlist_items (id, playlist_id, canonical_id, track_json, position, added_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    this.db.exec('BEGIN');
    try {
      for (let i = 0; i < tracks.length; i += 1) {
        const track = tracks[i];
        insertStmt.run(
          `pli_${randomUUID().slice(0, 12)}`,
          playlistId,
          track.canonicalId,
          JSON.stringify(track),
          startPos + i,
          now,
        );
      }
      this.db
        .prepare('UPDATE playlists SET updated_at = ? WHERE id = ?')
        .run(now, playlistId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return tracks.length;
  }

  removePlaylistItem(playlistId: string, itemId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM playlist_items WHERE playlist_id = ? AND id = ?')
      .run(playlistId, itemId);
    if (Number(res.changes) > 0) {
      this.db
        .prepare('UPDATE playlists SET updated_at = ? WHERE id = ?')
        .run(new Date().toISOString(), playlistId);
      return true;
    }
    return false;
  }

  // --- Play History ---
  recordPlayHistory(
    track: CanonicalTrack,
    provider: ProviderId,
  ): PlayHistoryEntry {
    const playedAt = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO play_history (canonical_id, title, artists_json, provider, cover_url, track_json, played_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        track.canonicalId,
        track.title,
        JSON.stringify(track.artists),
        provider,
        track.coverUrl ?? null,
        JSON.stringify(track),
        playedAt,
      );

    return {
      id: Number(res.lastInsertRowid),
      canonicalId: track.canonicalId,
      title: track.title,
      artists: track.artists,
      provider,
      coverUrl: track.coverUrl,
      track,
      playedAt,
    };
  }

  listPlayHistory(limit = 50): PlayHistoryEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, canonical_id, title, artists_json, provider, cover_url, track_json, played_at
         FROM play_history
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(limit) as Array<{
      id: number;
      canonical_id: string;
      title: string;
      artists_json: string;
      provider: string;
      cover_url: string | null;
      track_json: string;
      played_at: string;
    }>;

    return rows.map((r) => ({
      id: Number(r.id),
      canonicalId: r.canonical_id,
      title: r.title,
      artists: JSON.parse(r.artists_json) as string[],
      provider: r.provider as ProviderId,
      coverUrl: r.cover_url ?? undefined,
      track: JSON.parse(r.track_json) as CanonicalTrack,
      playedAt: r.played_at,
    }));
  }

  // --- Local Tracks ---
  upsertLocalTrack(record: LocalTrackRecord): void {
    this.db
      .prepare(
        `INSERT INTO local_tracks (id, file_path, title, artists_json, album, duration_ms, bitrate, sample_rate, codec, has_cover, lrc_path, mtime_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_path) DO UPDATE SET
           id = excluded.id,
           title = excluded.title,
           artists_json = excluded.artists_json,
           album = excluded.album,
           duration_ms = excluded.duration_ms,
           bitrate = excluded.bitrate,
           sample_rate = excluded.sample_rate,
           codec = excluded.codec,
           has_cover = excluded.has_cover,
           lrc_path = excluded.lrc_path,
           mtime_ms = excluded.mtime_ms`,
      )
      .run(
        record.id,
        record.filePath,
        record.title,
        JSON.stringify(record.artists),
        record.album ?? null,
        record.durationMs ?? null,
        record.bitrate ?? null,
        record.sampleRate ?? null,
        record.codec ?? null,
        record.hasCover ? 1 : 0,
        record.lrcPath ?? null,
        record.mtimeMs,
      );
  }

  removeMissingLocalTracks(seenPaths: Set<string>): number {
    const rows = this.db
      .prepare('SELECT id, file_path FROM local_tracks')
      .all() as Array<{ id: string; file_path: string }>;
    let removed = 0;
    const del = this.db.prepare('DELETE FROM local_tracks WHERE id = ?');
    for (const row of rows) {
      if (!seenPaths.has(row.file_path)) {
        del.run(row.id);
        removed += 1;
      }
    }
    return removed;
  }

  getLocalTrackById(id: string): LocalTrackRecord | null {
    const row = this.db
      .prepare('SELECT * FROM local_tracks WHERE id = ?')
      .get(id) as
      | {
          id: string;
          file_path: string;
          title: string;
          artists_json: string;
          album: string | null;
          duration_ms: number | null;
          bitrate: number | null;
          sample_rate: number | null;
          codec: string | null;
          has_cover: number;
          lrc_path: string | null;
          mtime_ms: number;
        }
      | undefined;
    if (!row) return null;
    return this.mapLocalTrack(row);
  }

  listRandomLocalTracks(
    limit = 20,
    excludeIds?: Set<string>,
  ): LocalTrackRecord[] {
    const fetchCount = Math.min(Math.max(limit * 3, 40), 500);
    const rows = this.db
      .prepare('SELECT * FROM local_tracks ORDER BY RANDOM() LIMIT ?')
      .all(fetchCount) as Array<{
      id: string;
      file_path: string;
      title: string;
      artists_json: string;
      album: string | null;
      duration_ms: number | null;
      bitrate: number | null;
      sample_rate: number | null;
      codec: string | null;
      has_cover: number;
      lrc_path: string | null;
      mtime_ms: number;
    }>;

    const mapped = rows.map((r) => this.mapLocalTrack(r));
    if (!excludeIds || excludeIds.size === 0) {
      return mapped.slice(0, limit);
    }
    const fresh = mapped.filter((r) => !excludeIds.has(r.id));
    return (fresh.length >= limit ? fresh : [...fresh, ...mapped.filter((r) => excludeIds.has(r.id))]).slice(
      0,
      limit,
    );
  }

  listLocalTracks(query?: string, limit = 100): LocalTrackRecord[] {
    const trimmed = query?.trim();
    if (trimmed) {
      const tokens = tokenizeSearchQuery(trimmed);
      const normQ = normalizeTrackText(trimmed);
      const allRows = this.db
        .prepare('SELECT * FROM local_tracks ORDER BY title ASC')
        .all() as Array<{
        id: string;
        file_path: string;
        title: string;
        artists_json: string;
        album: string | null;
        duration_ms: number | null;
        bitrate: number | null;
        sample_rate: number | null;
        codec: string | null;
        has_cover: number;
        lrc_path: string | null;
        mtime_ms: number;
      }>;

      const records = allRows.map((r) => this.mapLocalTrack(r));
      const scored: Array<{ record: LocalTrackRecord; score: number }> = [];
      const fallbackNeedle = trimmed.toLowerCase();

      for (const rec of records) {
        if (tokens.length === 0) {
          const rawBlob = `${rec.title} ${rec.artists.join(' ')} ${rec.album ?? ''}`.toLowerCase();
          if (rawBlob.includes(fallbackNeedle)) {
            scored.push({ record: rec, score: 1 });
          }
          continue;
        }

        const normTitle = normalizeTrackText(rec.title);
        const normArtists = normalizeTrackText(rec.artists.join(' '));
        const normAlbum = normalizeTrackText(rec.album ?? '');
        const blob = `${normTitle} ${normArtists} ${normAlbum}`;

        if (!tokens.every((t) => blob.includes(t))) continue;

        let score = 10;
        if (normTitle === normQ) score += 100;
        else if (normTitle.startsWith(normQ) && normQ.length >= 2) score += 50;
        if (tokens.every((t) => normTitle.includes(t))) score += 30;
        scored.push({ record: rec, score });
      }

      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, limit).map((x) => x.record);
    }

    const rows = this.db
      .prepare('SELECT * FROM local_tracks ORDER BY title ASC LIMIT ?')
      .all(limit) as Array<{
      id: string;
      file_path: string;
      title: string;
      artists_json: string;
      album: string | null;
      duration_ms: number | null;
      bitrate: number | null;
      sample_rate: number | null;
      codec: string | null;
      has_cover: number;
      lrc_path: string | null;
      mtime_ms: number;
    }>;
    return rows.map((r) => this.mapLocalTrack(r));
  }

  private mapLocalTrack(row: {
    id: string;
    file_path: string;
    title: string;
    artists_json: string;
    album: string | null;
    duration_ms: number | null;
    bitrate: number | null;
    sample_rate: number | null;
    codec: string | null;
    has_cover: number;
    lrc_path: string | null;
    mtime_ms: number;
  }): LocalTrackRecord {
    return {
      id: row.id,
      filePath: row.file_path,
      title: row.title,
      artists: JSON.parse(row.artists_json) as string[],
      album: row.album ?? undefined,
      durationMs: row.duration_ms ?? undefined,
      bitrate: row.bitrate ?? undefined,
      sampleRate: row.sample_rate ?? undefined,
      codec: row.codec ?? undefined,
      hasCover: Boolean(row.has_cover),
      lrcPath: row.lrc_path ?? undefined,
      mtimeMs: Number(row.mtime_ms),
    };
  }

  // --- Response Cache ---
  getCache<T>(key: string): T | null {
    const now = Date.now();
    const row = this.db
      .prepare(
        'SELECT payload_json, expires_at FROM response_cache WHERE cache_key = ?',
      )
      .get(key) as { payload_json: string; expires_at: number } | undefined;

    if (!row) return null;
    if (Number(row.expires_at) <= now) {
      this.db
        .prepare('DELETE FROM response_cache WHERE cache_key = ?')
        .run(key);
      return null;
    }

    return JSON.parse(row.payload_json) as T;
  }

  setCache(key: string, payload: unknown, ttlMs: number): void {
    const expiresAt = Date.now() + ttlMs;
    this.db
      .prepare(
        `INSERT INTO response_cache (cache_key, payload_json, expires_at)
         VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           expires_at = excluded.expires_at`,
      )
      .run(key, JSON.stringify(payload), expiresAt);
  }

  // --- App Settings ---
  getAppSetting<T = Record<string, unknown>>(key: string): T | null {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get(key) as { value_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  setAppSetting(key: string, value: unknown): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), now);
  }

  // --- Radio Dislikes ---
  addRadioDislike(
    canonicalId: string,
    title = '',
    artists: string[] = [],
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO radio_dislikes (canonical_id, title, artists_json, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(canonical_id) DO UPDATE SET
           title = excluded.title,
           artists_json = excluded.artists_json,
           created_at = excluded.created_at`,
      )
      .run(canonicalId, title, JSON.stringify(artists), now);
  }

  removeRadioDislike(canonicalId: string): void {
    this.db
      .prepare('DELETE FROM radio_dislikes WHERE canonical_id = ?')
      .run(canonicalId);
  }

  listRadioDislikeIds(): Set<string> {
    const rows = this.db
      .prepare('SELECT canonical_id FROM radio_dislikes')
      .all() as Array<{ canonical_id: string }>;
    return new Set(rows.map((r) => r.canonical_id));
  }

  clearRadioDislikes(): void {
    this.db.prepare('DELETE FROM radio_dislikes').run();
  }
}
