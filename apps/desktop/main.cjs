const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  screen,
  session,
  shell,
} = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const {
  DEFAULT_DESKTOP_PREFS,
  loadDesktopPrefs,
  saveDesktopPrefs,
  clampWindowBounds,
  formatTrayNowPlaying,
} = require('./helpers.cjs');

const TITLEBAR_COLOR = '#01000000';
const TITLEBAR_HEIGHT = 40;
const TITLEBAR_DARK_SYMBOL_COLOR = '#f8fafc';
const TITLEBAR_LIGHT_SYMBOL_COLOR = '#1f2937';

const CHROME_UA = process.platform === 'win32'
  ? `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`
  : 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function detectWidevineCdm() {
  const dirs = [
    '/opt/google/chrome/WidevineCdm',
    '/usr/lib/chromium/WidevineCdm',
    '/opt/brave.com/brave/WidevineCdm',
    '/opt/vivaldi/WidevineCdm',
  ];
  for (const dir of dirs) {
    try {
      const soPath = path.join(dir, '_platform_specific/linux_x64/libwidevinecdm.so');
      const manifestPath = path.join(dir, 'manifest.json');
      if (fs.existsSync(soPath) && fs.existsSync(manifestPath)) {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (typeof manifest?.version === 'string' && manifest.version) {
          return { path: soPath, version: manifest.version };
        }
      }
    } catch {
      // ignore malformed manifest
    }
  }
  return null;
}

if (process.platform === 'linux') {
  const wv = detectWidevineCdm();
  if (wv) {
    app.commandLine.appendSwitch('widevine-cdm-path', wv.path);
    app.commandLine.appendSwitch('widevine-cdm-version', wv.version);
  }
}

function getWindowTitleBarOptions(isDark) {
  if (process.platform === 'darwin') {
    return {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 19 },
    };
  }
  return {
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: TITLEBAR_COLOR,
      height: TITLEBAR_HEIGHT,
      symbolColor: isDark
        ? TITLEBAR_DARK_SYMBOL_COLOR
        : TITLEBAR_LIGHT_SYMBOL_COLOR,
    },
  };
}

let serverProc = null;
let mprisProc = null;
let mprisEnabled = true;
let mprisStdoutBuf = '';
let mainWindow = null;
let tray = null;
let trayIdleIcon = null;
let trayPlayingIcon = null;
let isQuitting = false;
let prefsPath = '';
let desktopPrefs = { ...DEFAULT_DESKTOP_PREFS };
let language = 'zh-CN';
const uiText = (zh, en) => language === 'en-US' ? en : zh;
let playbackState = {
  trackId: '',
  title: '',
  artist: '',
  album: '',
  artUrl: '',
  provider: '',
  isPlaying: false,
  positionMs: 0,
  durationMs: 0,
  playMode: 'order',
  volume: 0.85,
  canGoNext: false,
  canGoPrevious: false,
};
let saveBoundsTimer = null;

function pushStateToMpris() {
  if (!mprisProc || mprisProc.killed || !mprisProc.stdin || !mprisProc.stdin.writable) {
    return;
  }
  try {
    mprisProc.stdin.write(`${JSON.stringify(playbackState)}\n`);
  } catch {
    // ignore broken pipe during shutdown
  }
}

function stopMprisBridge() {
  if (!mprisProc) return;
  const proc = mprisProc;
  mprisProc = null;
  mprisStdoutBuf = '';
  try {
    if (proc.stdin && !proc.stdin.destroyed) {
      proc.stdin.end();
    }
    if (!proc.killed) {
      proc.kill('SIGTERM');
    }
  } catch {
    // ignore cleanup error
  }
}

function handleMprisBridgeCommand(msg) {
  if (!msg || typeof msg !== 'object') return;
  const action = msg.action;
  if (action === 'raise') {
    showAndFocusMainWindow();
    return;
  }
  if (action === 'quit') {
    isQuitting = true;
    app.quit();
    return;
  }
  if (
    action === 'play' ||
    action === 'pause' ||
    action === 'toggle-play' ||
    action === 'stop' ||
    action === 'next' ||
    action === 'prev'
  ) {
    sendToRenderer('m3:player-command', action);
    return;
  }
  if (action === 'seek-to' && typeof msg.positionMs === 'number') {
    sendToRenderer('m3:player-command', {
      type: 'seek-to',
      positionMs: msg.positionMs,
    });
    return;
  }
  if (action === 'seek-by' && typeof msg.offsetMs === 'number') {
    sendToRenderer('m3:player-command', {
      type: 'seek-by',
      offsetMs: msg.offsetMs,
    });
    return;
  }
  if (action === 'set-volume' && typeof msg.volume === 'number') {
    sendToRenderer('m3:player-command', {
      type: 'set-volume',
      volume: msg.volume,
    });
    return;
  }
  if (action === 'set-play-mode' && typeof msg.mode === 'string') {
    sendToRenderer('m3:player-command', {
      type: 'set-play-mode',
      mode: msg.mode,
    });
  }
}

function startMprisBridge() {
  if (process.platform !== 'linux' || !mprisEnabled || mprisProc) return;
  const scriptPath = path.join(__dirname, 'mpris-bridge.py');
  if (!fs.existsSync(scriptPath)) return;

  try {
    const proc = spawn('python3', [scriptPath], {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: process.env,
    });
    mprisProc = proc;
    mprisStdoutBuf = '';

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      mprisStdoutBuf += chunk;
      let nl = mprisStdoutBuf.indexOf('\n');
      while (nl !== -1) {
        const line = mprisStdoutBuf.slice(0, nl).trim();
        mprisStdoutBuf = mprisStdoutBuf.slice(nl + 1);
        if (line) {
          try {
            handleMprisBridgeCommand(JSON.parse(line));
          } catch {
            // ignore malformed JSON line
          }
        }
        nl = mprisStdoutBuf.indexOf('\n');
      }
    });

    proc.on('error', (err) => {
      console.warn('[m3-desktop] mpris bridge error:', err?.message || err);
      if (mprisProc === proc) mprisProc = null;
    });

    proc.on('exit', () => {
      if (mprisProc === proc) mprisProc = null;
    });

    pushStateToMpris();
  } catch (err) {
    console.warn('[m3-desktop] mpris bridge failed to start:', err);
  }
}

function sendToRenderer(channel, payload) {
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.webContents &&
    !mainWindow.webContents.isDestroyed()
  ) {
    mainWindow.webContents.send(channel, payload);
  }
}

function showAndFocusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
  updateTray();
}

function emitWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  sendToRenderer('m3:window-state', {
    maximized: mainWindow.isMaximized(),
    focused: mainWindow.isFocused(),
  });
}

function scheduleSaveWindowBounds() {
  if (!mainWindow || mainWindow.isDestroyed() || !prefsPath) return;
  if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
  saveBoundsTimer = setTimeout(() => {
    saveBoundsTimer = null;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const maximized = mainWindow.isMaximized();
    const rect = maximized
      ? mainWindow.getNormalBounds()
      : mainWindow.getBounds();
    if (!rect || rect.width < 400 || rect.height < 300) return;
    desktopPrefs = saveDesktopPrefs(prefsPath, {
      ...desktopPrefs,
      bounds: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        maximized,
      },
    });
  }, 300);
}

function updateTray() {
  if (!tray || tray.isDestroyed()) return;
  const { tooltip, statusLabel } = formatTrayNowPlaying(playbackState, language);
  const icon =
    playbackState.isPlaying && trayPlayingIcon ? trayPlayingIcon : trayIdleIcon;
  if (icon && !icon.isEmpty()) {
    tray.setImage(icon);
  }
  tray.setToolTip(tooltip);

  const visible = Boolean(
    mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible(),
  );

  const contextMenu = Menu.buildFromTemplate([
    { label: statusLabel, enabled: false },
    { type: 'separator' },
    {
      label: playbackState.isPlaying ? uiText('暂停播放', 'Pause') : uiText('继续播放', 'Resume'),
      click: () => sendToRenderer('m3:player-command', 'toggle-play'),
    },
    {
      label: uiText('上一首', 'Previous track'),
      click: () => sendToRenderer('m3:player-command', 'prev'),
    },
    {
      label: uiText('下一首', 'Next track'),
      click: () => sendToRenderer('m3:player-command', 'next'),
    },
    { type: 'separator' },
    {
      label: visible ? uiText('隐藏到托盘', 'Hide in tray') : uiText('显示窗口', 'Show window'),
      click: () => {
        if (visible && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.hide();
          updateTray();
        } else {
          showAndFocusMainWindow();
        }
      },
    },
    {
      label: uiText('命令面板', 'Command palette') + (process.platform === 'darwin' ? ' (⌘K)' : ' (Ctrl+K)'),
      click: () => {
        showAndFocusMainWindow();
        sendToRenderer('m3:player-command', 'open-palette');
      },
    },
    {
      label: uiText('关闭时最小化到托盘', 'Minimize to tray on close'),
      type: 'checkbox',
      checked: desktopPrefs.closeToTray,
      click: (menuItem) => {
        desktopPrefs = saveDesktopPrefs(prefsPath, {
          ...desktopPrefs,
          closeToTray: Boolean(menuItem.checked),
        });
        sendToRenderer('m3:desktop-prefs-changed', desktopPrefs);
        updateTray();
      },
    },
    { type: 'separator' },
    {
      label: uiText('退出 Aoko Music', 'Quit Aoko Music'),
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
}

function setupTray() {
  try {
    const idlePath = path.join(__dirname, 'assets', 'tray.png');
    const playingPath = path.join(__dirname, 'assets', 'tray-playing.png');
    trayIdleIcon = nativeImage.createFromPath(idlePath);
    trayPlayingIcon = nativeImage.createFromPath(playingPath);
    if (trayIdleIcon.isEmpty()) return;

    tray = new Tray(trayIdleIcon);
    tray.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (
        mainWindow.isVisible() &&
        !mainWindow.isMinimized() &&
        mainWindow.isFocused()
      ) {
        mainWindow.hide();
        updateTray();
      } else {
        showAndFocusMainWindow();
      }
    });
    updateTray();
  } catch (err) {
    console.warn('[m3-desktop] tray init failed:', err);
  }
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.ikkox.aoko.music');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const hasToggle = Array.isArray(argv) && argv.includes('--toggle');
    if (
      hasToggle &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      mainWindow.isVisible() &&
      mainWindow.isFocused()
    ) {
      mainWindow.hide();
      updateTray();
      return;
    }
    showAndFocusMainWindow();
  });
}

if (process.platform === 'linux') {
  app.commandLine.appendSwitch('class', 'm3-music');
  // Avoid duplicate generic chromium.instanceXXXX MPRIS alongside org.mpris.MediaPlayer2.m3
  app.commandLine.appendSwitch('disable-features', 'MediaSessionService');
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
}
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
nativeTheme.themeSource = 'dark';

function findFreePort(preferred = 3348) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', () => {
      const srv2 = net.createServer();
      srv2.unref();
      srv2.listen(0, '127.0.0.1', () => {
        const addr = srv2.address();
        srv2.close(() => resolve(addr.port));
      });
    });
    srv.listen(preferred, '127.0.0.1', () => {
      srv.close(() => resolve(preferred));
    });
  });
}

async function waitForHealth(port, timeoutMs = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok && (await res.json()).service === 'm3-server') return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Aoko Music server failed to start in time');
}

function cookiesToHeader(cookies) {
  const map = new Map();
  for (const c of cookies) {
    if (c.name && c.value !== undefined) {
      map.set(c.name, c.value);
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

const LOGIN_SPECS = {
  qqmusic: {
    url: 'https://y.qq.com/',
    partition: 'persist:m3-qqmusic',
    get title() { return uiText('登录 QQ音乐', 'Sign in to QQ Music'); },
    appHostSuffix: 'y.qq.com',
  },
  bilibili: {
    url: 'https://passport.bilibili.com/login',
    partition: 'persist:m3-bilibili',
    get title() { return uiText('登录 Bilibili', 'Sign in to Bilibili'); },
    appHostSuffix: 'bilibili.com',
  },
  ytmusic: {
    url: 'https://music.youtube.com/',
    partition: null,
    get title() { return uiText('登录 YouTube Music', 'Sign in to YouTube Music'); },
    appHostSuffix: 'music.youtube.com',
  },
  apple: {
    url: 'https://music.apple.com/',
    partition: 'persist:m3-apple',
    get title() { return uiText('登录 Apple Music', 'Sign in to Apple Music'); },
    appHostSuffix: 'music.apple.com',
  },
};

async function extractCredentials(provider, ses, appleCapture) {
  const allCookies = await ses.cookies.get({});
  if (provider === 'qqmusic') {
    const matched = allCookies.filter((c) => c.domain.includes('qq.com'));
    const hasKey = matched.some(
      (c) => (c.name === 'qm_keyst' || c.name === 'qqmusic_key') && c.value,
    );
    if (!hasKey) return null;
    const cookie = cookiesToHeader(matched);
    const uinCookie = matched.find(
      (c) =>
        (c.name === 'uin' || c.name === 'p_uin' || c.name === 'wxuin') &&
        c.value,
    );
    const uin = uinCookie
      ? uinCookie.value.replace(/^o0*(?=\d)/i, '')
      : undefined;
    return uin ? { cookie, uin } : { cookie };
  }

  if (provider === 'bilibili') {
    const matched = allCookies.filter((c) =>
      c.domain.includes('bilibili.com'),
    );
    const hasSess = matched.some((c) => c.name === 'SESSDATA' && c.value);
    if (!hasSess) return null;
    return { cookie: cookiesToHeader(matched) };
  }

  if (provider === 'ytmusic') {
    const matched = allCookies.filter((c) => c.domain.includes('youtube.com'));
    const hasSapisid = matched.some(
      (c) =>
        (c.name === 'SAPISID' || c.name === '__Secure-3PAPISID') && c.value,
    );
    if (!hasSapisid) return null;
    return { cookie: cookiesToHeader(matched) };
  }

  if (provider === 'apple') {
    const cookieMut = allCookies.find(
      (c) => c.domain.includes('apple.com') && c.name === 'media-user-token',
    )?.value;
    const mediaUserToken = appleCapture.mediaUserToken || cookieMut || '';
    const developerToken = appleCapture.developerToken || '';
    if (!mediaUserToken || !developerToken) return null;
    return { mediaUserToken, developerToken };
  }

  return null;
}

function isOnAppHost(currentUrl, suffix) {
  try {
    const u = new URL(currentUrl);
    if (
      u.hostname === 'accounts.google.com' ||
      u.hostname === 'appleid.apple.com' ||
      u.hostname === 'idmsa.apple.com' ||
      u.hostname.endsWith('.ptlogin2.qq.com') ||
      u.hostname === 'ptlogin2.qq.com' ||
      u.hostname === 'open.weixin.qq.com'
    ) {
      return false;
    }
    return u.hostname === suffix || u.hostname.endsWith(`.${suffix}`);
  } catch {
    return false;
  }
}

let activeLoginWin = null;

const ALLOWED_EXTERNAL_HOSTS = new Set([
  'accounts.google.com',
  'aistudio.google.com',
  'console.cloud.google.com',
  'openrouter.ai',
  'y.qq.com',
  'passport.bilibili.com',
  'music.youtube.com',
  'music.apple.com',
]);

async function openProviderLoginWindow(provider) {
  if (provider === 'ytmusic') {
    return {
      ok: false,
      error: uiText('Google 禁止嵌入式窗口登录，请使用默认浏览器 OAuth 登录', 'Use your default browser to sign in with Google OAuth.'),
    };
  }
  const spec = LOGIN_SPECS[provider];
  if (!spec) {
    return { ok: false, error: 'Unsupported provider' };
  }

  if (activeLoginWin && !activeLoginWin.isDestroyed()) {
    activeLoginWin.focus();
    return { ok: false, cancelled: true };
  }

  const ses = spec.partition
    ? session.fromPartition(spec.partition)
    : session.defaultSession;

  const appleCapture = { developerToken: '', mediaUserToken: '' };
  const initialCreds = await extractCredentials(provider, ses, appleCapture);
  const initialFingerprint = initialCreds ? JSON.stringify(initialCreds) : '';

  if (provider === 'apple') {
    ses.webRequest.onBeforeSendHeaders(
      { urls: ['https://amp-api.music.apple.com/*'] },
      (details, callback) => {
        const reqHeaders = details.requestHeaders || {};
        for (const [k, v] of Object.entries(reqHeaders)) {
          const lower = k.toLowerCase();
          const val = Array.isArray(v) ? v[0] : String(v || '');
          if (lower === 'authorization' && val.startsWith('Bearer ')) {
            appleCapture.developerToken = val.slice(7).trim();
          } else if (lower === 'media-user-token' && val.trim()) {
            appleCapture.mediaUserToken = val.trim();
          }
        }
        callback({ requestHeaders: details.requestHeaders });
      },
    );
  }

  return new Promise((resolve) => {
    let settled = false;
    let pollTimer = null;
    let closeDelayTimer = null;

    const loginWin = new BrowserWindow({
      width: 920,
      height: 700,
      parent:
        mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
      title: spec.title,
      backgroundColor: '#111111',
      autoHideMenuBar: true,
      webPreferences: {
        ...(spec.partition ? { partition: spec.partition } : {}),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    activeLoginWin = loginWin;

    const cleanup = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (closeDelayTimer) {
        clearTimeout(closeDelayTimer);
        closeDelayTimer = null;
      }
      if (provider === 'apple') {
        try {
          ses.webRequest.onBeforeSendHeaders(null);
        } catch {
          // ignore
        }
      }
      if (activeLoginWin === loginWin) {
        activeLoginWin = null;
      }
    };

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(payload);
    };

    loginWin.webContents.setUserAgent(CHROME_UA);
    loginWin.webContents.setWindowOpenHandler(() => ({ action: 'allow' }));

    pollTimer = setInterval(() => {
      if (settled || loginWin.isDestroyed()) return;
      const curUrl = loginWin.webContents.getURL();
      if (!isOnAppHost(curUrl, spec.appHostSuffix)) return;

      void extractCredentials(provider, ses, appleCapture).then((creds) => {
        if (settled || !creds) return;
        const fp = JSON.stringify(creds);
        if (fp === initialFingerprint) return;

        if (!closeDelayTimer) {
          closeDelayTimer = setTimeout(() => {
            if (settled) return;
            void extractCredentials(provider, ses, appleCapture).then(
              (finalCreds) => {
                const chosen = finalCreds || creds;
                if (!loginWin.isDestroyed()) {
                  loginWin.close();
                }
                finish({ ok: true, credentials: chosen });
              },
            );
          }, 1200);
        }
      });
    }, 1500);

    loginWin.on('closed', () => {
      if (settled) return;
      void extractCredentials(provider, ses, appleCapture)
        .then((creds) => {
          if (creds) {
            finish({ ok: true, credentials: creds });
          } else {
            finish({ ok: false, cancelled: true });
          }
        })
        .catch(() => finish({ ok: false, cancelled: true }));
    });

    void loginWin.loadURL(spec.url, { userAgent: CHROME_UA });
  });
}

async function syncYouTubeCookies(cookieHeader) {
  const raw = String(cookieHeader || '');
  const parts = raw.split(';');
  const expirationDate = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30;
  await Promise.all(
    parts.map(async (part) => {
      const idx = part.indexOf('=');
      if (idx <= 0) return;
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (!name || !value) return;

      const base = {
        name,
        value,
        path: '/',
        secure: true,
        sameSite: 'no_restriction',
        expirationDate,
      };

      if (name.startsWith('__Host-')) {
        for (const hostUrl of [
          'https://www.youtube.com',
          'https://music.youtube.com',
        ]) {
          try {
            await session.defaultSession.cookies.set({
              url: hostUrl,
              ...base,
            });
          } catch {
            // ignore individual malformed pairs
          }
        }
        return;
      }

      try {
        await session.defaultSession.cookies.set({
          url: 'https://www.youtube.com',
          domain: '.youtube.com',
          ...base,
        });
      } catch {
        // ignore individual malformed pairs
      }
    }),
  );
  return { ok: true };
}

async function clearProviderLoginSession(provider) {
  const spec = LOGIN_SPECS[provider];
  if (!spec) return { ok: false };

  if (spec.partition) {
    const ses = session.fromPartition(spec.partition);
    await ses.clearStorageData();
  } else {
    const cookies = await session.defaultSession.cookies.get({});
    await Promise.all(
      cookies
        .filter((c) => c.domain.includes('youtube.com'))
        .map((c) => {
          const scheme = c.secure ? 'https' : 'http';
          const domain = c.domain.startsWith('.')
            ? c.domain.slice(1)
            : c.domain;
          return session.defaultSession.cookies.remove(
            `${scheme}://${domain}${c.path}`,
            c.name,
          );
        }),
    );
  }
  return { ok: true };
}

function startServer(port) {
  const env = { ...process.env, PORT: String(port) };
  const entry = app.isPackaged
    ? path.join(__dirname, 'server', 'dist', 'index.mjs')
    : path.resolve(__dirname, '../server/dist/index.js');

  if (app.isPackaged) {
    // Run the backend with Electron's own Node and SQLite runtime.
    env.ELECTRON_RUN_AS_NODE = '1';
    env.M3_DB_PATH ||= path.join(app.getPath('userData'), 'data', 'm3.db');
  }
  serverProc = spawn(app.isPackaged ? process.execPath : 'node', [entry], {
    env,
    windowsHide: true,
    stdio: 'inherit',
  });
  serverProc.once('error', handleStartupError);
  serverProc.once('exit', (code) => {
    if (!isQuitting) handleStartupError(new Error(`Aoko Music server exited (code ${code})`));
  });
}

async function createWindow() {
  const port = await findFreePort(3348);
  startServer(port);
  await waitForHealth(port);

  desktopPrefs = loadDesktopPrefs(prefsPath);
  const initialBounds = clampWindowBounds(
    desktopPrefs.bounds,
    screen.getAllDisplays(),
  );
  const startHidden = tray && (
    process.argv.includes('--hidden') ||
    process.argv.includes('--minimized') ||
    desktopPrefs.startHidden
  );

  const isLinux = process.platform === 'linux';
  const windowOptions = {
    width: initialBounds.width,
    height: initialBounds.height,
    ...(typeof initialBounds.x === 'number' &&
    typeof initialBounds.y === 'number'
      ? { x: initialBounds.x, y: initialBounds.y }
      : {}),
    minWidth: 640,
    minHeight: 520,
    show: false,
    autoHideMenuBar: true,
    title: 'Aoko Music',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    ...(isLinux
      ? {
          frame: false,
          backgroundColor: nativeTheme.shouldUseDarkColors
            ? '#131924'
            : '#94a9bc',
        }
      : {
          backgroundColor: nativeTheme.shouldUseDarkColors
            ? '#131924'
            : '#94a9bc',
          ...getWindowTitleBarOptions(nativeTheme.shouldUseDarkColors),
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  };

  mainWindow = new BrowserWindow(windowOptions);

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!startHidden) {
      if (initialBounds.maximized) {
        mainWindow.maximize();
      }
      mainWindow.show();
    }
    emitWindowState();
    updateTray();
  });

  mainWindow.on('resize', scheduleSaveWindowBounds);
  mainWindow.on('move', scheduleSaveWindowBounds);
  mainWindow.on('maximize', () => {
    scheduleSaveWindowBounds();
    emitWindowState();
  });
  mainWindow.on('unmaximize', () => {
    scheduleSaveWindowBounds();
    emitWindowState();
  });
  mainWindow.on('focus', emitWindowState);
  mainWindow.on('blur', emitWindowState);
  mainWindow.on('show', () => {
    emitWindowState();
    updateTray();
  });
  mainWindow.on('hide', () => {
    emitWindowState();
    updateTray();
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting && tray && desktopPrefs.closeToTray) {
      e.preventDefault();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.hide();
        updateTray();
      }
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    emitWindowState();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  await mainWindow.loadURL(`http://localhost:${port}`);
}

function handleStartupError(error) {
  if (isQuitting) return;
  isQuitting = true;
  dialog.showErrorBox('Aoko Music', error.message);
  app.quit();
}

app.whenReady().then(() => {
  // Keep the legacy userData directory and login partitions across the rename.
  prefsPath = path.join(app.getPath('userData'), 'desktop-prefs.json');
  app.setName('Aoko Music');
  desktopPrefs = loadDesktopPrefs(prefsPath);

  ipcMain.on('m3:set-language', (_event, next) => {
    if (next !== 'zh-CN' && next !== 'en-US') return;
    language = next;
    updateTray();
  });

  ipcMain.on('m3:set-theme', (_ev, theme) => {
    const isDark = theme !== 'light';
    nativeTheme.themeSource = isDark ? 'dark' : 'light';
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(isDark ? '#131924' : '#94a9bc');
      if (
        process.platform !== 'linux' &&
        process.platform !== 'darwin' &&
        typeof mainWindow.setTitleBarOverlay === 'function'
      ) {
        mainWindow.setTitleBarOverlay({
          color: TITLEBAR_COLOR,
          height: TITLEBAR_HEIGHT,
          symbolColor: isDark
            ? TITLEBAR_DARK_SYMBOL_COLOR
            : TITLEBAR_LIGHT_SYMBOL_COLOR,
        });
      }
    }
  });

  ipcMain.handle('m3:pick-local-folders', async () => {
    const win =
      mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const res = await dialog.showOpenDialog(win, {
      title: uiText('选择本地音乐目录', 'Select a music folder'),
      properties: ['openDirectory', 'multiSelections'],
    });
    if (res.canceled) {
      return { canceled: true, paths: [] };
    }
    return { canceled: false, paths: res.filePaths || [] };
  });

  ipcMain.handle('m3:get-desktop-prefs', () => {
    return desktopPrefs;
  });

  ipcMain.handle('m3:update-desktop-prefs', (_ev, patch) => {
    const next = { ...desktopPrefs };
    if (patch && typeof patch === 'object') {
      if (typeof patch.closeToTray === 'boolean') {
        next.closeToTray = patch.closeToTray;
      }
      if (typeof patch.glassSidebar === 'boolean') {
        next.glassSidebar = patch.glassSidebar;
      }
      if (typeof patch.startHidden === 'boolean') {
        next.startHidden = patch.startHidden;
      }
    }
    desktopPrefs = saveDesktopPrefs(prefsPath, next);
    sendToRenderer('m3:desktop-prefs-changed', desktopPrefs);
    updateTray();
    return desktopPrefs;
  });

  ipcMain.handle('m3:window-control', (_ev, action) => {
    if (action === 'quit') {
      isQuitting = true;
      app.quit();
      return;
    }
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (action === 'minimize') {
      mainWindow.minimize();
    } else if (action === 'toggle-maximize') {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    } else if (action === 'hide-to-tray') {
      mainWindow.hide();
      updateTray();
    } else if (action === 'close') {
      mainWindow.close();
    }
  });

  ipcMain.on('m3:playback-state', (_ev, state) => {
    if (!state || typeof state !== 'object') return;
    const prevTrayKey = `${playbackState.title}|${playbackState.artist}|${playbackState.isPlaying}`;
    playbackState = {
      trackId: typeof state.trackId === 'string' ? state.trackId : playbackState.trackId,
      title: typeof state.title === 'string' ? state.title : '',
      artist: typeof state.artist === 'string' ? state.artist : '',
      album: typeof state.album === 'string' ? state.album : '',
      artUrl: typeof state.artUrl === 'string' ? state.artUrl : '',
      provider: typeof state.provider === 'string' ? state.provider : '',
      isPlaying: Boolean(state.isPlaying),
      positionMs:
        typeof state.positionMs === 'number' && Number.isFinite(state.positionMs)
          ? Math.max(0, state.positionMs)
          : playbackState.positionMs,
      durationMs:
        typeof state.durationMs === 'number' && Number.isFinite(state.durationMs)
          ? Math.max(0, state.durationMs)
          : playbackState.durationMs,
      playMode:
        typeof state.playMode === 'string' ? state.playMode : playbackState.playMode,
      volume:
        typeof state.volume === 'number' && Number.isFinite(state.volume)
          ? Math.max(0, Math.min(1, state.volume))
          : playbackState.volume,
      canGoNext:
        typeof state.canGoNext === 'boolean'
          ? state.canGoNext
          : playbackState.canGoNext,
      canGoPrevious:
        typeof state.canGoPrevious === 'boolean'
          ? state.canGoPrevious
          : playbackState.canGoPrevious,
    };
    const nextTrayKey = `${playbackState.title}|${playbackState.artist}|${playbackState.isPlaying}`;
    if (nextTrayKey !== prevTrayKey) {
      updateTray();
    }
    pushStateToMpris();
  });

  ipcMain.on('m3:set-mpris-enabled', (_ev, enabled) => {
    mprisEnabled = Boolean(enabled);
    if (mprisEnabled) {
      startMprisBridge();
    } else {
      stopMprisBridge();
    }
  });

  ipcMain.handle('m3:open-login', (_ev, provider) => {
    return openProviderLoginWindow(String(provider));
  });

  ipcMain.handle('m3:open-external-login', async (_ev, provider) => {
    const spec = LOGIN_SPECS[String(provider)];
    if (!spec) {
      return { ok: false, error: uiText('不支持该音源外链登录', 'This source does not support external sign-in.') };
    }
    await shell.openExternal(spec.url);
    return { ok: true, url: spec.url };
  });

  ipcMain.handle('m3:open-external-url', async (_ev, rawUrl) => {
    try {
      const parsed = new URL(String(rawUrl));
      if (
        parsed.protocol !== 'https:' ||
        !ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())
      ) {
        return { ok: false, error: uiText('不允许的外链地址', 'This external address is not allowed.') };
      }
      await shell.openExternal(parsed.toString());
      return { ok: true };
    } catch {
      return { ok: false, error: uiText('无效的 URL', 'Invalid URL') };
    }
  });

  ipcMain.handle('m3:sync-yt-cookies', (_ev, cookieHeader) => {
    return syncYouTubeCookies(cookieHeader);
  });

  ipcMain.handle('m3:clear-login', (_ev, provider) => {
    return clearProviderLoginSession(String(provider));
  });

  if (gotLock) {
    setupTray();
    startMprisBridge();
    void createWindow().catch(handleStartupError);
  }
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  if (saveBoundsTimer) {
    clearTimeout(saveBoundsTimer);
    saveBoundsTimer = null;
  }
  stopMprisBridge();
  if (tray && !tray.isDestroyed()) {
    tray.destroy();
    tray = null;
  }
  if (serverProc && !serverProc.killed) {
    serverProc.kill('SIGTERM');
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && (isQuitting || !tray || !desktopPrefs.closeToTray)) {
    app.quit();
  }
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    isQuitting = true;
    app.quit();
  });
}
