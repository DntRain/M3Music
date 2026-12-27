const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_DESKTOP_PREFS = Object.freeze({
  closeToTray: true,
  glassSidebar: false,
  startHidden: false,
  bounds: null,
});

const DEFAULT_WINDOW_SIZE = Object.freeze({
  width: 1380,
  height: 880,
  minWidth: 960,
  minHeight: 640,
});

function normalizeBounds(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const width = Number(raw.width);
  const height = Number(raw.height);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width < 400 || height < 300 || width > 10000 || height > 10000) {
    return null;
  }

  const out = {
    width: Math.round(width),
    height: Math.round(height),
    maximized: Boolean(raw.maximized),
  };

  const x = Number(raw.x);
  const y = Number(raw.y);
  if (Number.isFinite(x) && Number.isFinite(y)) {
    out.x = Math.round(x);
    out.y = Math.round(y);
  }
  return out;
}

function normalizeDesktopPrefs(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_DESKTOP_PREFS };
  }
  return {
    closeToTray:
      typeof raw.closeToTray === 'boolean'
        ? raw.closeToTray
        : DEFAULT_DESKTOP_PREFS.closeToTray,
    glassSidebar:
      typeof raw.glassSidebar === 'boolean'
        ? raw.glassSidebar
        : DEFAULT_DESKTOP_PREFS.glassSidebar,
    startHidden:
      typeof raw.startHidden === 'boolean'
        ? raw.startHidden
        : DEFAULT_DESKTOP_PREFS.startHidden,
    bounds: normalizeBounds(raw.bounds),
  };
}

function loadDesktopPrefs(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return { ...DEFAULT_DESKTOP_PREFS };
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return normalizeDesktopPrefs(raw);
  } catch {
    return { ...DEFAULT_DESKTOP_PREFS };
  }
}

function saveDesktopPrefs(filePath, prefs) {
  if (!filePath) return normalizeDesktopPrefs(prefs);
  const normalized = normalizeDesktopPrefs(prefs);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
  return normalized;
}

function clampWindowBounds(bounds, displays, defaults = DEFAULT_WINDOW_SIZE) {
  const minW = defaults.minWidth || DEFAULT_WINDOW_SIZE.minWidth;
  const minH = defaults.minHeight || DEFAULT_WINDOW_SIZE.minHeight;
  const defW = defaults.width || DEFAULT_WINDOW_SIZE.width;
  const defH = defaults.height || DEFAULT_WINDOW_SIZE.height;

  const fallback = {
    width: Math.max(minW, defW),
    height: Math.max(minH, defH),
    maximized: false,
  };

  const normalized = normalizeBounds(bounds);
  if (!normalized) return fallback;

  const displayList = Array.isArray(displays) ? displays : [];
  const validAreas = displayList
    .map((d) => (d && (d.workArea || d.bounds)) || null)
    .filter(
      (a) =>
        a &&
        Number.isFinite(a.x) &&
        Number.isFinite(a.y) &&
        Number.isFinite(a.width) &&
        Number.isFinite(a.height) &&
        a.width > 0 &&
        a.height > 0,
    );

  if (validAreas.length === 0) {
    return {
      width: Math.max(minW, normalized.width),
      height: Math.max(minH, normalized.height),
      ...(typeof normalized.x === 'number' && typeof normalized.y === 'number'
        ? { x: normalized.x, y: normalized.y }
        : {}),
      maximized: normalized.maximized,
    };
  }

  if (typeof normalized.x !== 'number' || typeof normalized.y !== 'number') {
    const primary = validAreas[0];
    return {
      width: Math.min(Math.max(minW, normalized.width), primary.width),
      height: Math.min(Math.max(minH, normalized.height), primary.height),
      maximized: normalized.maximized,
    };
  }

  let bestArea = null;
  let bestOverlap = 0;

  for (const area of validAreas) {
    const ix = Math.max(normalized.x, area.x);
    const iy = Math.max(normalized.y, area.y);
    const ir = Math.min(normalized.x + normalized.width, area.x + area.width);
    const ib = Math.min(normalized.y + normalized.height, area.y + area.height);
    const iw = ir - ix;
    const ih = ib - iy;
    if (iw >= 120 && ih >= 80) {
      const overlap = iw * ih;
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestArea = area;
      }
    }
  }

  if (!bestArea) {
    const primary = validAreas[0];
    return {
      width: Math.min(fallback.width, Math.max(minW, primary.width)),
      height: Math.min(fallback.height, Math.max(minH, primary.height)),
      maximized: false,
    };
  }

  const width = Math.min(
    Math.max(minW, normalized.width),
    Math.max(minW, bestArea.width),
  );
  const height = Math.min(
    Math.max(minH, normalized.height),
    Math.max(minH, bestArea.height),
  );
  const maxX = Math.max(bestArea.x, bestArea.x + bestArea.width - width);
  const maxY = Math.max(bestArea.y, bestArea.y + bestArea.height - height);
  const x = Math.min(Math.max(normalized.x, bestArea.x), maxX);
  const y = Math.min(Math.max(normalized.y, bestArea.y), maxY);

  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    maximized: normalized.maximized,
  };
}

function truncateText(text, maxLen) {
  const str = String(text || '').trim().replace(/\s+/g, ' ');
  if (str.length <= maxLen) return str;
  return `${str.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function formatTrayNowPlaying(state, language = 'zh-CN') {
  const title = state && typeof state.title === 'string' ? state.title.trim() : '';
  const artist =
    state && typeof state.artist === 'string' ? state.artist.trim() : '';
  const isPlaying = Boolean(state && state.isPlaying);

  if (!title) {
    const idle = language === 'en-US' ? 'Aoko Music · Not playing' : 'Aoko Music · 未播放';
    return { tooltip: idle, statusLabel: idle };
  }

  const prefix = isPlaying ? '▶' : '⏸';
  const shortTitle = truncateText(title, 34);
  const shortArtist = truncateText(artist, 24);
  const trackText = shortArtist ? `${shortTitle} — ${shortArtist}` : shortTitle;
  const statusLabel = `${prefix} ${truncateText(trackText, 46)}`;
  const tooltip = `Aoko Music · ${prefix} ${truncateText(trackText, 64)}`;

  return { tooltip, statusLabel };
}

module.exports = {
  DEFAULT_DESKTOP_PREFS,
  DEFAULT_WINDOW_SIZE,
  normalizeDesktopPrefs,
  loadDesktopPrefs,
  saveDesktopPrefs,
  clampWindowBounds,
  formatTrayNowPlaying,
};
