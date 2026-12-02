import type { ProviderId, ProviderPublicState } from '@m3/shared';
import type { M3Database } from '../storage/db.js';
import type { MusicProvider } from './base.js';
import { qqMusicProvider } from './qqmusic.js';
import { ytMusicProvider } from './ytmusic.js';
import { appleMusicProvider } from './apple.js';
import { neteaseProvider } from './netease.js';
import { bilibiliProvider } from './bilibili.js';
import { deezerProvider } from './deezer.js';
import { lrclibProvider } from './lrclib.js';
import { musicBrainzProvider } from './musicbrainz.js';
import { localProvider } from './local.js';
import { subsonicProvider } from './subsonic.js';
import { spotifyProvider } from './spotify.js';
import { lastfmProvider } from './lastfm.js';

export const ALL_PROVIDERS: MusicProvider[] = [
  qqMusicProvider,
  neteaseProvider,
  bilibiliProvider,
  ytMusicProvider,
  appleMusicProvider,
  deezerProvider,
  spotifyProvider,
  localProvider,
  subsonicProvider,
  lrclibProvider,
  musicBrainzProvider,
  lastfmProvider,
];

const PROVIDER_MAP = new Map<ProviderId, MusicProvider>(
  ALL_PROVIDERS.map((p) => [p.manifest.id, p]),
);

const SENSITIVE_KEYS = new Set([
  'password',
  'clientSecret',
  'apiKey',
  'cookie',
  'mediaUserToken',
  'developerToken',
  'oauthAccessToken',
  'oauthRefreshToken',
]);

function redactConfig(
  provider: MusicProvider,
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };
  for (const field of provider.manifest.configSchema) {
    if (
      (field.type === 'password' || SENSITIVE_KEYS.has(field.key)) &&
      typeof out[field.key] === 'string' &&
      (out[field.key] as string).length > 0
    ) {
      out[field.key] = '••••••••';
    }
  }
  for (const key of SENSITIVE_KEYS) {
    if (typeof out[key] === 'string' && (out[key] as string).length > 0) {
      out[key] = '••••••••';
    }
  }
  return out;
}

export class ProviderRegistry {
  constructor(private readonly db: M3Database) {}

  getProvider(id: ProviderId): MusicProvider | undefined {
    return PROVIDER_MAP.get(id);
  }

  getAllProviders(): MusicProvider[] {
    return ALL_PROVIDERS;
  }

  getResolvedState(provider: MusicProvider): {
    enabled: boolean;
    configured: boolean;
    config: Record<string, unknown>;
  } {
    const saved = this.db.getProviderConfig(provider.manifest.id);
    const config = saved?.config ?? {};
    const enabled = saved ? saved.enabled : provider.manifest.defaultEnabled;
    const configured = provider.isConfigured(config);
    return { enabled, configured, config };
  }

  listPublicStates(): ProviderPublicState[] {
    return ALL_PROVIDERS.map((provider) => {
      const { enabled, configured, config } = this.getResolvedState(provider);
      const account = provider.getAccountSummary?.(config);
      return {
        manifest: provider.manifest,
        enabled,
        configured,
        config: redactConfig(provider, config),
        ...(account ? { account } : {}),
      };
    });
  }

  updateConfig(
    id: ProviderId,
    enabled: boolean,
    incomingConfig: Record<string, unknown>,
  ): ProviderPublicState | null {
    const provider = PROVIDER_MAP.get(id);
    if (!provider) return null;

    const existing = this.db.getProviderConfig(id)?.config ?? {};
    const merged: Record<string, unknown> = { ...existing };

    for (const [k, v] of Object.entries(incomingConfig)) {
      // Do not overwrite secret with redacted placeholder
      if (v === '••••••••') continue;
      if (v === null || v === undefined) {
        delete merged[k];
      } else {
        merged[k] = v;
      }
    }

    this.db.upsertProviderConfig(id, enabled, merged);
    const state = this.getResolvedState(provider);
    const account = provider.getAccountSummary?.(state.config);
    return {
      manifest: provider.manifest,
      enabled: state.enabled,
      configured: state.configured,
      config: redactConfig(provider, state.config),
      ...(account ? { account } : {}),
    };
  }

  clearAuthKeys(id: ProviderId, keys: string[]): ProviderPublicState | null {
    const provider = PROVIDER_MAP.get(id);
    if (!provider) return null;

    const current = this.db.getProviderConfig(id);
    const merged: Record<string, unknown> = { ...(current?.config ?? {}) };
    for (const key of keys) {
      delete merged[key];
    }

    const enabled = current ? current.enabled : provider.manifest.defaultEnabled;
    this.db.upsertProviderConfig(id, enabled, merged);
    const state = this.getResolvedState(provider);
    const account = provider.getAccountSummary?.(state.config);
    return {
      manifest: provider.manifest,
      enabled: state.enabled,
      configured: state.configured,
      config: redactConfig(provider, state.config),
      ...(account ? { account } : {}),
    };
  }
}
