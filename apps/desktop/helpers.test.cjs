const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DEFAULT_DESKTOP_PREFS,
  normalizeDesktopPrefs,
  loadDesktopPrefs,
  saveDesktopPrefs,
  clampWindowBounds,
  formatTrayNowPlaying,
} = require('./helpers.cjs');

test('normalizeDesktopPrefs handles invalid inputs and validates bounds', () => {
  assert.deepEqual(normalizeDesktopPrefs(null), DEFAULT_DESKTOP_PREFS);
  assert.deepEqual(normalizeDesktopPrefs('bad'), DEFAULT_DESKTOP_PREFS);

  const custom = normalizeDesktopPrefs({
    closeToTray: false,
    glassSidebar: false,
    startHidden: true,
    bounds: { x: 100.4, y: -40.2, width: 1400.7, height: 900.1, maximized: 1 },
  });
  assert.deepEqual(custom, {
    closeToTray: false,
    glassSidebar: false,
    startHidden: true,
    bounds: { x: 100, y: -40, width: 1401, height: 900, maximized: true },
  });

  const invalidBounds = normalizeDesktopPrefs({
    bounds: { x: 0, y: 0, width: 50, height: 50 },
  });
  assert.equal(invalidBounds.bounds, null);
});

test('loadDesktopPrefs and saveDesktopPrefs roundtrip and handle corrupt JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-desktop-prefs-'));
  const filePath = path.join(dir, 'nested', 'prefs.json');

  assert.deepEqual(loadDesktopPrefs(filePath), DEFAULT_DESKTOP_PREFS);

  const saved = saveDesktopPrefs(filePath, {
    closeToTray: false,
    glassSidebar: true,
    startHidden: true,
    bounds: { x: 20, y: 30, width: 1200, height: 800, maximized: false },
  });
  assert.equal(saved.closeToTray, false);
  assert.deepEqual(loadDesktopPrefs(filePath), saved);

  fs.writeFileSync(filePath, '{not valid json', 'utf8');
  assert.deepEqual(loadDesktopPrefs(filePath), DEFAULT_DESKTOP_PREFS);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('clampWindowBounds handles multi-monitor placement and offscreen fallback', () => {
  const displays = [
    { workArea: { x: 0, y: 0, width: 1422, height: 888 } },
    { workArea: { x: -2194, y: 0, width: 2194, height: 1234 } },
  ];

  // Valid second-monitor coordinates stay on second monitor
  const onLeftMonitor = clampWindowBounds(
    { x: -1800, y: 40, width: 1280, height: 840, maximized: false },
    displays,
  );
  assert.deepEqual(onLeftMonitor, {
    x: -1800,
    y: 40,
    width: 1280,
    height: 840,
    maximized: false,
  });

  // Offscreen window resets cleanly without x/y
  const offscreen = clampWindowBounds(
    { x: 9000, y: 5000, width: 1380, height: 880, maximized: true },
    displays,
  );
  assert.equal('x' in offscreen, false);
  assert.equal('y' in offscreen, false);
  assert.equal(offscreen.maximized, false);
  assert.equal(offscreen.width, 1380);
  assert.equal(offscreen.height, 880);

  // Too-small width/height respects minimum and clamps to workArea
  const oversized = clampWindowBounds(
    { x: 0, y: 0, width: 3000, height: 2000, maximized: false },
    displays,
  );
  assert.deepEqual(oversized, {
    x: 0,
    y: 0,
    width: 1422,
    height: 888,
    maximized: false,
  });
});

test('formatTrayNowPlaying formats idle, playing, paused, and truncates long labels', () => {
  assert.deepEqual(formatTrayNowPlaying({}, 'en-US'), {
    tooltip: 'Aoko Music · Not playing',
    statusLabel: 'Aoko Music · Not playing',
  });
  assert.deepEqual(formatTrayNowPlaying({ title: '', isPlaying: false }), {
    tooltip: 'Aoko Music · 未播放',
    statusLabel: 'Aoko Music · 未播放',
  });

  const playing = formatTrayNowPlaying({
    title: 'Bohemian Rhapsody',
    artist: 'Queen',
    isPlaying: true,
  });
  assert.equal(playing.statusLabel, '▶ Bohemian Rhapsody — Queen');
  assert.equal(playing.tooltip, 'Aoko Music · ▶ Bohemian Rhapsody — Queen');

  const pausedLong = formatTrayNowPlaying({
    title: 'A Very Long Track Title That Exceeds Reasonable Tray Width Limits Quickly',
    artist: 'An Extremely Long Artist Name Too',
    isPlaying: false,
  });
  assert.ok(pausedLong.statusLabel.startsWith('⏸ '));
  assert.ok(pausedLong.statusLabel.length <= 50);
  assert.ok(pausedLong.tooltip.includes('…'));
});
