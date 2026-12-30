import { buildCanonicalTrack, type CanonicalTrack, type QQPersonalFeed } from '@m3/shared';
import { fetchQQDiscovery, hasQQAuth, qqMusicProvider, qqPersonalKey } from '../providers/qqmusic.js';
import type { ProviderRegistry } from '../providers/registry.js';

interface Entry {
  key: string;
  loggedIn: boolean;
  expires: number;
  pending: boolean;
  tracks: Promise<CanonicalTrack[]>;
}

// Keep personal results out of the public charts and their persistent SQLite cache.
const caches = new WeakMap<ProviderRegistry, Partial<Record<QQPersonalFeed, Entry>>>();

export async function getQQPersonalTracks(
  registry: ProviderRegistry,
  kind: QQPersonalFeed,
  options: { refresh?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<CanonicalTrack[]> {
  const { enabled, config } = registry.getResolvedState(qqMusicProvider);
  const key = qqPersonalKey(config);
  if (!enabled) throw new Error('请先在音源设置中启用 QQ音乐。');
  if (!key) throw new Error('尚未配置 QQ音乐个性化推荐密钥，请前往音源设置。');
  const loggedIn = hasQQAuth(config);
  const cache = caches.get(registry) ?? {};
  caches.set(registry, cache);
  const current = cache[kind];
  if (current && current.key === key && current.loggedIn === loggedIn &&
      (current.pending || (!options.refresh && Date.now() < current.expires))) {
    return current.tracks;
  }

  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  const entry: Entry = {
    key, loggedIn, pending: true,
    expires: kind === 'daily' ? midnight.getTime() : Date.now() + 10 * 60_000,
    tracks: fetchQQDiscovery(kind, key, loggedIn, options.fetchImpl ?? fetch)
      .then(({ items }) => items.map((item) => buildCanonicalTrack([item]))),
  };
  cache[kind] = entry;
  try {
    return await entry.tracks;
  } catch (error) {
    if (cache[kind] === entry) delete cache[kind];
    throw error;
  } finally {
    entry.pending = false;
  }
}
