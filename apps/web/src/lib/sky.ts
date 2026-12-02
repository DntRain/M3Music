export type SkyTimeMode = 'realtime' | 'theme';

export interface SkySettings {
  enabled: boolean;
  timeMode: SkyTimeMode;
  autoTheme: boolean;
  weatherSync: boolean;
}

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

export const DEFAULT_SKY_SETTINGS: SkySettings = {
  enabled: true,
  timeMode: 'realtime',
  autoTheme: false,
  weatherSync: true,
};

export const SKY_SETTINGS_STORAGE_KEY = 'm3-sky-settings';

export function loadSkySettings(): SkySettings {
  try {
    const raw = localStorage.getItem(SKY_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SKY_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<SkySettings>;
    return {
      enabled:
        typeof parsed.enabled === 'boolean'
          ? parsed.enabled
          : DEFAULT_SKY_SETTINGS.enabled,
      timeMode: parsed.timeMode === 'theme' ? 'theme' : 'realtime',
      autoTheme:
        typeof parsed.autoTheme === 'boolean'
          ? parsed.autoTheme
          : DEFAULT_SKY_SETTINGS.autoTheme,
      weatherSync:
        typeof parsed.weatherSync === 'boolean'
          ? parsed.weatherSync
          : DEFAULT_SKY_SETTINGS.weatherSync,
    };
  } catch {
    return DEFAULT_SKY_SETTINGS;
  }
}

export function saveSkySettings(settings: SkySettings): void {
  try {
    localStorage.setItem(SKY_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function getCurrentLocalHour(now = new Date()): number {
  return now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
}

export function getExpectedThemeForHour(
  hour: number,
  sunriseHour = 6.5,
  sunsetHour = 18.5,
): 'light' | 'dark' {
  return hour >= sunriseHour && hour < sunsetHour ? 'light' : 'dark';
}

export type RgbVec = [number, number, number];

export interface SkyPalette {
  zenith: RgbVec;
  mid: RgbVec;
  horizon: RgbVec;
  glowColor: RgbVec;
  cloudLit: RgbVec;
  cloudShadow: RgbVec;
  sunPos: [number, number]; // normalized screen space (0..1)
  glowStrength: number;
  starStrength: number;
  phaseLabel: string;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec(a: RgbVec, b: RgbVec, t: number): RgbVec {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function blendPalettes(
  a: Omit<SkyPalette, 'phaseLabel'>,
  b: Omit<SkyPalette, 'phaseLabel'>,
  t: number,
  phaseLabel: string,
): SkyPalette {
  const k = clamp01(t);
  return {
    zenith: lerpVec(a.zenith, b.zenith, k),
    mid: lerpVec(a.mid, b.mid, k),
    horizon: lerpVec(a.horizon, b.horizon, k),
    glowColor: lerpVec(a.glowColor, b.glowColor, k),
    cloudLit: lerpVec(a.cloudLit, b.cloudLit, k),
    cloudShadow: lerpVec(a.cloudShadow, b.cloudShadow, k),
    sunPos: [lerp(a.sunPos[0], b.sunPos[0], k), lerp(a.sunPos[1], b.sunPos[1], k)],
    glowStrength: lerp(a.glowStrength, b.glowStrength, k),
    starStrength: lerp(a.starStrength, b.starStrength, k),
    phaseLabel,
  };
}

// Painterly Hark-harmonized atmospheric keyframes (linear-ish sRGB 0..1)
// Carefully calibrated to keep pure white / pure charcoal neutral glass high-contrast.

// --- LIGHT THEME ATMOSPHERIC KEYFRAMES ---
const LIGHT_DAWN: Omit<SkyPalette, 'phaseLabel'> = {
  zenith: [0.49, 0.56, 0.67],
  mid: [0.64, 0.69, 0.76],
  horizon: [0.85, 0.79, 0.77],
  glowColor: [0.96, 0.85, 0.76],
  cloudLit: [0.96, 0.93, 0.91],
  cloudShadow: [0.64, 0.68, 0.76],
  sunPos: [0.24, 0.24],
  glowStrength: 0.42,
  starStrength: 0.0,
};

const LIGHT_MORNING: Omit<SkyPalette, 'phaseLabel'> = {
  zenith: [0.47, 0.58, 0.69],
  mid: [0.60, 0.68, 0.76],
  horizon: [0.78, 0.81, 0.84],
  glowColor: [0.95, 0.93, 0.88],
  cloudLit: [0.96, 0.97, 0.98],
  cloudShadow: [0.65, 0.72, 0.79],
  sunPos: [0.32, 0.46],
  glowStrength: 0.3,
  starStrength: 0.0,
};

const LIGHT_MIDDAY: Omit<SkyPalette, 'phaseLabel'> = {
  zenith: [0.45, 0.57, 0.69],
  mid: [0.58, 0.67, 0.75],
  horizon: [0.74, 0.79, 0.83],
  glowColor: [0.94, 0.95, 0.94],
  cloudLit: [0.97, 0.98, 0.99],
  cloudShadow: [0.63, 0.71, 0.78],
  sunPos: [0.52, 0.66],
  glowStrength: 0.24,
  starStrength: 0.0,
};

const LIGHT_GOLDEN: Omit<SkyPalette, 'phaseLabel'> = {
  zenith: [0.45, 0.54, 0.65],
  mid: [0.61, 0.66, 0.72],
  horizon: [0.84, 0.78, 0.71],
  glowColor: [0.97, 0.84, 0.69],
  cloudLit: [0.97, 0.92, 0.87],
  cloudShadow: [0.61, 0.65, 0.72],
  sunPos: [0.76, 0.28],
  glowStrength: 0.44,
  starStrength: 0.0,
};

const LIGHT_MISTY_EVE: Omit<SkyPalette, 'phaseLabel'> = {
  zenith: [0.48, 0.56, 0.66],
  mid: [0.61, 0.67, 0.74],
  horizon: [0.76, 0.78, 0.81],
  glowColor: [0.88, 0.88, 0.91],
  cloudLit: [0.92, 0.94, 0.96],
  cloudShadow: [0.61, 0.67, 0.74],
  sunPos: [0.68, 0.42],
  glowStrength: 0.22,
  starStrength: 0.0,
};

// --- DARK THEME ATMOSPHERIC KEYFRAMES ---
const DARK_DUSK: Omit<SkyPalette, 'phaseLabel'> = {
  zenith: [0.085, 0.11, 0.17],
  mid: [0.145, 0.185, 0.265],
  horizon: [0.31, 0.27, 0.33],
  glowColor: [0.68, 0.46, 0.42],
  cloudLit: [0.48, 0.42, 0.47],
  cloudShadow: [0.11, 0.14, 0.21],
  sunPos: [0.76, 0.18],
  glowStrength: 0.38,
  starStrength: 0.26,
};

const DARK_TWILIGHT: Omit<SkyPalette, 'phaseLabel'> = {
  zenith: [0.075, 0.10, 0.148],
  mid: [0.12, 0.16, 0.23],
  horizon: [0.23, 0.275, 0.345],
  glowColor: [0.42, 0.48, 0.62],
  cloudLit: [0.32, 0.38, 0.48],
  cloudShadow: [0.095, 0.125, 0.185],
  sunPos: [0.72, 0.44],
  glowStrength: 0.24,
  starStrength: 0.52,
};

const DARK_MIDNIGHT: Omit<SkyPalette, 'phaseLabel'> = {
  zenith: [0.055, 0.078, 0.122],
  mid: [0.095, 0.135, 0.205],
  horizon: [0.175, 0.225, 0.305],
  glowColor: [0.46, 0.56, 0.72],
  cloudLit: [0.26, 0.33, 0.43],
  cloudShadow: [0.075, 0.105, 0.16],
  sunPos: [0.64, 0.62],
  glowStrength: 0.22,
  starStrength: 0.85,
};

const DARK_PREDAWN: Omit<SkyPalette, 'phaseLabel'> = {
  zenith: [0.075, 0.102, 0.162],
  mid: [0.14, 0.178, 0.262],
  horizon: [0.29, 0.285, 0.365],
  glowColor: [0.62, 0.50, 0.54],
  cloudLit: [0.42, 0.41, 0.49],
  cloudShadow: [0.10, 0.13, 0.20],
  sunPos: [0.26, 0.20],
  glowStrength: 0.34,
  starStrength: 0.42,
};

export function resolveSkyPalette(
  hour: number,
  theme: 'dark' | 'light',
  timeMode: SkyTimeMode,
): SkyPalette {
  const h = ((hour % 24) + 24) % 24;

  if (timeMode === 'theme') {
    return theme === 'light'
      ? { ...LIGHT_MORNING, phaseLabel: '晴岚雾空' }
      : { ...DARK_TWILIGHT, phaseLabel: '静谧暮色' };
  }

  if (theme === 'light') {
    if (h >= 5 && h < 8) {
      return blendPalettes(LIGHT_DAWN, LIGHT_MORNING, (h - 5) / 3, '拂晓微光');
    }
    if (h >= 8 && h < 12) {
      return blendPalettes(LIGHT_MORNING, LIGHT_MIDDAY, (h - 8) / 4, '清冽晨空');
    }
    if (h >= 12 && h < 16) {
      return blendPalettes(LIGHT_MIDDAY, LIGHT_GOLDEN, (h - 12) / 4 * 0.45, '晴岚午空');
    }
    if (h >= 16 && h < 19.5) {
      const t = (h - 16) / 3.5;
      return blendPalettes(
        blendPalettes(LIGHT_MIDDAY, LIGHT_GOLDEN, 0.45, ''),
        LIGHT_GOLDEN,
        t,
        '暖金暮光',
      );
    }
    if (h >= 19.5 && h < 21.5) {
      return blendPalettes(
        LIGHT_GOLDEN,
        LIGHT_MISTY_EVE,
        (h - 19.5) / 2,
        '薄暮银岚',
      );
    }
    if (h >= 3.5 && h < 5) {
      return blendPalettes(LIGHT_MISTY_EVE, LIGHT_DAWN, (h - 3.5) / 1.5, '微明晨岚');
    }
    return { ...LIGHT_MISTY_EVE, phaseLabel: '月白微雾' };
  }

  // Dark theme harmonized with real clock
  if (h >= 17 && h < 19.5) {
    return blendPalettes(DARK_TWILIGHT, DARK_DUSK, (h - 17) / 2.5, '黄昏晚霞');
  }
  if (h >= 19.5 && h < 21.5) {
    return blendPalettes(DARK_DUSK, DARK_MIDNIGHT, (h - 19.5) / 2, '深蓝暮色');
  }
  if (h >= 21.5 || h < 4) {
    return { ...DARK_MIDNIGHT, phaseLabel: '静谧星空' };
  }
  if (h >= 4 && h < 6.5) {
    return blendPalettes(DARK_MIDNIGHT, DARK_PREDAWN, (h - 4) / 2.5, '破晓星幕');
  }
  if (h >= 6.5 && h < 9) {
    return blendPalettes(DARK_PREDAWN, DARK_TWILIGHT, (h - 6.5) / 2.5, '幽蓝晨暮');
  }
  return { ...DARK_TWILIGHT, phaseLabel: '深岚暮色' };
}
