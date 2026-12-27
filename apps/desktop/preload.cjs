const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, cb) {
  if (typeof cb !== 'function') return () => {};
  const listener = (_ev, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld('m3Desktop', {
  isElectron: true,
  platform: process.platform,
  glassCapable: false,
  customWindowControls: process.platform === 'linux',
  pickLocalFolders: () => ipcRenderer.invoke('m3:pick-local-folders'),
  setLanguage: (language) => {
    if (language === 'zh-CN' || language === 'en-US') {
      ipcRenderer.send('m3:set-language', language);
    }
  },
  setTheme: (theme) => {
    if (theme === 'dark' || theme === 'light') {
      ipcRenderer.send('m3:set-theme', theme);
    }
  },
  getDesktopPrefs: () => ipcRenderer.invoke('m3:get-desktop-prefs'),
  updateDesktopPrefs: (patch) =>
    ipcRenderer.invoke('m3:update-desktop-prefs', patch),
  windowControl: (action) => ipcRenderer.invoke('m3:window-control', action),
  reportPlaybackState: (state) => ipcRenderer.send('m3:playback-state', state),
  setMprisEnabled: (enabled) =>
    ipcRenderer.send('m3:set-mpris-enabled', Boolean(enabled)),
  onPlayerCommand: (cb) => subscribe('m3:player-command', cb),
  onWindowState: (cb) => subscribe('m3:window-state', cb),
  onDesktopPrefsChanged: (cb) => subscribe('m3:desktop-prefs-changed', cb),
  openLoginWindow: (provider) => ipcRenderer.invoke('m3:open-login', provider),
  openExternalLogin: (provider) =>
    ipcRenderer.invoke('m3:open-external-login', provider),
  openExternalUrl: (url) => ipcRenderer.invoke('m3:open-external-url', url),
  syncYouTubeCookies: (cookieHeader) =>
    ipcRenderer.invoke('m3:sync-yt-cookies', cookieHeader),
  clearLoginSession: (provider) =>
    ipcRenderer.invoke('m3:clear-login', provider),
});
