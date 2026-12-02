export interface SkyWeatherSnapshot {
  ok: boolean;
  source: 'open-meteo' | 'fallback';
  city?: string;
  cloudCover: number; // 0..1
  windSpeedKmh: number;
  temperatureC?: number;
  weatherCode?: number;
  weatherLabel: string;
  isDay?: boolean;
  sunriseHour?: number;
  sunsetHour?: number;
  fetchedAt: string;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
let cachedSnapshot: { data: SkyWeatherSnapshot; expiresAt: number } | null = null;
let inflight: Promise<SkyWeatherSnapshot> | null = null;

function mapWmoWeatherLabel(code?: number): string {
  if (typeof code !== 'number' || !Number.isFinite(code)) return '微云';
  if (code === 0) return '晴朗';
  if (code === 1) return '少云';
  if (code === 2) return '多云';
  if (code === 3) return '阴天';
  if (code === 45 || code === 48) return '薄雾';
  if (code >= 51 && code <= 57) return '细雨';
  if (code >= 61 && code <= 67) return '小雨';
  if (code >= 71 && code <= 77) return '降雪';
  if (code >= 80 && code <= 82) return '阵雨';
  if (code >= 85 && code <= 86) return '阵雪';
  if (code >= 95) return '雷雨';
  return '多云';
}

function parseIsoClockHour(iso?: string): number | undefined {
  if (!iso || typeof iso !== 'string') return undefined;
  const match = iso.match(/T(\d{2}):(\d{2})/);
  if (!match) return undefined;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return undefined;
  return h + m / 60;
}

async function resolveApproxLocation(): Promise<{
  latitude: number;
  longitude: number;
  city?: string;
} | null> {
  const providers: Array<() => Promise<{ latitude: number; longitude: number; city?: string } | null>> = [
    async () => {
      const res = await fetch('https://ipwho.is/', {
        signal: AbortSignal.timeout(2800),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        success?: boolean;
        latitude?: number;
        longitude?: number;
        city?: string;
      };
      if (
        json.success === false ||
        typeof json.latitude !== 'number' ||
        typeof json.longitude !== 'number'
      ) {
        return null;
      }
      return {
        latitude: json.latitude,
        longitude: json.longitude,
        city: typeof json.city === 'string' && json.city ? json.city : undefined,
      };
    },
    async () => {
      const res = await fetch('https://get.geojs.io/v1/ip/geo.json', {
        signal: AbortSignal.timeout(2800),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        latitude?: string | number;
        longitude?: string | number;
        city?: string;
      };
      const lat = Number(json.latitude);
      const lon = Number(json.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return {
        latitude: lat,
        longitude: lon,
        city: typeof json.city === 'string' && json.city ? json.city : undefined,
      };
    },
  ];

  for (const probe of providers) {
    try {
      const loc = await probe();
      if (loc) return loc;
    } catch {
      // try next geolocation probe silently
    }
  }
  return null;
}

function makeFallbackSnapshot(): SkyWeatherSnapshot {
  return {
    ok: false,
    source: 'fallback',
    cloudCover: 0.42,
    windSpeedKmh: 9,
    weatherLabel: '微云',
    fetchedAt: new Date().toISOString(),
  };
}

async function fetchLiveSkyWeather(): Promise<SkyWeatherSnapshot> {
  try {
    const loc = await resolveApproxLocation();
    if (!loc) return makeFallbackSnapshot();

    const params = new URLSearchParams({
      latitude: loc.latitude.toFixed(4),
      longitude: loc.longitude.toFixed(4),
      current: 'cloud_cover,wind_speed_10m,temperature_2m,weather_code,is_day',
      daily: 'sunrise,sunset',
      timezone: 'auto',
      forecast_days: '1',
    });

    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?${params.toString()}`,
      { signal: AbortSignal.timeout(3500) },
    );
    if (!res.ok) return makeFallbackSnapshot();

    const data = (await res.json()) as {
      current?: {
        cloud_cover?: number;
        wind_speed_10m?: number;
        temperature_2m?: number;
        weather_code?: number;
        is_day?: number;
      };
      daily?: {
        sunrise?: string[];
        sunset?: string[];
      };
    };

    const cur = data.current;
    if (!cur) return makeFallbackSnapshot();

    const rawCloud = typeof cur.cloud_cover === 'number' ? cur.cloud_cover : 42;
    const rawWind = typeof cur.wind_speed_10m === 'number' ? cur.wind_speed_10m : 9;
    const code = typeof cur.weather_code === 'number' ? cur.weather_code : undefined;

    return {
      ok: true,
      source: 'open-meteo',
      city: loc.city,
      cloudCover: Math.max(0, Math.min(1, rawCloud / 100)),
      windSpeedKmh: Math.max(0, Math.min(120, rawWind)),
      temperatureC:
        typeof cur.temperature_2m === 'number'
          ? Math.round(cur.temperature_2m)
          : undefined,
      weatherCode: code,
      weatherLabel: mapWmoWeatherLabel(code),
      isDay: typeof cur.is_day === 'number' ? cur.is_day === 1 : undefined,
      sunriseHour: parseIsoClockHour(data.daily?.sunrise?.[0]),
      sunsetHour: parseIsoClockHour(data.daily?.sunset?.[0]),
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return makeFallbackSnapshot();
  }
}

export async function getSkyWeatherSnapshot(
  forceRefresh = false,
): Promise<SkyWeatherSnapshot> {
  const now = Date.now();
  if (!forceRefresh && cachedSnapshot && cachedSnapshot.expiresAt > now) {
    return cachedSnapshot.data;
  }

  if (!forceRefresh && inflight) {
    return inflight;
  }

  const promise = fetchLiveSkyWeather().then((snapshot) => {
    // Cache successful lookups for 15 minutes; fallback cached briefly (2 minutes)
    const ttl = snapshot.ok ? CACHE_TTL_MS : 2 * 60 * 1000;
    cachedSnapshot = { data: snapshot, expiresAt: Date.now() + ttl };
    inflight = null;
    return snapshot;
  });

  inflight = promise;
  return promise;
}
