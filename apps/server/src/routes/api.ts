import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { installSkill, musicSkills, removeSkill } from '../core/skill_store.js';
import { streamSSE } from 'hono/streaming';
import { parseFile } from 'music-metadata';
import { z } from 'zod';
import type { CanonicalTrack, ProviderId } from '@m3/shared';
import { controlSystemMedia, getSystemMediaState } from '../bridge/mpris.js';
import {
  getPublicAiChatConfig,
  runAiMusicChat,
  saveAiChatConfig,
  testAiChatConnection,
} from '../core/ai_chat.js';
import {
  getCloudPlaylistTracks,
  getRecommendations,
  listCloudPlaylists,
  unifiedSearch,
  unifiedSearchStream,
} from '../core/aggregator.js';
import {
  getSearchEntityTracks,
  getSearchSuggestions,
  resolveMusicLink,
  searchEntities,
} from '../core/search_extras.js';
import { buildTrackDossier } from '../core/dossier.js';
import { getQQPersonalTracks } from '../core/qq_personal.js';
import { resolveFallbackSources } from '../core/fallback.js';
import { getRadioFeed, listAvailableRadioSources } from '../core/radio.js';
import { getSkyWeatherSnapshot } from '../core/sky_weather.js';
import { getAppleCredentials } from '../providers/apple.js';
import { parsePastedAuthInput } from '../providers/auth_parser.js';
import { DEFAULT_USER_AGENT } from '../providers/base.js';
import {
  bilibiliProvider,
  createBilibiliQrLogin,
  pollBilibiliQrLogin,
  resolveBilibiliAudioStream,
} from '../providers/bilibili.js';
import {
  localRecordToVariant,
  resolveConfiguredFolders,
  scanLocalFolders,
} from '../providers/local.js';
import { resolveQQStreamUrl } from '../providers/qqmusic.js';
import { ProviderRegistry } from '../providers/registry.js';
import { buildSubsonicUrl, parseSubsonicConfig } from '../providers/subsonic.js';
import {
  resolveYouTubeAudioStream,
  ytMusicProvider,
} from '../providers/ytmusic.js';
import type { M3Database } from '../storage/db.js';

const AUDIO_MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.wav': 'audio/wav',
  '.wma': 'audio/x-ms-wma',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.ape': 'audio/x-ape',
  '.wv': 'audio/wavpack',
  '.mka': 'audio/x-matroska',
  '.webm': 'audio/webm',
};

export function isAllowedImageHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'y.gtimg.cn' ||
    host === 'lh3.googleusercontent.com' ||
    host === 'yt3.googleusercontent.com' ||
    host === 'yt3.ggpht.com' ||
    host === 'i.ytimg.com' ||
    host === 'i.scdn.co' ||
    host === 'lastfm.freetls.fastly.net'
  ) {
    return true;
  }
  if (
    host === 'mzstatic.com' ||
    host.endsWith('.mzstatic.com') ||
    host === 'hdslb.com' ||
    host.endsWith('.hdslb.com') ||
    host === 'music.126.net' ||
    host.endsWith('.music.126.net') ||
    host === 'dzcdn.net' ||
    host.endsWith('.dzcdn.net') ||
    host === 'qpic.cn' ||
    host.endsWith('.qpic.cn') ||
    host.endsWith('.ytimg.com') ||
    host.endsWith('.ggpht.com')
  ) {
    return true;
  }
  return false;
}

function resolveRefererForHost(hostname: string): string | undefined {
  const host = hostname.toLowerCase();
  if (host.includes('gtimg.cn') || host.includes('qpic.cn')) {
    return 'https://y.qq.com/';
  }
  if (host.includes('hdslb.com')) return 'https://www.bilibili.com/';
  if (host.includes('126.net')) return 'https://music.163.com/';
  return undefined;
}

const trackSchema = z.object({
  canonicalId: z.string().min(1),
  title: z.string().min(1),
  artists: z.array(z.string()),
  album: z.string().optional(),
  coverUrl: z.string().optional(),
  durationMs: z.number().optional(),
  isrc: z.string().optional(),
  primarySource: z.string(),
  sources: z.array(z.record(z.unknown())),
});

export function createApiRouter(
  db: M3Database,
  registry: ProviderRegistry,
): Hono {
  const api = new Hono();

  api.get('/health', (c) => {
    return c.json({
      ok: true,
      service: 'm3-server',
      name: 'Aoko Music',
      version: '0.2.0',
      timestamp: new Date().toISOString(),
    });
  });

  // --- Providers ---
  api.get('/providers', (c) => {
    return c.json({ providers: registry.listPublicStates() });
  });

  api.put('/providers/:id/config', async (c) => {
    const id = c.req.param('id') as ProviderId;
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        enabled: z.boolean(),
        config: z.record(z.unknown()).default({}),
      })
      .safeParse(body);

    if (!parsed.success) {
      return c.json({ error: 'Invalid provider config payload' }, 400);
    }

    const updated = registry.updateConfig(
      id,
      parsed.data.enabled,
      parsed.data.config,
    );
    if (!updated) {
      return c.json({ error: 'Unknown provider' }, 404);
    }
    return c.json({ provider: updated });
  });

  api.post('/providers/:id/test', async (c) => {
    const id = c.req.param('id') as ProviderId;
    const provider = registry.getProvider(id);
    if (!provider) {
      return c.json({ error: 'Unknown provider' }, 404);
    }

    const state = registry.getResolvedState(provider);
    if (!provider.healthCheck) {
      return c.json({
        ok: state.configured,
        message: state.configured ? '插件就绪' : '缺少配置',
      });
    }

    try {
      const result = await provider.healthCheck({
        config: state.config,
        db,
        signal: AbortSignal.timeout(6500),
      });
      return c.json(result);
    } catch (err) {
      return c.json({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  api.post('/providers/:id/auth', async (c) => {
    const id = c.req.param('id') as ProviderId;
    const provider = registry.getProvider(id);
    if (!provider) {
      return c.json({ error: 'Unknown provider' }, 404);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        credentials: z.record(z.string()).optional(),
        rawInput: z.string().optional(),
      })
      .safeParse(body);

    if (!parsed.success) {
      return c.json({ error: 'Invalid auth payload' }, 400);
    }

    let mergedCreds: Record<string, string> = {
      ...(parsed.data.credentials ?? {}),
    };
    if (parsed.data.rawInput !== undefined) {
      const parsedInput = parsePastedAuthInput(id, parsed.data.rawInput);
      if (!parsedInput.ok) {
        return c.json({ error: parsedInput.error }, 400);
      }
      mergedCreds = { ...parsedInput.credentials, ...mergedCreds };
    }

    let updated = registry.updateConfig(id, true, mergedCreds);
    const resolved = registry.getResolvedState(provider);

    let account = provider.getAccountSummary?.(resolved.config) ?? {
      loggedIn: false,
    };

    if (provider.verifyAccount) {
      try {
        account = await provider.verifyAccount({
          config: resolved.config,
          db,
          signal: AbortSignal.timeout(8000),
        });
      } catch {
        // retain basic summary on transient network failure
      }
    }

    updated =
      registry.updateConfig(id, true, {
        accountName: account.loggedIn ? account.displayName ?? null : null,
        accountDetail: account.loggedIn ? account.detail ?? null : null,
      }) ?? updated;

    return c.json({
      provider: updated,
      account,
      ...(id === 'ytmusic' && mergedCreds.cookie
        ? { syncedCookie: mergedCreds.cookie }
        : {}),
    });
  });

  api.delete('/providers/:id/auth', (c) => {
    const id = c.req.param('id') as ProviderId;
    const updated = registry.clearAuthKeys(id, [
      'cookie',
      'uin',
      'mediaUserToken',
      'developerToken',
      'oauthAccessToken',
      'oauthRefreshToken',
      'oauthExpiresAt',
      'accountName',
      'accountDetail',
    ]);
    if (!updated) {
      return c.json({ error: 'Unknown provider' }, 404);
    }
    return c.json({ provider: updated });
  });

  // --- YouTube Music Official Google OAuth 2.0 (Loopback + PKCE) ---
  interface YtOAuthPendingEntry {
    verifier: string;
    redirectUri: string;
    clientId: string;
    clientSecret?: string;
    status: 'pending' | 'done' | 'error';
    error?: string;
    account?: { loggedIn: boolean; displayName?: string; detail?: string };
    createdAt: number;
  }
  const ytOAuthPending = new Map<string, YtOAuthPendingEntry>();

  function pruneYtOAuthPending() {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [k, v] of ytOAuthPending.entries()) {
      if (v.createdAt < cutoff) ytOAuthPending.delete(k);
    }
  }

  function escapeHtmlText(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderOAuthCallbackHtml(ok: boolean, message: string): string {
    const safeMsg = escapeHtmlText(message);
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Aoko Music OAuth</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#000;color:#f1f3f7;font-family:-apple-system,system-ui,sans-serif}div{padding:28px 36px;border:1px solid rgba(255,255,255,.1);border-radius:14px;background:#111;text-align:center}h2{margin:0 0 8px;font-size:16px;font-weight:600;color:${ok ? '#34d399' : '#fb7185'}}p{margin:0;font-size:13px;color:#a3a3a3}</style></head><body><div><h2>${ok ? '授权成功' : '授权失败'}</h2><p>${safeMsg}</p></div></body></html>`;
  }

  api.post('/auth/ytmusic/oauth/start', async (c) => {
    pruneYtOAuthPending();
    const body = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        clientId: z.string().optional(),
        clientSecret: z.string().optional(),
      })
      .safeParse(body);

    const incomingId = parsed.success ? parsed.data.clientId?.trim() : undefined;
    const incomingSecret = parsed.success
      ? parsed.data.clientSecret?.trim()
      : undefined;

    if (incomingId || (incomingSecret && incomingSecret !== '••••••••')) {
      registry.updateConfig('ytmusic', true, {
        ...(incomingId ? { clientId: incomingId } : {}),
        ...(incomingSecret && incomingSecret !== '••••••••'
          ? { clientSecret: incomingSecret }
          : {}),
      });
    }

    const resolved = registry.getResolvedState(ytMusicProvider);
    const clientId =
      typeof resolved.config.clientId === 'string'
        ? resolved.config.clientId.trim()
        : '';
    const clientSecret =
      typeof resolved.config.clientSecret === 'string'
        ? resolved.config.clientSecret.trim()
        : '';

    if (!clientId) {
      return c.json({ error: '请先填写 Google OAuth Client ID' }, 400);
    }

    const reqUrl = new URL(c.req.url);
    const hostPort = c.req.header('host')?.split(':')[1];
    const port = reqUrl.port || hostPort || '3348';
    const redirectUri = `http://127.0.0.1:${port}/api/auth/ytmusic/callback`;

    const state = crypto.randomBytes(16).toString('hex');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto
      .createHash('sha256')
      .update(verifier)
      .digest('base64url');

    ytOAuthPending.set(state, {
      verifier,
      redirectUri,
      clientId,
      ...(clientSecret ? { clientSecret } : {}),
      status: 'pending',
      createdAt: Date.now(),
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/youtube.readonly',
      access_type: 'offline',
      prompt: 'consent',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
    });

    return c.json({
      authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      state,
    });
  });

  api.get('/auth/ytmusic/callback', async (c) => {
    const state = (c.req.query('state') ?? '').trim();
    const code = (c.req.query('code') ?? '').trim();
    const errParam = (c.req.query('error') ?? '').trim();

    const entry = state ? ytOAuthPending.get(state) : undefined;
    if (!entry) {
      return c.html(renderOAuthCallbackHtml(false, '无效或已过期的授权会话'), 400);
    }

    if (errParam || !code) {
      entry.status = 'error';
      entry.error = errParam || '未收到 Google 授权码';
      return c.html(renderOAuthCallbackHtml(false, entry.error), 400);
    }

    try {
      const tokenParams = new URLSearchParams({
        client_id: entry.clientId,
        code,
        code_verifier: entry.verifier,
        redirect_uri: entry.redirectUri,
        grant_type: 'authorization_code',
      });
      if (entry.clientSecret) {
        tokenParams.set('client_secret', entry.clientSecret);
      }

      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenParams.toString(),
        signal: AbortSignal.timeout(10000),
      });
      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };

      if (!tokenRes.ok || !tokenJson.access_token) {
        entry.status = 'error';
        entry.error =
          tokenJson.error_description ||
          tokenJson.error ||
          `Token HTTP ${tokenRes.status}`;
        return c.html(renderOAuthCallbackHtml(false, entry.error), 400);
      }

      const expiresAt = Date.now() + (tokenJson.expires_in ?? 3600) * 1000;
      registry.updateConfig('ytmusic', true, {
        oauthAccessToken: tokenJson.access_token,
        ...(tokenJson.refresh_token
          ? { oauthRefreshToken: tokenJson.refresh_token }
          : {}),
        oauthExpiresAt: expiresAt,
      });

      const resolved = registry.getResolvedState(ytMusicProvider);
      let account = ytMusicProvider.getAccountSummary?.(resolved.config) ?? {
        loggedIn: true,
        displayName: 'Google 账号',
        detail: 'OAuth',
      };
      if (ytMusicProvider.verifyAccount) {
        try {
          account = await ytMusicProvider.verifyAccount({
            config: resolved.config,
            db,
            signal: AbortSignal.timeout(8000),
          });
        } catch {
          // keep fallback OAuth summary
        }
      }

      registry.updateConfig('ytmusic', true, {
        accountName: account.loggedIn ? account.displayName ?? null : null,
        accountDetail: account.loggedIn ? account.detail ?? null : null,
      });

      entry.status = 'done';
      entry.account = account;
      return c.html(
        renderOAuthCallbackHtml(true, '授权成功，请返回 Aoko Music 桌面应用'),
      );
    } catch (err) {
      entry.status = 'error';
      entry.error = err instanceof Error ? err.message : 'OAuth 换取凭据失败';
      return c.html(renderOAuthCallbackHtml(false, entry.error), 500);
    }
  });

  api.get('/auth/ytmusic/oauth/status', (c) => {
    pruneYtOAuthPending();
    const state = (c.req.query('state') ?? '').trim();
    if (!state) {
      return c.json({ status: 'unknown' });
    }
    const entry = ytOAuthPending.get(state);
    if (!entry) {
      return c.json({ status: 'unknown' });
    }
    if (entry.status === 'done') {
      ytOAuthPending.delete(state);
      const provider = registry
        .listPublicStates()
        .find((p) => p.manifest.id === 'ytmusic');
      return c.json({
        status: 'done',
        provider,
        account: entry.account,
      });
    }
    if (entry.status === 'error') {
      ytOAuthPending.delete(state);
      return c.json({ status: 'error', error: entry.error });
    }
    return c.json({ status: 'pending' });
  });

  api.get('/auth/bilibili/qrcode', async (c) => {
    try {
      const qr = await createBilibiliQrLogin(c.req.raw.signal);
      return c.json(qr);
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof Error ? err.message : 'Bilibili 二维码获取失败',
        },
        502,
      );
    }
  });

  api.get('/auth/bilibili/qrcode/poll', async (c) => {
    const key = (c.req.query('key') ?? '').trim();
    if (!key) {
      return c.json({ error: 'Missing key' }, 400);
    }
    try {
      const res = await pollBilibiliQrLogin(key, c.req.raw.signal);
      if (res.status === 'confirmed' && res.cookie) {
        registry.updateConfig('bilibili', true, { cookie: res.cookie });
        const resolved = registry.getResolvedState(bilibiliProvider);
        let account = bilibiliProvider.getAccountSummary?.(resolved.config) ?? {
          loggedIn: true,
        };
        if (bilibiliProvider.verifyAccount) {
          try {
            account = await bilibiliProvider.verifyAccount({
              config: resolved.config,
              db,
              signal: AbortSignal.timeout(8000),
            });
          } catch {
            // keep fallback summary
          }
        }
        const updated = registry.updateConfig('bilibili', true, {
          accountName: account.loggedIn ? account.displayName ?? null : null,
          accountDetail: account.loggedIn ? account.detail ?? null : null,
        });
        return c.json({
          status: 'confirmed',
          provider: updated,
          account,
        });
      }
      return c.json({ status: res.status, message: res.message });
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof Error ? err.message : 'Bilibili 扫码状态检查失败',
        },
        502,
      );
    }
  });

  api.get('/auth/apple/musickit-config', (c) => {
    const prov = registry.getProvider('apple');
    if (!prov) return c.json({ configured: false });
    const state = registry.getResolvedState(prov);
    const { mediaUserToken, developerToken, storefront } = getAppleCredentials(
      state.config,
    );
    if (!mediaUserToken || !developerToken) {
      return c.json({ configured: false });
    }
    const detailSf =
      typeof state.config.accountDetail === 'string' &&
      state.config.accountDetail.length === 2
        ? state.config.accountDetail.toLowerCase()
        : undefined;
    return c.json({
      configured: true,
      developerToken,
      mediaUserToken,
      storefront:
        storefront && storefront !== 'auto'
          ? storefront.toLowerCase()
          : detailSf || 'us',
    });
  });

  // --- Unified Search ---
  api.get('/search', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (!q) {
      return c.json({ error: 'Query parameter "q" is required' }, 400);
    }

    const rawProviders = c.req.query('providers');
    const providers = rawProviders
      ? (rawProviders
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean) as ProviderId[])
      : undefined;

    const rawLimit = Number.parseInt(c.req.query('limit') ?? '25', 10);
    const limitPerProvider = Number.isFinite(rawLimit) ? rawLimit : 25;

    const rawPage = Number.parseInt(c.req.query('page') ?? '1', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;

    const rawRefresh = (c.req.query('refresh') ?? '').trim();
    const refresh = rawRefresh === '1' || rawRefresh === 'true';

    let cursors: Record<string, string> | undefined;
    const rawCursors = c.req.query('cursors');
    if (rawCursors) {
      try {
        const parsed = JSON.parse(rawCursors) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const valid: Record<string, string> = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === 'string' && v.trim()) {
              valid[k] = v;
            }
          }
          if (Object.keys(valid).length > 0) {
            cursors = valid;
          }
        }
      } catch {
        // ignore invalid cursors JSON
      }
    }

    const result = await unifiedSearch(registry, db, q, {
      providers,
      limitPerProvider,
      page,
      cursors,
      refresh,
      signal: c.req.raw.signal,
    });
    return c.json(result);
  });

  api.get('/search/stream', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (!q) {
      return c.json({ error: 'Query parameter "q" is required' }, 400);
    }

    const rawProviders = c.req.query('providers');
    const providers = rawProviders
      ? (rawProviders
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean) as ProviderId[])
      : undefined;

    const rawLimit = Number.parseInt(c.req.query('limit') ?? '25', 10);
    const limitPerProvider = Number.isFinite(rawLimit) ? rawLimit : 25;

    const rawPage = Number.parseInt(c.req.query('page') ?? '1', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;

    const rawRefresh = (c.req.query('refresh') ?? '').trim();
    const refresh = rawRefresh === '1' || rawRefresh === 'true';

    return streamSSE(c, async (stream) => {
      const controller = new AbortController();
      const onParentAbort = () => controller.abort();
      if (c.req.raw.signal.aborted) {
        controller.abort();
      } else {
        c.req.raw.signal.addEventListener('abort', onParentAbort, { once: true });
      }
      stream.onAbort(() => {
        controller.abort();
      });

      try {
        await unifiedSearchStream(
          registry,
          db,
          q,
          {
            providers,
            limitPerProvider,
            page,
            refresh,
            signal: controller.signal,
          },
          async (ev) => {
            if (controller.signal.aborted) return;
            await stream.writeSSE({
              event: ev.type,
              data: JSON.stringify(ev),
            });
          },
        );
      } catch (err) {
        if (!controller.signal.aborted) {
          await stream.writeSSE({
            event: 'error',
            data: JSON.stringify({
              type: 'error',
              message: err instanceof Error ? err.message : String(err),
            }),
          });
        }
      } finally {
        c.req.raw.signal.removeEventListener('abort', onParentAbort);
      }
    });
  });

  api.get('/search/suggest', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (!q) {
      return c.json({ query: '', items: [] });
    }
    const rawProviders = c.req.query('providers');
    const providers = rawProviders
      ? (rawProviders
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean) as ProviderId[])
      : undefined;
    const res = await getSearchSuggestions(registry, db, q, {
      providers,
      signal: c.req.raw.signal,
    });
    return c.json(res);
  });

  api.post('/search/resolve-link', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({ url: z.string().min(1) })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Missing url' }, 400);
    }
    const res = await resolveMusicLink(
      registry,
      db,
      parsed.data.url,
      c.req.raw.signal,
    );
    return c.json(res, res.ok ? 200 : 422);
  });

  api.get('/search/entities', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (!q) {
      return c.json({ error: 'Query parameter "q" is required' }, 400);
    }
    const rawType = (c.req.query('type') ?? 'album').trim();
    if (rawType !== 'artist' && rawType !== 'album' && rawType !== 'playlist') {
      return c.json({ error: 'Invalid entity type' }, 400);
    }
    const rawProviders = c.req.query('providers');
    const providers = rawProviders
      ? (rawProviders
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean) as ProviderId[])
      : undefined;
    const rawRefresh = (c.req.query('refresh') ?? '').trim();
    const refresh = rawRefresh === '1' || rawRefresh === 'true';

    const res = await searchEntities(registry, db, q, rawType, {
      providers,
      refresh,
      signal: c.req.raw.signal,
    });
    return c.json(res);
  });

  api.get('/search/entity-tracks', async (c) => {
    const provider = (c.req.query('provider') ?? '').trim() as ProviderId;
    const rawType = (c.req.query('type') ?? '').trim();
    const id = (c.req.query('id') ?? '').trim();
    const title = (c.req.query('title') ?? '').trim() || undefined;
    if (
      !provider ||
      !id ||
      (rawType !== 'artist' && rawType !== 'album' && rawType !== 'playlist')
    ) {
      return c.json({ error: 'Missing provider, type, or id' }, 400);
    }
    const res = await getSearchEntityTracks(
      registry,
      db,
      provider,
      rawType,
      id,
      title,
      c.req.raw.signal,
    );
    return c.json(res);
  });

  // --- Recommendations ---
  api.get('/recommendations/qqmusic/:kind', async (c) => {
    const kind = c.req.param('kind');
    if (kind !== 'daily' && kind !== 'radio') {
      return c.json({ error: 'Unknown QQ Music feed' }, 400);
    }
    c.header('Cache-Control', 'private, no-store');
    try {
      const tracks = await getQQPersonalTracks(registry, kind, {
        refresh: c.req.query('refresh') === '1',
      });
      return c.json({ tracks });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : 'QQ Music unavailable' }, 502);
    }
  });

  api.get('/recommendations', async (c) => {
    const rawProviders = c.req.query('providers');
    const providers = rawProviders
      ? (rawProviders
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean) as ProviderId[])
      : undefined;
    const rawRefresh = (c.req.query('refresh') ?? '').trim();
    const refresh = rawRefresh === '1' || rawRefresh === 'true';

    const result = await getRecommendations(registry, db, {
      providers,
      refresh,
    });
    return c.json(result);
  });

  // --- Radio / Roaming FM ---
  api.get('/radio/sources', (c) => {
    return c.json({ sources: listAvailableRadioSources(registry) });
  });

  api.post('/radio/feed', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        source: z.string().optional(),
        mode: z.enum(['seed', 'style', 'taste']).optional(),
        style: z.string().max(60).optional(),
        channel: z.string().optional(),
        seedTrack: z
          .object({
            title: z.string().min(1),
            artists: z.array(z.string()).default([]),
            canonicalId: z.string().optional(),
            provider: z.string().optional(),
            providerTrackId: z.string().optional(),
          })
          .optional(),
        excludeIds: z.array(z.string()).max(500).optional(),
        cursors: z.record(z.string()).optional(),
        limit: z.number().int().min(1).max(30).optional(),
      })
      .safeParse(body);

    if (!parsed.success) {
      return c.json({ error: 'Invalid radio feed payload' }, 400);
    }

    const data = parsed.data;
    const sourceParam =
      data.source && data.source !== 'mixed'
        ? (data.source as ProviderId)
        : undefined;
    const result = await getRadioFeed(registry, db, {
      source: sourceParam,
      mode: data.mode,
      style: data.style,
      channel: data.channel,
      seedTrack: data.seedTrack
        ? {
            title: data.seedTrack.title,
            artists: data.seedTrack.artists,
            canonicalId: data.seedTrack.canonicalId,
            provider: data.seedTrack.provider as ProviderId | undefined,
            providerTrackId: data.seedTrack.providerTrackId,
          }
        : undefined,
      excludeIds: data.excludeIds,
      cursors: data.cursors,
      limit: data.limit,
    });
    return c.json(result);
  });

  api.post('/radio/dislike', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        canonicalId: z.string().min(1),
        title: z.string().optional(),
        artists: z.array(z.string()).optional(),
      })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid radio dislike payload' }, 400);
    }
    db.addRadioDislike(
      parsed.data.canonicalId,
      parsed.data.title ?? '',
      parsed.data.artists ?? [],
    );
    return c.json({ ok: true });
  });

  api.delete('/radio/dislike/:canonicalId', (c) => {
    const canonicalId = decodeURIComponent(c.req.param('canonicalId'));
    db.removeRadioDislike(canonicalId);
    return c.json({ ok: true });
  });

  api.delete('/radio/dislikes', (c) => {
    db.clearRadioDislikes();
    return c.json({ ok: true });
  });

  // --- Fast Cross-Source Playback Fallback Resolver ---
  api.post('/tracks/resolve-fallback', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        title: z.string().min(1),
        artists: z.array(z.string()).default([]),
        album: z.string().optional(),
        durationMs: z.number().optional(),
        isrc: z.string().optional(),
        canonicalId: z.string().optional(),
        versionTag: z
          .enum(['live', 'instrumental', 'remix', 'cover', 'acoustic'])
          .optional(),
        excludeProviders: z.array(z.string()).optional(),
        preferFullLengthOnly: z.boolean().optional(),
      })
      .safeParse(body);

    if (!parsed.success) {
      return c.json({ error: 'Invalid fallback resolve payload' }, 400);
    }

    const data = parsed.data;
    const result = await resolveFallbackSources(registry, db, {
      title: data.title,
      artists: data.artists,
      album: data.album,
      durationMs: data.durationMs,
      isrc: data.isrc,
      canonicalId: data.canonicalId,
      versionTag: data.versionTag,
      excludeProviders: data.excludeProviders as ProviderId[] | undefined,
      preferFullLengthOnly: data.preferFullLengthOnly,
    });
    return c.json(result);
  });

  // --- Cloud Playlists Sync ---
  api.get('/cloud-playlists', async (c) => {
    const rawProviders = c.req.query('providers');
    const providers = rawProviders
      ? (rawProviders
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean) as ProviderId[])
      : undefined;
    const rawRefresh = (c.req.query('refresh') ?? '').trim();
    const refresh = rawRefresh === '1' || rawRefresh === 'true';

    const result = await listCloudPlaylists(registry, db, {
      providers,
      refresh,
    });
    return c.json(result);
  });

  const CLOUD_PLAYLIST_ID_RE = /^[A-Za-z0-9._-]{1,96}$/;

  api.get('/cloud-playlists/:provider/:playlistId/tracks', async (c) => {
    const providerId = c.req.param('provider') as ProviderId;
    const playlistId = c.req.param('playlistId');
    if (!CLOUD_PLAYLIST_ID_RE.test(playlistId) || playlistId.includes('..')) {
      return c.json({ error: 'Invalid playlistId' }, 400);
    }

    const rawPage = Number.parseInt(c.req.query('page') ?? '1', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const rawLimit = Number.parseInt(c.req.query('limit') ?? '50', 10);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
    const cursor = c.req.query('cursor')?.trim() || undefined;
    const title = c.req.query('title')?.trim() || undefined;

    try {
      const result = await getCloudPlaylistTracks(
        registry,
        db,
        providerId,
        playlistId,
        { page, limit, cursor, title },
      );
      if (!result) {
        return c.json({ error: 'Cloud playlist provider unavailable' }, 404);
      }
      return c.json(result);
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof Error
              ? err.message
              : 'Failed to load cloud playlist tracks',
        },
        502,
      );
    }
  });

  // --- Track Dossier & Multi-Lyrics ---
  api.post('/dossier', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        track: trackSchema,
        refresh: z.boolean().optional(),
        enrichMode: z.enum(['all', 'source-only']).optional(),
      })
      .safeParse(body);

    if (!parsed.success) {
      return c.json({ error: 'Invalid track payload' }, 400);
    }

    const dossier = await buildTrackDossier(
      registry,
      db,
      parsed.data.track as unknown as CanonicalTrack,
      {
        refresh: parsed.data.refresh,
        enrichMode: parsed.data.enrichMode,
      },
    );
    return c.json(dossier);
  });

  api.post('/lyrics', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z.object({ track: trackSchema }).safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid track payload' }, 400);
    }
    const dossier = await buildTrackDossier(
      registry,
      db,
      parsed.data.track as unknown as CanonicalTrack,
    );
    return c.json({
      canonicalId: dossier.canonicalId,
      lyrics: dossier.lyrics,
    });
  });

  // --- Saved Library ---
  api.get('/library/saved', (c) => {
    return c.json({ items: db.listSavedTracks() });
  });

  api.post('/library/saved', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z.object({ track: trackSchema }).safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid track payload' }, 400);
    }
    const saved = db.saveTrack(parsed.data.track as unknown as CanonicalTrack);
    return c.json(saved);
  });

  api.delete('/library/saved/:id', (c) => {
    const deleted = db.deleteSavedTrack(c.req.param('id'));
    return c.json({ deleted });
  });

  // --- Playlists ---
  api.get('/playlists', (c) => {
    const includeItems = c.req.query('includeItems') === '1';
    return c.json({ playlists: db.listPlaylists(includeItems) });
  });

  api.get('/playlists/:id', (c) => {
    const playlist = db.getPlaylist(c.req.param('id'));
    if (!playlist) return c.json({ error: 'Playlist not found' }, 404);
    return c.json({ playlist });
  });

  api.post('/playlists', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        name: z.string().min(1).max(120),
        description: z.string().max(500).optional(),
      })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid playlist payload' }, 400);
    }
    const playlist = db.createPlaylist(
      parsed.data.name,
      parsed.data.description ?? '',
    );
    return c.json({ playlist }, 201);
  });

  api.patch('/playlists/:id', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        name: z.string().min(1).max(120).optional(),
        description: z.string().max(500).optional(),
      })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid playlist update payload' }, 400);
    }
    const updated = db.updatePlaylist(c.req.param('id'), parsed.data);
    if (!updated) return c.json({ error: 'Playlist not found' }, 404);
    return c.json({ playlist: updated });
  });

  api.delete('/playlists/:id', (c) => {
    const deleted = db.deletePlaylist(c.req.param('id'));
    return c.json({ deleted });
  });

  api.post('/playlists/:id/items', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z.object({ track: trackSchema }).safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid track payload' }, 400);
    }
    const item = db.addPlaylistItem(
      c.req.param('id'),
      parsed.data.track as unknown as CanonicalTrack,
    );
    if (!item) return c.json({ error: 'Playlist not found' }, 404);
    return c.json({ item }, 201);
  });

  api.post('/playlists/:id/items/batch', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        tracks: z.array(trackSchema).max(500),
      })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid batch tracks payload' }, 400);
    }
    const id = c.req.param('id');
    const added = db.addPlaylistItemsBatch(
      id,
      parsed.data.tracks as unknown as CanonicalTrack[],
    );
    if (added < 0) return c.json({ error: 'Playlist not found' }, 404);
    return c.json({ added, playlist: db.getPlaylist(id) }, 201);
  });

  api.delete('/playlists/:id/items/:itemId', (c) => {
    const removed = db.removePlaylistItem(
      c.req.param('id'),
      c.req.param('itemId'),
    );
    return c.json({ removed });
  });

  // --- Play History ---
  api.get('/history', (c) => {
    const limit = Number.parseInt(c.req.query('limit') ?? '50', 10);
    return c.json({
      items: db.listPlayHistory(Number.isFinite(limit) ? limit : 50),
    });
  });

  api.post('/history', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        track: trackSchema,
        provider: z.string().min(1),
      })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid play history payload' }, 400);
    }
    const entry = db.recordPlayHistory(
      parsed.data.track as unknown as CanonicalTrack,
      parsed.data.provider as ProviderId,
    );
    return c.json({ entry }, 201);
  });

  // --- Local Library & Range Streaming ---
  api.post('/local/scan', async (c) => {
    const localProv = registry.getProvider('local');
    const state = localProv
      ? registry.getResolvedState(localProv)
      : { config: {} };
    const body = await c.req.json().catch(() => ({}));
    const customFolders = Array.isArray(body?.folders)
      ? body.folders.filter((x: unknown): x is string => typeof x === 'string')
      : null;

    const folders =
      customFolders && customFolders.length > 0
        ? customFolders
        : resolveConfiguredFolders(state.config);

    const summary = await scanLocalFolders(db, folders);
    return c.json(summary);
  });

  api.get('/local/tracks', (c) => {
    const q = c.req.query('q');
    const records = db.listLocalTracks(q, 500);
    return c.json({
      tracks: records,
      variants: records.map(localRecordToVariant),
    });
  });

  api.get('/local/stream/:id', async (c) => {
    const record = db.getLocalTrackById(c.req.param('id'));
    if (!record) return c.json({ error: 'Local track not found' }, 404);

    let stat;
    try {
      stat = await fsp.stat(record.filePath);
    } catch {
      return c.json({ error: 'Audio file missing on disk' }, 404);
    }

    const total = stat.size;
    const ext = path.extname(record.filePath).toLowerCase();
    const contentType = AUDIO_MIME[ext] ?? 'application/octet-stream';
    const range = c.req.header('range');

    if (range) {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      if (match) {
        const start = Number.parseInt(match[1], 10);
        const end = match[2]
          ? Math.min(Number.parseInt(match[2], 10), total - 1)
          : total - 1;
        if (start >= total || start > end) {
          return new Response(null, {
            status: 416,
            headers: { 'Content-Range': `bytes */${total}` },
          });
        }
        const chunkSize = end - start + 1;
        const nodeStream = fs.createReadStream(record.filePath, { start, end });
        const webStream = Readable.toWeb(nodeStream) as ReadableStream;
        return new Response(webStream, {
          status: 206,
          headers: {
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkSize),
            'Content-Type': contentType,
          },
        });
      }
    }

    const nodeStream = fs.createReadStream(record.filePath);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;
    return new Response(webStream, {
      status: 200,
      headers: {
        'Accept-Ranges': 'bytes',
        'Content-Length': String(total),
        'Content-Type': contentType,
      },
    });
  });

  api.get('/local/cover/:id', async (c) => {
    const record = db.getLocalTrackById(c.req.param('id'));
    if (!record) return c.json({ error: 'Local track not found' }, 404);

    try {
      const meta = await parseFile(record.filePath, { duration: false });
      const pic = meta.common.picture?.[0];
      if (!pic) return c.json({ error: 'No embedded cover' }, 404);
      return new Response(Buffer.from(pic.data), {
        status: 200,
        headers: {
          'Content-Type': pic.format || 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    } catch {
      return c.json({ error: 'Failed to read cover' }, 404);
    }
  });

  // --- Upstream Audio Stream Proxies (Bilibili / YouTube Music / QQ Music) ---
  const TRACK_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

  async function proxyAudioUrl(
    rangeHeader: string | undefined,
    url: string,
    headers: Record<string, string>,
    forcedMimeType: string,
    signal?: AbortSignal,
    connectTimeoutMs = 6000,
  ): Promise<Response> {
    const connectController = new AbortController();
    const onParentAbort = () => connectController.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) {
        connectController.abort(signal.reason);
      } else {
        signal.addEventListener('abort', onParentAbort, { once: true });
      }
    }
    const timer = setTimeout(() => {
      connectController.abort(
        new DOMException('Upstream audio connection timed out', 'TimeoutError'),
      );
    }, connectTimeoutMs);

    let upstream: Response;
    try {
      upstream = await fetch(url, {
        headers: {
          ...headers,
          ...(rangeHeader ? { Range: rangeHeader } : {}),
        },
        signal: connectController.signal,
      });
    } finally {
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener('abort', onParentAbort);
      }
    }

    const outHeaders = new Headers();
    for (const h of ['content-length', 'content-range', 'accept-ranges']) {
      const v = upstream.headers.get(h);
      if (v) outHeaders.set(h, v);
    }
    if (!outHeaders.has('accept-ranges')) {
      outHeaders.set('accept-ranges', 'bytes');
    }
    outHeaders.set(
      'content-type',
      forcedMimeType || upstream.headers.get('content-type') || 'audio/mp4',
    );
    return new Response(upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });
  }

  function makeBoundedSignal(
    parent: AbortSignal | undefined,
    timeoutMs: number,
  ): AbortSignal {
    const timeout = AbortSignal.timeout(timeoutMs);
    return parent ? AbortSignal.any([parent, timeout]) : timeout;
  }

  api.get('/stream/bilibili/:bvid', async (c) => {
    const bvid = c.req.param('bvid');
    if (!TRACK_ID_RE.test(bvid)) {
      return c.json({ error: 'Invalid bvid' }, 400);
    }
    const prov = registry.getProvider('bilibili');
    const config = prov ? registry.getResolvedState(prov).config : {};
    const range = c.req.header('range');
    const upstreamHeaders = {
      'User-Agent': DEFAULT_USER_AGENT,
      Referer: 'https://www.bilibili.com/',
      Origin: 'https://www.bilibili.com',
    };

    try {
      const stream = await resolveBilibiliAudioStream(
        bvid,
        config,
        makeBoundedSignal(c.req.raw.signal, 5500),
      );
      let res = await proxyAudioUrl(
        range,
        stream.url,
        upstreamHeaders,
        stream.mimeType || 'audio/mp4',
        c.req.raw.signal,
      );
      if (res.status >= 400 && stream.fallbackUrl) {
        res = await proxyAudioUrl(
          range,
          stream.fallbackUrl,
          upstreamHeaders,
          stream.mimeType || 'audio/mp4',
          c.req.raw.signal,
        );
      }
      return res;
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Bilibili stream error' },
        502,
      );
    }
  });

  api.get('/stream/ytmusic/:videoId', async (c) => {
    const videoId = c.req.param('videoId');
    if (!TRACK_ID_RE.test(videoId)) {
      return c.json({ error: 'Invalid videoId' }, 400);
    }
    const prov = registry.getProvider('ytmusic');
    const config = prov ? registry.getResolvedState(prov).config : {};
    const range = c.req.header('range');

    try {
      const stream = await resolveYouTubeAudioStream(
        videoId,
        config,
        makeBoundedSignal(c.req.raw.signal, 5500),
      );
      if ('error' in stream) {
        return c.json({ error: stream.error }, stream.status as 403);
      }
      return await proxyAudioUrl(
        range,
        stream.url,
        { 'User-Agent': DEFAULT_USER_AGENT },
        stream.mimeType || 'audio/mp4',
        c.req.raw.signal,
      );
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'YouTube stream error' },
        502,
      );
    }
  });

  api.get('/stream/qqmusic/:mid', async (c) => {
    const mid = c.req.param('mid');
    if (!TRACK_ID_RE.test(mid)) {
      return c.json({ error: 'Invalid song mid' }, 400);
    }
    const prov = registry.getProvider('qqmusic');
    const config = prov ? registry.getResolvedState(prov).config : {};
    const range = c.req.header('range');

    try {
      const resolved = await resolveQQStreamUrl(
        mid,
        config,
        makeBoundedSignal(c.req.raw.signal, 5000),
      );
      if ('error' in resolved) {
        return c.json({ error: resolved.error }, resolved.status as 403);
      }
      return await proxyAudioUrl(
        range,
        resolved.url,
        {
          'User-Agent': DEFAULT_USER_AGENT,
          Referer: 'https://y.qq.com/',
        },
        resolved.mimeType,
        c.req.raw.signal,
      );
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'QQ Music stream error' },
        502,
      );
    }
  });

  // --- Subsonic Stream & Cover Proxy ---
  api.get('/subsonic/stream/:id', async (c) => {
    const prov = registry.getProvider('subsonic');
    if (!prov) return c.json({ error: 'Subsonic unavailable' }, 404);
    const cfg = parseSubsonicConfig(registry.getResolvedState(prov).config);
    if (!cfg) return c.json({ error: 'Subsonic not configured' }, 400);

    const url = buildSubsonicUrl(cfg, 'stream.view', { id: c.req.param('id') });
    const headers: Record<string, string> = {};
    const range = c.req.header('range');
    if (range) headers.Range = range;

    const upstream = await fetch(url, { headers });
    const outHeaders = new Headers();
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = upstream.headers.get(h);
      if (v) outHeaders.set(h, v);
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });
  });

  api.get('/subsonic/cover/:id', async (c) => {
    const prov = registry.getProvider('subsonic');
    if (!prov) return c.json({ error: 'Subsonic unavailable' }, 404);
    const cfg = parseSubsonicConfig(registry.getResolvedState(prov).config);
    if (!cfg) return c.json({ error: 'Subsonic not configured' }, 400);

    const url = buildSubsonicUrl(cfg, 'getCoverArt.view', {
      id: c.req.param('id'),
      size: 500,
    });
    const upstream = await fetch(url);
    if (!upstream.ok) return c.json({ error: 'Cover fetch failed' }, upstream.status as 404);
    return new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': upstream.headers.get('content-type') || 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  });

  // --- Image Proxy (strict hostname allowlist) ---
  api.get('/proxy/image', async (c) => {
    const rawUrl = c.req.query('url');
    if (!rawUrl) {
      return c.json({ error: 'Missing url parameter' }, 400);
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return c.json({ error: 'Invalid url parameter' }, 400);
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return c.json({ error: 'Unsupported protocol' }, 400);
    }

    if (!isAllowedImageHost(parsed.hostname)) {
      return c.json({ error: 'Hostname not in image proxy allowlist' }, 403);
    }

    const referer = resolveRefererForHost(parsed.hostname);
    try {
      const upstream = await fetch(parsed.toString(), {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          ...(referer ? { Referer: referer } : {}),
        },
        signal: AbortSignal.timeout(6000),
      });

      if (!upstream.ok) {
        return c.json({ error: `Upstream HTTP ${upstream.status}` }, 502);
      }

      const contentType =
        upstream.headers.get('content-type') || 'image/jpeg';
      return new Response(upstream.body, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=86400',
        },
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Image fetch failed' },
        502,
      );
    }
  });

  // --- System Media Bridge (MPRIS / playerctl) ---
  api.get('/bridge/status', async (c) => {
    const state = await getSystemMediaState();
    return c.json(state);
  });

  // --- Hark Dynamic Sky Weather (Open-Meteo cached proxy) ---
  api.get('/sky/weather', async (c) => {
    const refresh = c.req.query('refresh') === '1';
    const snapshot = await getSkyWeatherSnapshot(refresh);
    return c.json(snapshot);
  });

  api.post('/bridge/control', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        action: z.enum(['play-pause', 'next', 'previous']),
        player: z.string().optional(),
      })
      .safeParse(body);

    if (!parsed.success) {
      return c.json({ error: 'Invalid bridge control payload' }, 400);
    }

    const state = await controlSystemMedia(
      parsed.data.action,
      parsed.data.player,
    );
    return c.json(state);
  });

  // --- AI Music Chat ---
  api.get('/ai/skills', (c) => c.json(musicSkills(db)));
  api.post('/ai/skills', bodyLimit({ maxSize: 65536 }), async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.markdown !== 'string') return c.json({ error: 'Missing SKILL.md' }, 400);
    try {
      return c.json(installSkill(db, body.markdown), 201);
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : 'Invalid SKILL.md' }, 400);
    }
  });
  api.delete('/ai/skills/:name', (c) => c.json(removeSkill(db, c.req.param('name'))));

  api.get('/ai/config', (c) => {
    return c.json(getPublicAiChatConfig(db));
  });

  api.put('/ai/config', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        backend: z.enum(['gemini-api', 'openai-compat']).optional(),
        model: z.string().trim().min(1).max(160).optional(),
        baseUrl: z.string().max(400).optional(),
        thinkingLevel: z.enum(['low', 'medium', 'high', 'xhigh']).optional(),
        personaStyle: z.string().max(300).optional(),
        apiKey: z.string().max(500).optional(),
        clearApiKey: z.boolean().optional(),
      })
      .safeParse(body);

    if (!parsed.success) {
      return c.json({ error: 'Invalid AI config payload' }, 400);
    }

    try {
      const updated = saveAiChatConfig(db, parsed.data);
      return c.json(updated);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to save AI config' },
        400,
      );
    }
  });

  api.post('/ai/test', async (c) => {
    const result = await testAiChatConnection(db);
    return c.json(result, result.ok ? 200 : 502);
  });

  api.post('/ai/chat', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        message: z.string().trim().min(1).max(4000),
        thinkingLevel: z.enum(['low', 'medium', 'high', 'xhigh']).optional(),
        history: z
          .array(
            z.object({
              role: z.enum(['user', 'assistant']),
              text: z.string().max(4000),
            }),
          )
          .max(24)
          .optional(),
        context: z
          .object({
            activeTrack: trackSchema.nullable().optional(),
            isPlaying: z.boolean().optional(),
            lyricsSnippet: z.string().max(1000).optional(),
            preferredProviders: z.array(z.string()).max(12).optional(),
          })
          .optional(),
      })
      .safeParse(body);

    if (!parsed.success) {
      return c.json({ error: 'Invalid AI chat request' }, 400);
    }

    const reqPayload = {
      message: parsed.data.message,
      thinkingLevel: parsed.data.thinkingLevel,
      history: parsed.data.history,
      context: parsed.data.context
        ? {
            activeTrack: parsed.data.context.activeTrack
              ? (parsed.data.context.activeTrack as unknown as CanonicalTrack)
              : undefined,
            isPlaying: parsed.data.context.isPlaying,
            lyricsSnippet: parsed.data.context.lyricsSnippet,
            preferredProviders: parsed.data.context
              .preferredProviders as ProviderId[] | undefined,
          }
        : undefined,
    };

    try {
      const res = await runAiMusicChat(registry, db, reqPayload, { signal: c.req.raw.signal });
      return c.json(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isConfigIssue =
        msg.includes('尚未配置') || msg.includes('尚未登录');
      return c.json({ error: msg }, isConfigIssue ? 400 : 502);
    }
  });

  return api;
}
