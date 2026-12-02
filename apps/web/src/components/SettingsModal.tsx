import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CloudSun,
  ExternalLink,
  FolderSearch,
  HardDrive,
  Loader2,
  LogIn,
  LogOut,
  Moon,
  Palette,
  Pause,
  Play,
  Plug,
  Radio,
  RefreshCw,
  Save,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AiChatConfigPublic,
  AiChatTestResult,
  ProviderCategory,
  ProviderPublicState,
  SystemMediaState,
} from '@m3/shared';
import {
  api,
  PROVIDER_LOGIN_URL,
  PROVIDER_UI_META,
  formatDuration,
  type DesktopPrefs,
} from '../lib/api';
import { usePlayer } from '../contexts/PlayerContext';
import {
  getCurrentLocalHour,
  resolveSkyPalette,
  type SkySettings,
  type SkyWeatherSnapshot,
} from '../lib/sky';

export type SettingsTab = 'providers' | 'ai' | 'bridge' | 'appearance';

const CATEGORY_ORDER: Array<{ id: ProviderCategory; title: string }> = [
  { id: 'cn', title: '国内' },
  { id: 'global', title: '海外' },
  { id: 'local', title: '本地' },
  { id: 'info', title: '资料' },
];

type LocalScanResultPayload = {
  folders: string[];
  accessibleFolders?: string[];
  missingFolders?: Array<{ path: string; reason: string }>;
  scanned: number;
  addedOrUpdated: number;
  removed: number;
} | null;

function ProviderSettingRow({
  state,
  onUpdated,
  onScanLocal,
}: {
  state: ProviderPublicState;
  onUpdated: (next: ProviderPublicState) => void;
  onScanLocal?: () => Promise<LocalScanResultPayload>;
}) {
  const [draft, setDraft] = useState<Record<string, unknown>>(state.config);
  const [listTextDraft, setListTextDraft] = useState<Record<string, string>>(
    () => {
      const out: Record<string, string> = {};
      for (const field of state.manifest.configSchema) {
        if (field.type === 'stringList') {
          const val = state.config[field.key];
          out[field.key] = Array.isArray(val)
            ? val.join('\n')
            : typeof val === 'string'
              ? val
              : '';
        }
      }
      return out;
    },
  );
  const [expanded, setExpanded] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginInput, setLoginInput] = useState('');
  const [ytOAuthOpen, setYtOAuthOpen] = useState(false);
  const [ytClientId, setYtClientId] = useState(() =>
    typeof state.config.clientId === 'string' ? state.config.clientId : '',
  );
  const [ytClientSecret, setYtClientSecret] = useState('');
  const [ytOAuthState, setYtOAuthState] = useState<string | null>(null);
  const [ytOAuthStarting, setYtOAuthStarting] = useState(false);
  const [qrState, setQrState] = useState<{
    key: string;
    dataUrl: string;
    status: 'waiting' | 'scanned' | 'expired' | 'confirmed';
  } | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    setDraft(state.config);
    setListTextDraft(() => {
      const out: Record<string, string> = {};
      for (const field of state.manifest.configSchema) {
        if (field.type === 'stringList') {
          const val = state.config[field.key];
          out[field.key] = Array.isArray(val)
            ? val.join('\n')
            : typeof val === 'string'
              ? val
              : '';
        }
      }
      return out;
    });
    if (typeof state.config.clientId === 'string' && state.config.clientId) {
      setYtClientId((prev) => prev || String(state.config.clientId));
    }
  }, [state.config, state.manifest.configSchema]);

  const meta = PROVIDER_UI_META[state.manifest.id];
  const hasConfig = state.manifest.configSchema.length > 0;
  const supportsLogin = Boolean(state.manifest.supportsLogin);
  const loggedIn = Boolean(state.account?.loggedIn);

  useEffect(() => {
    if (
      state.manifest.id !== 'bilibili' ||
      !qrState ||
      qrState.status === 'expired' ||
      qrState.status === 'confirmed'
    ) {
      return;
    }

    let cancelled = false;
    const timer = window.setInterval(() => {
      void api
        .pollBilibiliQr(qrState.key)
        .then((res) => {
          if (cancelled) return;
          if (res.status === 'confirmed') {
            setQrState(null);
            if (res.provider) {
              onUpdated(res.provider);
            }
            setTestResult({
              ok: true,
              message: res.account?.displayName
                ? `已登录: ${res.account.displayName}`
                : '已登录',
            });
          } else {
            setQrState((prev) =>
              prev && prev.key === qrState.key
                ? { ...prev, status: res.status }
                : prev,
            );
          }
        })
        .catch(() => {
          // ignore transient poll errors
        });
    }, 2000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [state.manifest.id, qrState, onUpdated]);

  useEffect(() => {
    if (state.manifest.id !== 'ytmusic' || !ytOAuthState) {
      return;
    }

    let cancelled = false;
    const timer = window.setInterval(() => {
      void api
        .pollYtOAuth(ytOAuthState)
        .then((res) => {
          if (cancelled) return;
          if (res.status === 'done') {
            setYtOAuthState(null);
            setYtOAuthOpen(false);
            if (res.provider) {
              onUpdated(res.provider);
            }
            setTestResult({
              ok: true,
              message: res.account?.displayName
                ? `已登录: ${res.account.displayName}`
                : '已登录',
            });
          } else if (res.status === 'error' || res.status === 'unknown') {
            setYtOAuthState(null);
            setTestResult({
              ok: false,
              message: res.error || 'OAuth 授权失败',
            });
          }
        })
        .catch(() => {
          // ignore transient poll errors
        });
    }, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [state.manifest.id, ytOAuthState, onUpdated]);

  const openExternalUrlSafe = async (url: string) => {
    if (window.m3Desktop?.openExternalUrl) {
      await window.m3Desktop.openExternalUrl(url);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleStartYtOAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setYtOAuthStarting(true);
    setTestResult(null);
    try {
      const res = await api.startYtOAuth({
        ...(ytClientId.trim() ? { clientId: ytClientId.trim() } : {}),
        ...(ytClientSecret.trim()
          ? { clientSecret: ytClientSecret.trim() }
          : {}),
      });
      setYtOAuthState(res.state);
      await openExternalUrlSafe(res.authUrl);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : '无法启动 OAuth',
      });
    } finally {
      setYtOAuthStarting(false);
    }
  };

  const startBilibiliQr = async () => {
    setExpanded(false);
    setLoginOpen(false);
    setTestResult(null);
    setQrLoading(true);
    try {
      const qr = await api.createBilibiliQr();
      setQrState({
        key: qr.qrcodeKey,
        dataUrl: qr.qrDataUrl,
        status: 'waiting',
      });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : '二维码获取失败',
      });
    } finally {
      setQrLoading(false);
    }
  };

  const openDefaultBrowserLogin = async () => {
    const id = state.manifest.id;
    if (window.m3Desktop?.openExternalLogin) {
      await window.m3Desktop.openExternalLogin(id);
      return;
    }
    const url = PROVIDER_LOGIN_URL[id];
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleOpenExternalBackup = () => {
    setExpanded(false);
    setQrState(null);
    setYtOAuthOpen(false);
    setYtOAuthState(null);
    setLoginOpen(true);
    setTestResult(null);
    void openDefaultBrowserLogin();
  };

  const handlePrimaryLogin = async () => {
    if (state.manifest.id === 'bilibili') {
      await startBilibiliQr();
      return;
    }

    if (state.manifest.id === 'ytmusic') {
      setExpanded(false);
      setLoginOpen(false);
      setQrState(null);
      setTestResult(null);
      setYtOAuthOpen(true);
      return;
    }

    const opener = window.m3Desktop?.openLoginWindow;
    if (opener) {
      setExpanded(false);
      setLoginOpen(false);
      setQrState(null);
      setLoggingIn(true);
      setTestResult(null);
      try {
        const loginRes = await opener(state.manifest.id);
        if (loginRes.ok && loginRes.credentials) {
          const saved = await api.saveProviderAuth(state.manifest.id, {
            credentials: loginRes.credentials,
          });
          onUpdated(saved.provider);
          setTestResult({
            ok: Boolean(saved.account?.loggedIn),
            message: saved.account?.loggedIn
              ? `已登录: ${saved.account.displayName || 'OK'}`
              : '已保存',
          });
        } else if (loginRes.error) {
          setTestResult({ ok: false, message: loginRes.error });
        }
      } catch (err) {
        setTestResult({
          ok: false,
          message: err instanceof Error ? err.message : '登录失败',
        });
      } finally {
        setLoggingIn(false);
      }
      return;
    }

    handleOpenExternalBackup();
  };

  const handleSubmitLoginPaste = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = loginInput.trim();
    if (!raw) return;
    setLoggingIn(true);
    setTestResult(null);
    try {
      const saved = await api.saveProviderAuth(state.manifest.id, {
        rawInput: raw,
      });
      if (state.manifest.id === 'ytmusic' && saved.syncedCookie) {
        await window.m3Desktop
          ?.syncYouTubeCookies?.(saved.syncedCookie)
          .catch(() => {});
      }
      onUpdated(saved.provider);
      setLoginInput('');
      setLoginOpen(false);
      setTestResult({
        ok: Boolean(saved.account?.loggedIn),
        message: saved.account?.loggedIn
          ? `已登录: ${saved.account.displayName || 'OK'}`
          : '已保存',
      });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : '登录失败',
      });
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    setLoggingIn(true);
    setTestResult(null);
    try {
      await window.m3Desktop
        ?.clearLoginSession?.(state.manifest.id)
        .catch(() => {});
      const res = await api.logoutProvider(state.manifest.id);
      onUpdated(res.provider);
    } finally {
      setLoggingIn(false);
    }
  };

  const handleToggleEnabled = async () => {
    setSaving(true);
    try {
      const res = await api.updateProviderConfig(
        state.manifest.id,
        !state.enabled,
        draft,
      );
      onUpdated(res.provider);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const nextPayload: Record<string, unknown> = { ...draft };
      for (const field of state.manifest.configSchema) {
        if (field.type === 'stringList') {
          const rawText = listTextDraft[field.key];
          if (typeof rawText === 'string') {
            nextPayload[field.key] = rawText
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean);
          }
        }
      }
      const res = await api.updateProviderConfig(
        state.manifest.id,
        true,
        nextPayload,
      );
      if (state.manifest.id === 'local' && onScanLocal) {
        onUpdated(res.provider);
        const scanRes = await onScanLocal();
        if (scanRes?.missingFolders && scanRes.missingFolders.length > 0) {
          const first = scanRes.missingFolders[0];
          setTestResult({
            ok: false,
            message: `已保存，但目录不可访问: ${first.path} (${first.reason})`,
          });
        } else if (scanRes) {
          setTestResult({
            ok: true,
            message: `已保存并扫描 ${scanRes.scanned} 首本地曲目`,
          });
        } else {
          setTestResult({ ok: true, message: '已保存' });
        }
        return;
      }
      if (supportsLogin) {
        const creds: Record<string, string> = {};
        for (const k of [
          'cookie',
          'uin',
          'mediaUserToken',
          'developerToken',
        ]) {
          const v = draft[k];
          if (typeof v === 'string' && v && v !== '••••••••') {
            creds[k] = v;
          }
        }
        if (Object.keys(creds).length > 0) {
          const authRes = await api.saveProviderAuth(state.manifest.id, {
            credentials: creds,
          });
          if (state.manifest.id === 'ytmusic' && authRes.syncedCookie) {
            await window.m3Desktop
              ?.syncYouTubeCookies?.(authRes.syncedCookie)
              .catch(() => {});
          }
          onUpdated(authRes.provider);
          setTestResult({
            ok: true,
            message: authRes.account?.loggedIn
              ? `已登录: ${authRes.account.displayName || 'OK'}`
              : '已保存',
          });
          return;
        }
      }
      onUpdated(res.provider);
      setTestResult({ ok: true, message: '已保存' });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : '失败',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testProvider(state.manifest.id);
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : '失败',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div>
      <div className="h-11 px-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{
              backgroundColor: state.enabled
                ? meta?.color ?? '#10b981'
                : 'var(--muted-foreground)',
              opacity: state.enabled ? 1 : 0.45,
            }}
          />
          <span className="text-[13px] font-medium text-[var(--foreground)] truncate">
            {state.manifest.name}
          </span>
          {loggedIn && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 text-[10px] truncate max-w-[110px]">
              {state.account?.displayName || '已登录'}
            </span>
          )}
          {!state.configured && state.enabled && (
            <span
              title="待配置"
              className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
            />
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {supportsLogin &&
            (loggedIn ? (
              <div className="flex items-center gap-0.5">
                {state.manifest.id === 'ytmusic' &&
                  state.config.cookie !== '••••••••' && (
                    <button
                      type="button"
                      onClick={handleOpenExternalBackup}
                      title="补充 Cookie / cURL"
                      className="h-7 px-2 rounded-md text-[11px] text-[var(--foreground)] bg-[var(--accent)] hover:opacity-85 flex items-center gap-1 cursor-pointer transition-opacity"
                    >
                      <span>Cookie</span>
                    </button>
                  )}
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={loggingIn}
                  className="h-7 px-2 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-rose-400 hover:bg-[var(--accent)] flex items-center gap-1 cursor-pointer transition-colors"
                >
                  {loggingIn ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <LogOut size={11} />
                  )}
                  <span>退出</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => void handlePrimaryLogin()}
                  disabled={loggingIn || qrLoading}
                  className="h-7 px-2 rounded-md text-[11px] text-[var(--foreground)] bg-[var(--accent)] hover:opacity-85 flex items-center gap-1 cursor-pointer transition-opacity"
                >
                  {loggingIn || qrLoading ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <LogIn size={11} />
                  )}
                  <span>登录</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenExternalBackup}
                  title="打开浏览器"
                  className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-colors"
                >
                  <ExternalLink size={12} />
                </button>
              </div>
            ))}

          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="h-7 px-2 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] flex items-center gap-1 cursor-pointer transition-colors"
          >
            {testing && <Loader2 size={11} className="animate-spin" />}
            <span>测试</span>
          </button>

          {hasConfig && (
            <button
              type="button"
              onClick={() => {
                setLoginOpen(false);
                setQrState(null);
                setYtOAuthOpen(false);
                setYtOAuthState(null);
                setExpanded((v) => !v);
              }}
              title="配置"
              className={`h-7 w-7 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                expanded
                  ? 'bg-[var(--accent)] text-[var(--foreground)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
              }`}
            >
              <SlidersHorizontal size={13} />
            </button>
          )}

          <button
            type="button"
            role="switch"
            aria-checked={state.enabled}
            disabled={saving}
            onClick={handleToggleEnabled}
            className={`relative w-8 h-[18px] rounded-full transition-colors cursor-pointer shrink-0 ml-1 ${
              state.enabled
                ? 'bg-[var(--primary)]'
                : 'bg-[var(--input)]'
            }`}
          >
            <span
              className={`block w-3.5 h-3.5 rounded-full bg-white shadow-xs transition-transform ${
                state.enabled ? 'translate-x-[16px]' : 'translate-x-[2px]'
              }`}
            />
          </button>
        </div>
      </div>

      {supportsLogin && ytOAuthOpen && (
        <form
          onSubmit={handleStartYtOAuth}
          className="px-3.5 pb-3 pt-2.5 space-y-2.5 border-t border-[var(--border)] bg-[var(--background)]/40"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--muted-foreground)]">
                Google OAuth Client ID
              </span>
              <input
                type="text"
                value={ytClientId}
                onChange={(e) => setYtClientId(e.target.value)}
                placeholder="xxxx.apps.googleusercontent.com"
                className="w-full h-7 px-2 rounded-md bg-[var(--background)] border border-[var(--input)] text-xs font-mono focus:outline-none focus:border-[var(--primary)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--muted-foreground)]">
                Client Secret
              </span>
              <input
                type="password"
                value={ytClientSecret}
                onChange={(e) => setYtClientSecret(e.target.value)}
                placeholder={
                  state.config.clientSecret === '••••••••'
                    ? '••••••••'
                    : '可选'
                }
                className="w-full h-7 px-2 rounded-md bg-[var(--background)] border border-[var(--input)] text-xs font-mono focus:outline-none focus:border-[var(--primary)]"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-[11px]">
              <button
                type="button"
                onClick={() =>
                  void openExternalUrlSafe(
                    'https://console.cloud.google.com/apis/credentials',
                  )
                }
                className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] underline cursor-pointer"
              >
                创建 Client ID
              </button>
              <button
                type="button"
                onClick={() => {
                  setYtOAuthOpen(false);
                  setYtOAuthState(null);
                  handleOpenExternalBackup();
                }}
                className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
              >
                Cookie 登录
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setYtOAuthOpen(false);
                  setYtOAuthState(null);
                }}
                className="h-7 px-2.5 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-colors"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={ytOAuthStarting || (!ytClientId.trim() && !state.config.clientId)}
                className="h-7 px-3 rounded-md bg-[var(--foreground)] text-[var(--background)] disabled:opacity-35 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                {(ytOAuthStarting || Boolean(ytOAuthState)) && (
                  <Loader2 size={11} className="animate-spin" />
                )}
                <span>
                  {ytOAuthState ? '授权中...' : '浏览器授权'}
                </span>
              </button>
            </div>
          </div>
        </form>
      )}

      {supportsLogin && qrState && (
        <div className="px-3.5 py-3 border-t border-[var(--border)] bg-[var(--background)]/40 flex items-center gap-4">
          <div className="w-40 h-40 shrink-0 rounded-lg bg-white p-1.5 flex items-center justify-center relative">
            <img
              src={qrState.dataUrl}
              alt="Bilibili QR"
              className={`w-full h-full object-contain ${
                qrState.status === 'expired' ? 'opacity-25' : ''
              }`}
            />
            {qrState.status === 'expired' && (
              <button
                type="button"
                onClick={() => void startBilibiliQr()}
                className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-xs font-medium text-zinc-900 cursor-pointer"
              >
                <RefreshCw size={16} />
                <span>刷新</span>
              </button>
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-2">
            <div className="text-xs font-medium text-[var(--foreground)]">
              {qrState.status === 'waiting' && 'B站扫码'}
              {qrState.status === 'scanned' && '请在手机确认'}
              {qrState.status === 'expired' && '已过期'}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void startBilibiliQr()}
                disabled={qrLoading}
                className="h-7 px-2.5 rounded-md bg-[var(--accent)] text-[11px] text-[var(--foreground)] hover:opacity-85 flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw
                  size={11}
                  className={qrLoading ? 'animate-spin' : ''}
                />
                <span>刷新</span>
              </button>
              <button
                type="button"
                onClick={() => setQrState(null)}
                className="h-7 px-2.5 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {supportsLogin && loginOpen && (
        <form
          onSubmit={handleSubmitLoginPaste}
          className="px-3.5 pb-3 pt-2.5 space-y-2 border-t border-[var(--border)] bg-[var(--background)]/40"
        >
          <textarea
            rows={2}
            value={loginInput}
            onChange={(e) => setLoginInput(e.target.value)}
            placeholder="粘贴 Cookie 或 cURL..."
            className="w-full px-2.5 py-1.5 rounded-md bg-[var(--background)] border border-[var(--input)] text-xs font-mono focus:outline-none focus:border-[var(--primary)]"
          />
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void openDefaultBrowserLogin()}
              className="h-7 px-2 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] flex items-center gap-1 cursor-pointer transition-colors"
            >
              <ExternalLink size={11} />
              <span>打开浏览器</span>
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setLoginOpen(false);
                  setLoginInput('');
                }}
                className="h-7 px-2.5 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-colors"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={loggingIn || !loginInput.trim()}
                className="h-7 px-3 rounded-md bg-[var(--foreground)] text-[var(--background)] disabled:opacity-35 text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                {loggingIn && <Loader2 size={11} className="animate-spin" />}
                <span>登录</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {hasConfig && expanded && (
        <form
          onSubmit={handleSaveConfig}
          className="px-3.5 pb-3 pt-1 space-y-2.5 border-t border-[var(--border)] bg-[var(--background)]/40"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            {state.manifest.configSchema.map((field) => {
              const val = draft[field.key];
              if (field.type === 'select') {
                return (
                  <label key={field.key} className="block space-y-1 sm:col-span-2">
                    <span className="text-[11px] text-[var(--muted-foreground)]">
                      {field.label}
                    </span>
                    <select
                      value={
                        typeof val === 'string'
                          ? val
                          : field.options?.[0]?.value ?? ''
                      }
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          [field.key]: e.target.value,
                        }))
                      }
                      className="w-full h-7 px-2 rounded-md bg-[var(--background)] border border-[var(--input)] text-xs focus:outline-none focus:border-[var(--primary)]"
                    >
                      {field.options?.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              }

              if (field.type === 'stringList') {
                const textVal =
                  listTextDraft[field.key] ??
                  (Array.isArray(val)
                    ? val.join('\n')
                    : typeof val === 'string'
                      ? val
                      : '');
                return (
                  <div key={field.key} className="space-y-1 sm:col-span-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--muted-foreground)]">
                        {field.label}
                      </span>
                      {state.manifest.id === 'local' &&
                        window.m3Desktop?.pickLocalFolders && (
                          <button
                            type="button"
                            onClick={() => {
                              void window.m3Desktop
                                ?.pickLocalFolders?.()
                                .then((picked) => {
                                  if (picked.canceled || picked.paths.length === 0)
                                    return;
                                  const existing = textVal
                                    .split(/\r?\n/)
                                    .map((s) => s.trim())
                                    .filter(Boolean);
                                  const merged = Array.from(
                                    new Set([...existing, ...picked.paths]),
                                  );
                                  setListTextDraft((prev) => ({
                                    ...prev,
                                    [field.key]: merged.join('\n'),
                                  }));
                                  setDraft((prev) => ({
                                    ...prev,
                                    [field.key]: merged,
                                  }));
                                });
                            }}
                            className="h-6 px-2 rounded-md border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--accent)] text-[11px] text-[var(--foreground)] inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <FolderSearch size={11} />
                            <span>选择目录</span>
                          </button>
                        )}
                    </div>
                    <textarea
                      rows={3}
                      value={textVal}
                      placeholder={field.placeholder}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setListTextDraft((prev) => ({
                          ...prev,
                          [field.key]: raw,
                        }));
                      }}
                      className="w-full px-2 py-1.5 rounded-md bg-[var(--background)] border border-[var(--input)] text-xs font-mono focus:outline-none focus:border-[var(--primary)]"
                    />
                  </div>
                );
              }

              return (
                <label key={field.key} className="block space-y-1">
                  <span className="text-[11px] text-[var(--muted-foreground)]">
                    {field.label}
                  </span>
                  <input
                    type={field.type === 'password' ? 'password' : 'text'}
                    value={typeof val === 'string' ? val : ''}
                    placeholder={field.placeholder}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                    className="w-full h-7 px-2 rounded-md bg-[var(--background)] border border-[var(--input)] text-xs font-mono focus:outline-none focus:border-[var(--primary)]"
                  />
                </label>
              );
            })}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="h-7 px-3 rounded-md bg-[var(--foreground)] text-[var(--background)] text-xs font-medium flex items-center gap-1 cursor-pointer"
            >
              <Save size={11} />
              <span>保存</span>
            </button>
          </div>
        </form>
      )}

      {testResult && (
        <div
          className={`mx-3.5 mb-2.5 flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono ${
            testResult.ok
              ? 'bg-emerald-500/10 text-emerald-400'
              : 'bg-rose-500/10 text-rose-400'
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 size={11} />
          ) : (
            <XCircle size={11} />
          )}
          <span className="truncate">{testResult.message}</span>
        </div>
      )}
    </div>
  );
}

export function SettingsModal({
  open,
  tab,
  onTabChange,
  onClose,
  providers,
  onProviderUpdated,
  localCount,
  scanningLocal,
  scanMessage,
  onScanLocal,
  onResolveInM3,
  theme,
  onSetTheme,
  skySettings,
  onUpdateSkySettings,
  skyWeather,
  skyWebglActive,
  onRefreshSkyWeather,
  desktopPrefs,
  onUpdateDesktopPrefs,
  onAiConfigUpdated,
}: {
  open: boolean;
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onClose: () => void;
  providers: ProviderPublicState[];
  onProviderUpdated: (next: ProviderPublicState) => void;
  localCount: number;
  scanningLocal: boolean;
  scanMessage: string | null;
  onScanLocal: () => Promise<LocalScanResultPayload> | void;
  onResolveInM3: (query: string) => void;
  theme: 'dark' | 'light';
  onSetTheme: (theme: 'dark' | 'light') => void;
  skySettings: SkySettings;
  onUpdateSkySettings: (patch: Partial<SkySettings>) => void;
  skyWeather: SkyWeatherSnapshot | null;
  skyWebglActive: boolean;
  onRefreshSkyWeather?: () => void;
  desktopPrefs: DesktopPrefs;
  onUpdateDesktopPrefs: (
    patch: Partial<
      Pick<DesktopPrefs, 'closeToTray' | 'glassSidebar' | 'startHidden'>
    >,
  ) => void;
  onAiConfigUpdated?: (next: AiChatConfigPublic) => void;
}) {
  const backdropPressRef = useRef(false);
  const { audioSettings, updateAudioSettings } = usePlayer();
  const [bridgeState, setBridgeState] = useState<SystemMediaState | null>(null);
  const [bridgeLoading, setBridgeLoading] = useState(false);

  // AI settings state (locked to OpenAI-compatible Quick Fast gateway)
  const [aiConfig, setAiConfig] = useState<AiChatConfigPublic | null>(null);
  const [aiBaseUrl, setAiBaseUrl] = useState('http://127.0.0.1:3426/v1');
  const [aiPersona, setAiPersona] = useState('');
  const [aiApiKey, setAiApiKey] = useState('');
  const [aiSaving, setAiSaving] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<AiChatTestResult | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  const loadBridgeStatus = async () => {
    setBridgeLoading(true);
    try {
      const res = await api.getBridgeStatus();
      setBridgeState(res);
    } finally {
      setBridgeLoading(false);
    }
  };

  useEffect(() => {
    if (!open || tab !== 'bridge') return;
    void loadBridgeStatus();
    const timer = window.setInterval(() => {
      void api.getBridgeStatus().then(setBridgeState).catch(() => {});
    }, 5000);
    return () => window.clearInterval(timer);
  }, [open, tab]);

  useEffect(() => {
    if (!open || tab !== 'ai') return;
    setAiFeedback(null);
    void api
      .getAiConfig()
      .then((cfg) => {
        setAiConfig(cfg);
        setAiBaseUrl(cfg.baseUrl || 'http://127.0.0.1:3426/v1');
        setAiPersona(cfg.personaStyle);
        setAiApiKey(cfg.hasApiKey ? '••••••••' : '');
      })
      .catch(() => {});
  }, [open, tab]);

  if (!open) return null;

  const applyAiConfigState = (cfg: AiChatConfigPublic) => {
    setAiConfig(cfg);
    setAiBaseUrl(cfg.baseUrl || 'http://127.0.0.1:3426/v1');
    setAiPersona(cfg.personaStyle);
    setAiApiKey(cfg.hasApiKey ? '••••••••' : '');
    onAiConfigUpdated?.(cfg);
  };

  const saveAiSettings = async (): Promise<boolean> => {
    setAiSaving(true);
    setAiFeedback(null);
    try {
      const updated = await api.updateAiConfig({
        baseUrl: aiBaseUrl.trim() || 'http://127.0.0.1:3426/v1',
        personaStyle: aiPersona.trim(),
        ...(aiApiKey.trim() && aiApiKey.trim() !== '••••••••'
          ? { apiKey: aiApiKey.trim() }
          : {}),
      });
      applyAiConfigState(updated);
      setAiFeedback({
        ok: true,
        latencyMs: 0,
        model: updated.model,
        backend: updated.backend,
        message: '已保存',
      });
      return true;
    } catch (err) {
      setAiFeedback({
        ok: false,
        latencyMs: 0,
        model: 'fast',
        backend: 'openai-compat',
        message: err instanceof Error ? err.message : '保存失败',
      });
      return false;
    } finally {
      setAiSaving(false);
    }
  };

  const testAiSettings = async () => {
    setAiTesting(true);
    setAiFeedback(null);
    try {
      const savedOk = await saveAiSettings();
      if (!savedOk) return;
      const res = await api.testAiConnection();
      setAiFeedback(res);
    } catch (err) {
      setAiFeedback({
        ok: false,
        latencyMs: 0,
        model: 'fast',
        backend: 'openai-compat',
        message: err instanceof Error ? err.message : '测试失败',
      });
    } finally {
      setAiTesting(false);
    }
  };

  const clearAiKey = async () => {
    setAiSaving(true);
    setAiFeedback(null);
    try {
      const updated = await api.updateAiConfig({ clearApiKey: true });
      applyAiConfigState(updated);
      setAiFeedback({
        ok: true,
        latencyMs: 0,
        model: updated.model,
        backend: updated.backend,
        message: '已清除',
      });
    } finally {
      setAiSaving(false);
    }
  };

  const handleBridgeControl = async (
    action: 'play-pause' | 'next' | 'previous',
  ) => {
    const next = await api.controlBridge(action, bridgeState?.activePlayer);
    setBridgeState(next);
  };

  const navItems: Array<{ id: SettingsTab; label: string; icon: typeof Plug }> = [
    { id: 'providers', label: '音源', icon: Plug },
    { id: 'ai', label: 'AI', icon: Sparkles },
    { id: 'bridge', label: '播放与桥接', icon: HardDrive },
    { id: 'appearance', label: '外观', icon: Palette },
  ];

  const activeTitle =
    navItems.find((item) => item.id === tab)?.label ?? '设置';

  return (
    <div
      onPointerDown={(e) => {
        backdropPressRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropPressRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropPressRef.current = false;
      }}
      className="fixed inset-0 z-50 bg-black/38 backdrop-blur-md flex items-center justify-center p-4 sm:p-8 no-drag"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[min(800px,94vw)] h-[min(600px,84vh)] rounded-2xl m3-modal flex overflow-hidden"
      >
        {/* Left Settings Nav (Hark frosted rail) */}
        <nav className="w-44 shrink-0 bg-[var(--foreground)]/[0.024] dark:bg-white/[0.025] border-r border-[var(--foreground)]/[0.06] p-3 flex flex-col justify-between select-none">
          <div className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`w-full h-9 px-3 rounded-full flex items-center gap-2.5 text-[12.5px] cursor-pointer m3-press ${
                    active
                      ? 'm3-hark-tab-active font-medium'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar-row-hover)]'
                  }`}
                >
                  <Icon size={13.5} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="px-3 pt-3 border-t border-[var(--foreground)]/[0.06] flex items-baseline gap-1.5 text-[11px] text-[var(--muted-foreground)]">
            <span>Crafted for</span>
            <span className="m3-hark-wordmark text-[15px] text-[var(--foreground)]">
              m3
            </span>
          </div>
        </nav>

        {/* Right Pane */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="h-14 px-6 border-b border-[var(--foreground)]/[0.06] flex items-center justify-between shrink-0">
            <span className="text-[14px] font-semibold tracking-tight text-[var(--foreground)]">
              {activeTitle}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="h-8 w-8 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer m3-press"
            >
              <X size={14} />
            </button>
          </header>

          <div className="flex-1 overflow-y-auto m3-no-scrollbar p-6">
            {tab === 'providers' && (
              <div className="space-y-5">
                {CATEGORY_ORDER.map((cat) => {
                  const items = providers.filter(
                    (p) => p.manifest.category === cat.id,
                  );
                  if (items.length === 0) return null;
                  return (
                    <section key={cat.id} className="space-y-2">
                      <h3 className="text-[11px] font-medium text-[var(--muted-foreground)] px-1">
                        {cat.title}
                      </h3>
                      <div className="rounded-2xl m3-modal-group divide-y divide-[var(--foreground)]/[0.05] overflow-hidden">
                        {items.map((p) => (
                          <ProviderSettingRow
                            key={p.manifest.id}
                            state={p}
                            onUpdated={onProviderUpdated}
                            onScanLocal={
                              p.manifest.id === 'local'
                                ? () => Promise.resolve(onScanLocal() ?? null)
                                : undefined
                            }
                          />
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}

            {tab === 'ai' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between px-0.5">
                  <h3 className="text-[11px] font-medium text-[var(--muted-foreground)]">
                    AI 接口配置
                  </h3>
                  {aiConfig && (
                    <span
                      className={`text-[10.5px] font-mono ${
                        aiConfig.configured
                          ? 'text-emerald-400'
                          : 'text-[var(--muted-foreground)]'
                      }`}
                    >
                      {aiConfig.configured ? 'Ready' : '未配置'}
                    </span>
                  )}
                </div>

                <div className="rounded-2xl m3-modal-group p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-3 h-8 px-3 rounded-xl bg-[var(--foreground)]/[0.04]">
                    <span className="text-[11px] text-[var(--muted-foreground)]">
                      模型（已锁定）
                    </span>
                    <span className="text-xs font-mono text-[var(--foreground)]">
                      Quick Fast (fast)
                    </span>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] text-[var(--muted-foreground)]">
                        API Key
                      </label>
                      {aiConfig?.hasApiKey && (
                        <button
                          type="button"
                          onClick={() => void clearAiKey()}
                          className="text-[11px] text-[var(--muted-foreground)] hover:text-rose-400 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 size={10} />
                          <span>清除</span>
                        </button>
                      )}
                    </div>
                    <input
                      type="password"
                      value={aiApiKey}
                      onChange={(e) => setAiApiKey(e.target.value)}
                      placeholder="qk_..."
                      className="w-full h-8 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--input)] focus:border-[var(--primary)] focus:outline-none text-xs font-mono text-[var(--foreground)]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] text-[var(--muted-foreground)]">
                      Base URL
                    </label>
                    <input
                      type="text"
                      value={aiBaseUrl}
                      onChange={(e) => setAiBaseUrl(e.target.value)}
                      placeholder="http://127.0.0.1:3426/v1"
                      className="w-full h-8 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--input)] focus:border-[var(--primary)] focus:outline-none text-xs font-mono text-[var(--foreground)]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] text-[var(--muted-foreground)]">
                      风格
                    </label>
                    <input
                      type="text"
                      value={aiPersona}
                      onChange={(e) => setAiPersona(e.target.value)}
                      placeholder="克制、懂音乐、不啰嗦"
                      className="w-full h-8 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--input)] focus:border-[var(--primary)] focus:outline-none text-xs text-[var(--foreground)]"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="text-xs min-w-0">
                    {aiFeedback && (
                      <span
                        className={`inline-flex items-center gap-1.5 ${
                          aiFeedback.ok ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {aiFeedback.ok ? (
                          <CheckCircle2 size={13} />
                        ) : (
                          <XCircle size={13} />
                        )}
                        <span className="truncate">
                          {aiFeedback.message}
                          {aiFeedback.ok && aiFeedback.latencyMs > 0
                            ? ` · ${aiFeedback.latencyMs}ms`
                            : ''}
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={aiSaving || aiTesting}
                      onClick={() => void testAiSettings()}
                      className="h-8 px-3 rounded-lg border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--accent)] text-xs text-[var(--foreground)] inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer transition-colors"
                    >
                      {aiTesting && (
                        <Loader2 size={12} className="animate-spin" />
                      )}
                      <span>测试</span>
                    </button>

                    <button
                      type="button"
                      disabled={aiSaving || aiTesting}
                      onClick={() => void saveAiSettings()}
                      className="h-8 px-3.5 rounded-lg bg-[var(--foreground)] text-[var(--background)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer hover:opacity-90 transition-opacity"
                    >
                      {aiSaving ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Save size={12} />
                      )}
                      <span>保存</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {tab === 'bridge' && (
              <div className="space-y-5">
                {/* Playback Engine & Audio Processing */}
                <section className="space-y-1.5">
                  <h3 className="text-[11px] font-medium text-[var(--muted-foreground)] px-0.5">
                    播放内核与音频
                  </h3>
                  <div className="rounded-2xl m3-modal-group divide-y divide-[var(--foreground)]/[0.05]">
                    <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--foreground)]">
                          跨源静默自动回退
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
                          遇到 VIP 试听或音频流失效时，自动无缝切换至其他可用音源
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateAudioSettings({
                            autoFailover: !audioSettings.autoFailover,
                          })
                        }
                        className={`h-6 px-2.5 rounded-md border text-[11px] shrink-0 cursor-pointer transition-colors ${
                          audioSettings.autoFailover
                            ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                            : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                        }`}
                      >
                        {audioSettings.autoFailover ? 'On' : 'Off'}
                      </button>
                    </div>

                    <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--foreground)]">
                          切歌淡入淡出 (Crossfade)
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
                          双通道重叠衔接，消除切歌时的生硬停顿
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {(
                          [
                            [0, '关'],
                            [1.5, '1.5s'],
                            [2.5, '2.5s'],
                            [4, '4s'],
                            [6, '6s'],
                          ] as const
                        ).map(([sec, label]) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() =>
                              updateAudioSettings({ crossfadeSec: sec })
                            }
                            className={`h-6 px-2 rounded-md border text-[11px] cursor-pointer transition-colors ${
                              audioSettings.crossfadeSec === sec
                                ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                                : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--foreground)]">
                          跨平台响度均衡
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
                          Web Audio 动态压限与安全限幅，拉平多音源混播音量落差
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateAudioSettings({
                            loudnessNormalize: !audioSettings.loudnessNormalize,
                          })
                        }
                        className={`h-6 px-2.5 rounded-md border text-[11px] shrink-0 cursor-pointer transition-colors ${
                          audioSettings.loudnessNormalize
                            ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                            : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                        }`}
                      >
                        {audioSettings.loudnessNormalize ? 'On' : 'Off'}
                      </button>
                    </div>

                    {window.m3Desktop?.platform === 'linux' && (
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs text-[var(--foreground)]">
                            Linux MPRIS 系统媒体集成
                          </div>
                          <div className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
                            注册 org.mpris.MediaPlayer2.m3，支持媒体键、Waybar 与锁屏显示
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateAudioSettings({
                              mprisEnabled: !audioSettings.mprisEnabled,
                            })
                          }
                          className={`h-6 px-2.5 rounded-md border text-[11px] shrink-0 cursor-pointer transition-colors ${
                            audioSettings.mprisEnabled
                              ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                              : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                          }`}
                        >
                          {audioSettings.mprisEnabled ? 'On' : 'Off'}
                        </button>
                      </div>
                    )}
                  </div>
                </section>

                {/* Local Scan Section */}
                <section className="space-y-1.5">
                  <h3 className="text-[11px] font-medium text-[var(--muted-foreground)] px-0.5">
                    本地
                  </h3>
                  <div className="rounded-2xl m3-modal-group p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-[var(--foreground)]">
                        {localCount} 首
                      </span>
                      <button
                        type="button"
                        onClick={() => void onScanLocal()}
                        disabled={scanningLocal}
                        className="h-7 px-2.5 rounded-md border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--accent)] text-xs text-[var(--foreground)] flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        {scanningLocal ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <FolderSearch size={12} />
                        )}
                        <span>扫描</span>
                      </button>
                    </div>
                    {scanMessage && (
                      <div className="text-[11px] font-mono text-[var(--muted-foreground)]">
                        {scanMessage}
                      </div>
                    )}
                  </div>
                </section>

                {/* MPRIS Bridge Section */}
                <section className="space-y-1.5">
                  <div className="flex items-center justify-between px-0.5">
                    <h3 className="text-[11px] font-medium text-[var(--muted-foreground)]">
                      MPRIS
                    </h3>
                    <button
                      type="button"
                      onClick={loadBridgeStatus}
                      disabled={bridgeLoading}
                      className="text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw
                        size={11}
                        className={bridgeLoading ? 'animate-spin' : ''}
                      />
                      <span>刷新</span>
                    </button>
                  </div>

                  <div className="rounded-2xl m3-modal-group divide-y divide-[var(--foreground)]/[0.05]">
                    <div className="px-3.5 py-2.5 flex items-center justify-between">
                      <div className="flex items-center gap-2 min-w-0">
                        <Radio
                          size={13}
                          className="text-[var(--muted-foreground)] shrink-0"
                        />
                        <span className="text-xs text-[var(--foreground)] truncate">
                          {bridgeState?.activePlayer || '无播放器'}
                        </span>
                      </div>
                      {bridgeState?.status && (
                        <span className="text-[10px] font-mono text-[var(--muted-foreground)]">
                          {bridgeState.status}
                        </span>
                      )}
                    </div>

                    {bridgeState?.title && (
                      <div className="p-3.5 space-y-3">
                        <div>
                          <div className="text-[13px] font-medium text-[var(--foreground)]">
                            {bridgeState.title}
                          </div>
                          <div className="text-xs text-[var(--muted-foreground)] mt-0.5">
                            {bridgeState.artist || '未知'}
                            {bridgeState.album ? ` · ${bridgeState.album}` : ''}
                          </div>
                          {bridgeState.lengthMs && (
                            <div className="text-[10px] font-mono text-[var(--muted-foreground)] mt-1">
                              {formatDuration(bridgeState.positionMs)} /{' '}
                              {formatDuration(bridgeState.lengthMs)}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleBridgeControl('previous')}
                              className="h-7 w-7 rounded-md hover:bg-[var(--accent)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
                            >
                              <SkipBack size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleBridgeControl('play-pause')}
                              className="h-7 w-7 rounded-md bg-[var(--foreground)] text-[var(--background)] flex items-center justify-center cursor-pointer"
                            >
                              {bridgeState.status === 'Playing' ? (
                                <Pause size={12} />
                              ) : (
                                <Play
                                  size={12}
                                  fill="currentColor"
                                  className="ml-0.5"
                                />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleBridgeControl('next')}
                              className="h-7 w-7 rounded-md hover:bg-[var(--accent)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
                            >
                              <SkipForward size={13} />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              onResolveInM3(
                                `${bridgeState.title} ${bridgeState.artist ?? ''}`.trim(),
                              );
                              onClose();
                            }}
                            className="h-7 px-2.5 rounded-md border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--accent)] text-xs flex items-center gap-1.5 cursor-pointer"
                          >
                            <Search size={11} />
                            <span>解析</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )}

            {tab === 'appearance' && (
              <div className="space-y-4">
                <section className="space-y-1.5">
                  <h3 className="text-[11px] font-medium text-[var(--muted-foreground)] px-0.5">
                    Theme
                  </h3>
                  <div className="grid grid-cols-2 gap-2.5">
                    {(
                      [
                        ['dark', 'Dark', Moon],
                        ['light', 'Light', Sun],
                      ] as const
                    ).map(([id, label, Icon]) => {
                      const active = theme === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => onSetTheme(id)}
                          className={`h-10 px-3.5 rounded-xl flex items-center gap-2 text-xs transition-colors cursor-pointer m3-press ${
                            active
                              ? 'm3-hark-tab-active font-medium'
                              : 'm3-modal-group text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                          }`}
                        >
                          <Icon size={13} />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Hark Real-Time Dynamic Sky Engine */}
                <section className="space-y-1.5">
                  <div className="flex items-center justify-between px-0.5">
                    <h3 className="text-[11px] font-medium text-[var(--muted-foreground)] flex items-center gap-1.5">
                      <CloudSun size={12} />
                      <span>动态天空引擎</span>
                    </h3>
                    <span className="text-[10.5px] text-[var(--muted-foreground)] font-mono">
                      {resolveSkyPalette(
                        getCurrentLocalHour(),
                        theme,
                        skySettings.timeMode,
                      ).phaseLabel}
                      {skySettings.enabled && !skyWebglActive ? ' · 静态回退' : ''}
                    </span>
                  </div>

                  <div className="rounded-2xl m3-modal-group divide-y divide-[var(--foreground)]/[0.05]">
                    <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--foreground)]">
                          实时动态天空
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
                          WebGL 大气光影与慢漂云层，打字/滚动时自动休眠节能
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSkySettings({ enabled: !skySettings.enabled })
                        }
                        className={`h-6 px-2.5 rounded-md border text-[11px] shrink-0 cursor-pointer transition-colors ${
                          skySettings.enabled
                            ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                            : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                        }`}
                      >
                        {skySettings.enabled ? 'On' : 'Off'}
                      </button>
                    </div>

                    {skySettings.enabled && (
                      <>
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs text-[var(--foreground)]">
                              天色演化模式
                            </div>
                            <div className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
                              按本地时钟平滑切换拂晓、晴空、晚霞与星空
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {(
                              [
                                ['realtime', '随时间'],
                                ['theme', '固定氛围'],
                              ] as const
                            ).map(([modeId, label]) => (
                              <button
                                key={modeId}
                                type="button"
                                onClick={() =>
                                  onUpdateSkySettings({ timeMode: modeId })
                                }
                                className={`h-6 px-2 rounded-md border text-[11px] cursor-pointer transition-colors ${
                                  skySettings.timeMode === modeId
                                    ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                                    : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs text-[var(--foreground)] flex items-center gap-2">
                              <span>实时天气云量</span>
                              {skySettings.weatherSync && skyWeather?.ok && (
                                <span className="text-[10.5px] font-mono text-[var(--muted-foreground)]">
                                  {skyWeather.city ? `${skyWeather.city} · ` : ''}
                                  {skyWeather.weatherLabel} · 云量{' '}
                                  {Math.round(skyWeather.cloudCover * 100)}%
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
                              通过 Open-Meteo 同步当地云量与微风流速，离线自动静默回退
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {skySettings.weatherSync && onRefreshSkyWeather && (
                              <button
                                type="button"
                                onClick={onRefreshSkyWeather}
                                title="刷新实时天气"
                                className="h-6 w-6 rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center justify-center cursor-pointer"
                              >
                                <RefreshCw size={11} />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateSkySettings({
                                  weatherSync: !skySettings.weatherSync,
                                })
                              }
                              className={`h-6 px-2.5 rounded-md border text-[11px] cursor-pointer transition-colors ${
                                skySettings.weatherSync
                                  ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                                  : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                              }`}
                            >
                              {skySettings.weatherSync ? 'On' : 'Off'}
                            </button>
                          </div>
                        </div>

                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs text-[var(--foreground)]">
                              随日出日落自动切换明暗
                            </div>
                            <div className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
                              开启后在日出/日落时自动同步 Light 与 Dark 主题
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSkySettings({
                                autoTheme: !skySettings.autoTheme,
                              })
                            }
                            className={`h-6 px-2.5 rounded-md border text-[11px] shrink-0 cursor-pointer transition-colors ${
                              skySettings.autoTheme
                                ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                                : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                            }`}
                          >
                            {skySettings.autoTheme ? 'On' : 'Off'}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </section>

                {window.m3Desktop?.isElectron && (
                  <section className="space-y-1.5">
                    <h3 className="text-[11px] font-medium text-[var(--muted-foreground)] px-0.5">
                      桌面
                    </h3>
                    <div className="rounded-2xl m3-modal-group divide-y divide-[var(--foreground)]/[0.05]">
                      <div className="px-3.5 py-2 flex items-center justify-between gap-3">
                        <span className="text-xs text-[var(--foreground)]">
                          关闭至托盘
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateDesktopPrefs({
                              closeToTray: !desktopPrefs.closeToTray,
                            })
                          }
                          className={`h-6 px-2.5 rounded-md border text-[11px] shrink-0 cursor-pointer transition-colors ${
                            desktopPrefs.closeToTray
                              ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                              : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                          }`}
                        >
                          {desktopPrefs.closeToTray ? 'On' : 'Off'}
                        </button>
                      </div>

                      <div className="px-3.5 py-2 flex items-center justify-between gap-3">
                        <span className="text-xs text-[var(--foreground)]">
                          启动时隐藏
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateDesktopPrefs({
                              startHidden: !desktopPrefs.startHidden,
                            })
                          }
                          className={`h-6 px-2.5 rounded-md border text-[11px] shrink-0 cursor-pointer transition-colors ${
                            desktopPrefs.startHidden
                              ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                              : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                          }`}
                        >
                          {desktopPrefs.startHidden ? 'On' : 'Off'}
                        </button>
                      </div>
                    </div>
                  </section>
                )}

                <section className="space-y-1.5">
                  <h3 className="text-[11px] font-medium text-[var(--muted-foreground)] px-0.5">
                    快捷键
                  </h3>
                  <div className="rounded-2xl m3-modal-group divide-y divide-[var(--foreground)]/[0.05]">
                    {[
                      ['⌘K', '命令面板'],
                      ['⌘B', '切换侧栏'],
                      ['⌘1 / ⌘2', 'Chat / 搜歌'],
                      ['/ 或 ⌘L', '聚焦搜歌'],
                      ['↑ / ↓ / Enter', '列表选歌播'],
                      ['I', '歌曲详情'],
                      ['Space', '播放暂停'],
                      ['← / →', '快进退 5s'],
                      ['Alt+←/→', '切歌'],
                      ['L', 'Now Playing'],
                      ['M', '静音'],
                      ['Esc', '关闭'],
                    ].map(([key, label]) => (
                      <div
                        key={key}
                        className="h-8 px-3.5 flex items-center justify-between text-xs"
                      >
                        <span className="text-[var(--foreground)]">{label}</span>
                        <kbd className="px-1.5 py-0.5 rounded bg-[var(--accent)] text-[10px] font-mono text-[var(--muted-foreground)]">
                          {key}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
